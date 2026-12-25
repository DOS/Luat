/**
 * Comprehensive Unit & Integration Test Suite for
 * `examples/vn-healthcare-cosmetics-dvcqg-compliance` (Issue #662).
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BILINGUAL_DISCLAIMER,
  MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER,
  OFFLINE_STATUTE_FIXTURES,
  assertStrongSecret,
  auditCopyDocument,
  auditProductDossiers,
  checkMandatorySupplementDisclaimer,
  containsDosApiKey,
  createVnHealthcareDvcqgAuditor,
  fetchJsonStrict,
  formatVietnamIsoDate,
  getOfflineProcedure,
  neutralizeCsvFormula,
  parseCsvProductDossiers,
  parseJsonProductDossiers,
  redactSecrets,
  resolveSafeWorkspacePath,
  sanitizeDvcqgSourceUrl,
  sanitizeOfficialLegalUrl,
  scanProhibitedClaims,
  signWebhookPayload,
  validateApiBaseUrl,
  verifyWebhookSignature,
} from "../src/auditor.mjs";
import { runCli } from "../src/cli.mjs";
import {
  SARIF_SCHEMA_URL,
  buildSarifReport,
  formatCsvReport,
  formatJsonReport,
  formatMarkdownReport,
} from "../src/reporters.mjs";
import { createHealthcareComplianceServer } from "../src/server.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STARTER_DIR = resolve(__dirname, "..");

describe("security controls, SSRF/redirect guards, CSV neutralization & workspace containment", () => {
  it("enforces DOS Legal Core URL allowlist and blocks private/metadata/non-443/HTTP hosts", () => {
    assert.equal(validateApiBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(
      validateApiBaseUrl("https://beta-api.dos.ai/v1/law/"),
      "https://beta-api.dos.ai/v1/law",
    );
    assert.equal(
      validateApiBaseUrl("http://127.0.0.1:9999/v1/law", { allowLoopbackHttp: true }),
      "http://127.0.0.1:9999/v1/law",
    );
    assert.throws(() => validateApiBaseUrl("http://127.0.0.1:9999/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://evil.example.com/v1/law"));
    assert.throws(() => validateApiBaseUrl("http://169.254.169.254/v1/law", { allowLoopbackHttp: true }));
    assert.throws(() => validateApiBaseUrl("https://10.0.0.1/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://[::ffff:169.254.169.254]/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://api.dos.ai:8443/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://user:pass@api.dos.ai/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://api.dos.ai/v2/other"));
  });

  it("sanitizes DVCQG & official legal URLs, neutralizes CSV formulas, redacts secrets, and blocks dos_sk_ leaks", () => {
    assert.equal(
      sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn/p/home?ma_thu_tuc=2.002043"),
      "https://dichvucong.gov.vn/p/home?ma_thu_tuc=2.002043",
    );
    assert.equal(sanitizeDvcqgSourceUrl("https://evil.example.com/p/home"), null);
    assert.equal(sanitizeOfficialLegalUrl("https://moh.gov.vn/web/guest"), "https://moh.gov.vn/web/guest");
    assert.equal(sanitizeOfficialLegalUrl("https://luat.app/van-ban/vn/nd/2018/15-2018-nd-cp"), "https://luat.app/van-ban/vn/nd/2018/15-2018-nd-cp");
    assert.equal(sanitizeOfficialLegalUrl("http://moh.gov.vn/insecure"), null);

    assert.equal(neutralizeCsvFormula("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
    assert.equal(neutralizeCsvFormula("  +1+1"), "'  +1+1");
    assert.equal(neutralizeCsvFormula("-2+3"), "'-2+3");
    assert.equal(neutralizeCsvFormula("@SUM(A1:A2)"), "'@SUM(A1:A2)");
    assert.equal(neutralizeCsvFormula("\t=1+1"), "'\t=1+1");
    assert.equal(neutralizeCsvFormula(42), "42");
    assert.equal(neutralizeCsvFormula("Normal text"), "Normal text");

    assert.equal(containsDosApiKey("https://api.dos.ai?k=dos_sk_mock_123456"), true);
    assert.equal(containsDosApiKey("https://api.dos.ai?k=dos%5Fsk%5Fmock_123456"), true);
    assert.equal(containsDosApiKey({ nested: ["safe"] }), false);

    const leaked = redactSecrets("Bearer dos_sk_mock_secret999999 and x-api-key=mySecretVal123", [
      "mySecretVal123",
    ]);
    assert.ok(!leaked.includes("dos_sk_mock_secret999999"));
    assert.ok(!leaked.includes("mySecretVal123"));

    assert.throws(() => assertStrongSecret("short"));
    assert.throws(() => assertStrongSecret("replace_with_32_byte_healthcare_compliance_webhook_secret"));
    const strong = "9a8f7e6d5c4b3a29182736455463728190abcdef12345678";
    assert.equal(assertStrongSecret(strong), strong);

    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");
  });

  it("blocks workspace path traversal and symlinks", () => {
    const tmp = mkdtempSync(join(tmpdir(), "vn-hc-ws-"));
    try {
      const okFile = join(tmp, "ok.md");
      writeFileSync(okFile, "hello", "utf8");
      const resolved = resolveSafeWorkspacePath(tmp, "ok.md", { mustExist: true });
      assert.equal(resolved.relPath, "ok.md");

      assert.throws(() => resolveSafeWorkspacePath(tmp, "../etc/passwd", { mustExist: false }));

      const linkPath = join(tmp, "sym.md");
      symlinkSync(okFile, linkPath);
      assert.throws(() => resolveSafeWorkspacePath(tmp, "sym.md", { mustExist: true }));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("blocks 3xx redirects fail-closed in fetchJsonStrict", async () => {
    const mockFetch = async () => ({
      ok: false,
      status: 302,
      redirected: false,
      type: "default",
      headers: new Headers({ location: "https://evil.example.com/" }),
      body: { cancel: async () => {} },
    });
    const res = await fetchJsonStrict("https://api.dos.ai/v1/law/procedures/2.002043", {
      fetchImpl: mockFetch,
    });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, "UPSTREAM_REDIRECT_BLOCKED");
  });
});

describe("RFC 4180 CSV & JSON parser (prototype-pollution safe & bounded)", () => {
  it("parses BOM, CRLF, embedded commas, escaped quotes, and ignores prototype-pollution keys", () => {
    const csv =
      '\uFEFFproduct_id,product_name,category,__proto__,label_or_ad_copy\r\n' +
      'P-1,"Serum, ""Gold"" Edition",cosmetics,polluted,"Dưỡng ẩm, làm mềm da"\r\n';
    const parsed = parseCsvProductDossiers(csv);
    assert.equal(parsed.products.length, 1);
    assert.equal(parsed.products[0].product_name, 'Serum, "Gold" Edition');
    assert.equal(parsed.products[0].category, "cosmetics");
    assert.equal(({}).polluted, undefined);

    const jsonStr = '{"products":[{"product_id":"P-2","category":"tpbvsk","__proto__":{"polluted":true}}]}';
    const jParsed = parseJsonProductDossiers(jsonStr);
    assert.equal(jParsed.products[0].category, "health_supplement");
    assert.equal(({}).polluted, undefined);
  });

  it("rejects oversized CSV batches and malformed unclosed quotes", () => {
    assert.throws(() => parseCsvProductDossiers('category,name\ncosmetics,"unclosed'));
    assert.throws(() =>
      parseCsvProductDossiers("category,product_id\ncosmetics,1\ncosmetics,2\ncosmetics,3", {
        maxRows: 2,
      }),
    );
  });
});

describe("Statutory Rules, Prohibited Claim Scanner, Canonical #545 DVCQG Codes & VBHN Separation", () => {
  it("never false-positives on verbatim mandatory health supplement disclaimer", () => {
    const compliantText = `Sản phẩm hỗ trợ sức khỏe. ${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}.`;
    assert.equal(checkMandatorySupplementDisclaimer(compliantText), true);
    assert.deepEqual(scanProhibitedClaims(compliantText), []);

    const violatingText =
      "Sản phẩm chữa bệnh dạ dày, điều trị dứt điểm viêm loét, trị khỏi hẳn, cures disease and treats cancer.";
    assert.equal(checkMandatorySupplementDisclaimer(violatingText), false);
    const matches = scanProhibitedClaims(violatingText);
    assert.ok(matches.length >= 4);
  });

  it("preserves exact canonical #545 DVCQG procedure codes and Decree 01->168 drift", () => {
    const pEntPost = getOfflineProcedure("2.002043", "2026-07-01");
    assert.equal(pEntPost.procedure_code, "2.002043");
    assert.equal(pEntPost.name, "Đăng ký thành lập công ty cổ phần");
    assert.equal(pEntPost.has_drift_alert, true);

    const pEntPre = getOfflineProcedure("2.002043", "2025-06-30");
    assert.equal(pEntPre.has_drift_alert, false);

    const pBirth = getOfflineProcedure("1.001193", "2026-07-01");
    assert.equal(pBirth.procedure_code, "1.001193");
    assert.equal(pBirth.name, "Đăng ký khai sinh");
    assert.equal(pBirth.has_drift_alert, false);

    const pTravel = getOfflineProcedure("1.004602", "2026-07-01");
    assert.equal(pTravel.procedure_code, "1.004602");
    assert.equal(pTravel.name, "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế");
    assert.equal(pTravel.has_drift_alert, false);

    assert.equal(OFFLINE_STATUTE_FIXTURES["01/2021/NĐ-CP"].replaced_by_doc_number, "168/2025/NĐ-CP");
    assert.equal(OFFLINE_STATUTE_FIXTURES["44/2024/QH15"].valid_from, "2025-07-01");
  });

  it("enforces point-in-time Pharmacy Law 44/2024/QH15 cutover (2025-07-01) and Medical Device A/B vs C/D gates", async () => {
    const auditor = createVnHealthcareDvcqgAuditor({ offline: true });

    const preCutover = await auditor.auditDossierBatch(
      {
        as_of_date: "2025-06-30",
        products: [
          {
            product_id: "RX-1",
            category: "pharmacy",
            registration_number: "VD-12345-24",
            pharmacy_ecommerce: true,
            prescription_drug: true,
          },
        ],
      },
      { asOfDate: "2025-06-30" },
    );
    assert.equal(preCutover.decision, "WARN");
    assert.ok(
      preCutover.allFindings.some((f) => f.ruleId === "pharmacy-44-2024-transition-advisory"),
    );

    const postCutover = await auditor.auditDossierBatch(
      {
        as_of_date: "2025-07-01",
        products: [
          {
            product_id: "RX-1",
            category: "pharmacy",
            registration_number: "VD-12345-24",
            pharmacy_ecommerce: true,
            prescription_drug: true,
          },
        ],
      },
      { asOfDate: "2025-07-01" },
    );
    assert.equal(postCutover.decision, "HOLD");
    assert.ok(
      postCutover.allFindings.some(
        (f) => f.ruleId === "pharmacy-44-2024-ecommerce-prescription-restricted",
      ),
    );

    const mdCheck = await auditor.auditDossierBatch(
      {
        as_of_date: "2026-07-01",
        products: [
          {
            product_id: "MD-A",
            category: "medical_device",
            device_class: "A",
            registration_number: "240001/PCBA-HN",
            registration_type: "applicable_standards_declaration",
          },
          {
            product_id: "MD-C-BAD",
            category: "medical_device",
            device_class: "C",
            registration_number: "240002/PCBA-HN",
            registration_type: "applicable_standards_declaration",
          },
        ],
      },
      { asOfDate: "2026-07-01" },
    );
    assert.equal(mdCheck.products[0].decision, "ALLOW");
    assert.equal(mdCheck.products[1].decision, "HOLD");
    assert.ok(
      mdCheck.products[1].findings.some((f) => f.ruleId === "medical-device-cd-wrong-dossier-type"),
    );
  });

  it("audits bundled CSV/JSON dossiers and compliant vs violating ad-copy markdown samples", async () => {
    const csvReport = await auditProductDossiers({
      filePath: "samples/product-dossiers-batch.csv",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(csvReport.decision, "HOLD");
    assert.equal(csvReport.batch.productCount, 5);
    assert.equal(csvReport.products[0].decision, "ALLOW"); // COS-001
    assert.equal(csvReport.products[1].decision, "HOLD"); // SUP-002
    assert.equal(csvReport.products[2].decision, "ALLOW"); // FOOD-003
    assert.equal(csvReport.products[3].decision, "HOLD"); // MD-004 (Class D + VBHN)
    assert.equal(csvReport.products[4].decision, "HOLD"); // RX-005
    assert.equal(csvReport.citations.vbhnCount, 1);

    const badCopy = await auditCopyDocument({
      filePath: "samples/ad-copy-violations.md",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(badCopy.decision, "HOLD");
    assert.ok(badCopy.allFindings.some((f) => f.ruleId === "prohibited-curative-claim"));
    assert.ok(badCopy.allFindings.some((f) => f.ruleId === "supplement-missing-mandatory-disclaimer"));
    assert.ok(badCopy.allFindings.some((f) => f.ruleId === "citation-expired-superseded"));
    assert.ok(badCopy.allFindings.some((f) => f.ruleId === "citation-vbhn-non-operative"));

    const goodCopy = await auditCopyDocument({
      filePath: "samples/ad-copy-compliant.md",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(goodCopy.decision, "ALLOW");
    assert.equal(goodCopy.allFindings.length, 0);

    // Reporters: SARIF 2.1.0, Markdown, JSON, Formula-Safe CSV
    const sarif = buildSarifReport(badCopy);
    assert.equal(sarif.$schema, SARIF_SCHEMA_URL);
    assert.equal(sarif.version, "2.1.0");
    assert.equal(sarif.runs[0].results.length, badCopy.allFindings.length);

    const md = formatMarkdownReport(csvReport);
    assert.ok(md.includes("VBHN"));
    assert.ok(md.includes("Not legal advice, not medical advice, and not tax advice"));
    assert.ok(md.includes("Không phải tư vấn pháp lý, không phải tư vấn y tế và không phải tư vấn thuế"));

    const csvOut = formatCsvReport(csvReport);
    assert.ok(csvOut.includes("product_id,product_name,category"));
    assert.ok(formatJsonReport(csvReport).includes('"decision": "HOLD"'));
  });
});

describe("Live mode against loopback mock DOS Legal Core API (procedures, hs-codes, citations/verify, effectiveness)", () => {
  it("calls canonical DOS Legal Core REST v1 endpoints with Bearer auth and handles fail-closed errors", async () => {
    const calls = [];
    const mockServer = http.createServer((req, res) => {
      calls.push({ method: req.method, url: req.url, auth: req.headers.authorization });
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        res.writeHead(200, { "Content-Type": "application/json" });
        if (req.url.startsWith("/v1/law/procedures/2.002043")) {
          res.end(JSON.stringify(getOfflineProcedure("2.002043", "2026-07-01")));
          return;
        }
        if (req.url.startsWith("/v1/law/hs-codes/33049930")) {
          res.end(
            JSON.stringify({
              code: "33049930",
              formatted_code: "3304.99.30",
              requested_rate_pct: 0,
              specialized_inspection: "MOH Cosmetic Notification",
            }),
          );
          return;
        }
        if (req.url === "/v1/law/citations/verify") {
          res.end(
            JSON.stringify({
              verdict: "supported",
              citation_exists: true,
              effective_on_date: true,
              evidence_pack: {
                evidence: [
                  {
                    doc_uri: "vn/tt/2011/06-2011-tt-byt",
                    doc_number: "06/2011/TT-BYT",
                    doc_type: "tt",
                  },
                ],
                warnings: [],
              },
            }),
          );
          return;
        }
        if (req.url === "/v1/law/effectiveness") {
          res.end(
            JSON.stringify({
              node_uri: "vn/luat/2024/44-2024-qh15",
              effectiveness_status: "effective",
            }),
          );
          return;
        }
        res.writeHead(404);
        res.end(JSON.stringify({ error: "not found" }));
      });
    });

    await new Promise((r) => mockServer.listen(0, "127.0.0.1", r));
    try {
      const { port } = mockServer.address();
      const auditor = createVnHealthcareDvcqgAuditor({
        offline: false,
        apiKey: "dos_sk_mock_loopback_key_123456",
        baseUrl: `http://127.0.0.1:${port}/v1/law`,
        allowLoopbackHttp: true,
      });

      const report = await auditor.auditDossierBatch(
        [
          {
            product_id: "LIVE-1",
            product_name: "Live Cosmetic Cream",
            category: "cosmetics",
            registration_number: "111/25/CBMP-QLD",
            registration_type: "cosmetic_notification",
            hs_code: "3304.99.30",
            fta_claimed: "VKFTA",
            procedure_code: "2.002043",
            cited_doc_number: "06/2011/TT-BYT",
          },
        ],
        { asOfDate: "2026-07-01" },
      );
      assert.equal(report.mode, "live");
      assert.equal(report.decision, "HOLD"); // 2.002043 has #545 drift alert on 2026-07-01
      assert.equal(calls.length, 3);
      assert.ok(calls.every((c) => c.auth === "Bearer dos_sk_mock_loopback_key_123456"));

      const eff = await auditor.checkEffectiveness("vn/luat/2024/44-2024-qh15", "2026-07-01");
      assert.equal(eff.ok, true);
      assert.equal(eff.data.effectiveness_status, "effective");
    } finally {
      await new Promise((r) => mockServer.close(r));
    }
  });
});

describe("Hardened Loopback HTTP Server & CLI Integration", () => {
  it("serves endpoints, enforces 413 payload cap, blocks dos_sk_ leaks, and verifies HMAC webhooks", async () => {
    const webhookSecret = "9a8f7e6d5c4b3a29182736455463728190abcdef12345678";
    const server = createHealthcareComplianceServer({
      offline: true,
      webhookSecret,
      requireWebhookSignature: true,
      maxBodyBytes: 512,
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));

    try {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;

      // 1. Healthz (unauthenticated) + security headers
      const hRes = await fetch(`${base}/healthz`);
      assert.equal(hRes.status, 200);
      assert.equal(hRes.headers.get("x-content-type-options"), "nosniff");
      assert.equal(hRes.headers.get("cache-control"), "no-store");

      // 2. Client dos_sk_ leak rejected (400)
      const leakRes = await fetch(`${base}/v1/healthcare/procedures/2.002043?k=dos_sk_mock_leak123`);
      assert.equal(leakRes.status, 400);
      const leakJson = await leakRes.json();
      assert.equal(leakJson.error.code, "CLIENT_API_KEY_FORBIDDEN");

      // 3. Missing HMAC rejected (401)
      const unauthRes = await fetch(`${base}/v1/healthcare/procedures/2.002043`);
      assert.equal(unauthRes.status, 401);

      // 4. Signed GET /v1/healthcare/procedures/1.001193
      const ts = Math.floor(Date.now() / 1000);
      const procPath = "/v1/healthcare/procedures/1.001193?as_of_date=2026-07-01";
      const procSig = signWebhookPayload(webhookSecret, ts, "", { method: "GET", path: procPath });
      const procRes = await fetch(`${base}${procPath}`, {
        headers: {
          "x-compliance-timestamp": String(ts),
          "x-compliance-signature": procSig,
        },
      });
      assert.equal(procRes.status, 200);
      const procData = await procRes.json();
      assert.equal(procData.name, "Đăng ký khai sinh");

      // 5. Signed POST /v1/healthcare/audit/copy?format=sarif
      const copyPath = "/v1/healthcare/audit/copy?format=sarif";
      const copyBody = JSON.stringify({
        text: "Thực phẩm bảo vệ sức khỏe chữa bệnh ung thư.",
        category: "health_supplement",
        as_of_date: "2026-07-01",
      });
      const copySig = signWebhookPayload(webhookSecret, ts, copyBody, {
        method: "POST",
        path: copyPath,
      });
      const copyRes = await fetch(`${base}${copyPath}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-compliance-timestamp": String(ts),
          "x-compliance-signature": copySig,
        },
        body: copyBody,
      });
      assert.equal(copyRes.status, 200);
      const sarifJson = await copyRes.json();
      assert.equal(sarifJson.version, "2.1.0");
      assert.ok(sarifJson.runs[0].results.length >= 2);

      // 6. Oversized payload returns 413 PAYLOAD_TOO_LARGE
      const bigBody = JSON.stringify({ text: "A".repeat(1024) });
      const bigRes = await fetch(`${base}/v1/healthcare/audit/copy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bigBody,
      });
      assert.equal(bigRes.status, 413);
      const bigJson = await bigRes.json();
      assert.equal(bigJson.error.code, "PAYLOAD_TOO_LARGE");

      // 7. Signed POST /v1/healthcare/effectiveness
      const effPath = "/v1/healthcare/effectiveness";
      const effBody = JSON.stringify({
        node_uri: "vn/nd/2021/01-nd-cp",
        as_of_date: "2026-07-01",
      });
      const effSig = signWebhookPayload(webhookSecret, ts, effBody, {
        method: "POST",
        path: effPath,
      });
      const effRes = await fetch(`${base}${effPath}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-compliance-timestamp": String(ts),
          "x-compliance-signature": effSig,
        },
        body: effBody,
      });
      assert.equal(effRes.status, 200);
      const effData = await effRes.json();
      assert.equal(effData.effectiveness_status, "expired");
      assert.equal(effData.replaced_by_doc_number, "168/2025/NĐ-CP");
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  it("verifies verifyWebhookSignature replay window & duplicate headers", () => {
    const secret = "9a8f7e6d5c4b3a29182736455463728190abcdef12345678";
    const nowMs = Date.parse("2026-07-01T10:00:00Z");
    const oldTs = Math.floor(nowMs / 1000) - 600;
    const sig = signWebhookPayload(secret, oldTs, "body");
    const stale = verifyWebhookSignature({
      secret,
      rawBody: "body",
      headers: { "x-compliance-timestamp": String(oldTs), "x-compliance-signature": sig },
      nowMs,
    });
    assert.equal(stale.ok, false);
    assert.equal(stale.code, "WEBHOOK_TIMESTAMP_OUT_OF_WINDOW");

    const dup = verifyWebhookSignature({
      secret,
      rawBody: "body",
      headers: {
        "x-compliance-timestamp": ["1", "2"],
        "x-compliance-signature": sig,
      },
      nowMs,
    });
    assert.equal(dup.ok, false);
    assert.equal(dup.code, "DUPLICATE_WEBHOOK_HEADER");
  });

  it("runs CLI offline demo and --fail-on-severity exit code 2 vs compliant exit code 0", async () => {
    const demo = await runCli(["--offline", "--as-of", "2026-07-01"]);
    assert.equal(demo.exitCode, 0);
    assert.ok(demo.stdout.includes("[offline_demo]"));
    assert.ok(demo.stdout.includes("Disclaimer (EN):"));
    assert.ok(demo.stdout.includes("Miễn trừ (VI):"));

    const failRun = await runCli([
      "samples/ad-copy-violations.md",
      "--workspace",
      STARTER_DIR,
      "--offline",
      "--as-of",
      "2026-07-01",
      "--format",
      "sarif",
      "--fail-on-severity",
      "critical",
    ]);
    assert.equal(failRun.exitCode, 2);
    const parsedSarif = JSON.parse(failRun.stdout);
    assert.equal(parsedSarif.version, "2.1.0");

    const passRun = await runCli([
      "samples/ad-copy-compliant.md",
      "--workspace",
      STARTER_DIR,
      "--offline",
      "--as-of",
      "2026-07-01",
      "--fail-on-severity",
      "low",
    ]);
    assert.equal(passRun.exitCode, 0);
    assert.equal(BILINGUAL_DISCLAIMER.en.includes("not medical advice"), true);
  });
});
