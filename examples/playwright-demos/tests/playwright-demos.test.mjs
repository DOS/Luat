import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import http from "node:http";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_WEBHOOK_SECRET,
  signLegalWatchWebhook,
  startDemoServer,
} from "../src/demo-server.mjs";
import {
  formatMarkdownReport,
  redactSecrets,
  runWalkthroughScenarios,
} from "../src/walkthrough-runner.mjs";

const PKG_DIR = resolve(fileURLToPath(new URL("..", import.meta.url)));

const EXAMPLE_ESM_FILES = [
  "playwright.config.mjs.example",
  "scenarios/01-docs-portal-explorer.spec.mjs.example",
  "scenarios/02-legal-search-and-catalog-degraded.spec.mjs.example",
  "scenarios/03-templates-and-vbhn-badge.spec.mjs.example",
  "scenarios/04-legal-watch-webhook-replay.spec.mjs.example",
  "scenarios/05-hs-and-tthc.spec.mjs.example",
];

function rawHttpRequest({ port, method = "GET", path, headers = {}, body = "" }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          resolvePromise({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );
    req.on("error", rejectPromise);
    if (body) req.write(body);
    req.end();
  });
}

test("package.json declares Apache-2.0, version 0.47.0, and zero runtime dependencies", () => {
  const pkg = JSON.parse(readFileSync(join(PKG_DIR, "package.json"), "utf8"));
  assert.equal(pkg.name, "dos-law-playwright-demos");
  assert.equal(pkg.version, "0.47.0");
  assert.equal(pkg.private, true);
  assert.equal(pkg.license, "Apache-2.0");
  assert.equal(pkg.type, "module");
  assert.deepEqual(pkg.dependencies, {});
  assert.equal(pkg.devDependencies, undefined);
  assert.equal(pkg.scripts?.walkthrough, "node src/walkthrough-runner.mjs");
  assert.equal(pkg.scripts?.["demo:server"], "node src/demo-server.mjs");
  assert.equal(pkg.scripts?.test, "node --test tests/playwright-demos.test.mjs");
});

test("all 5 Playwright scenarios and playwright.config.mjs.example pass node --check and hygiene checks", () => {
  const retiredHost = ["law", "dos", "ai"].join(".");
  const forbiddenTenantField = ["tenant", "org", "id"].join("_");

  for (const relPath of EXAMPLE_ESM_FILES) {
    const absPath = join(PKG_DIR, relPath);
    const content = readFileSync(absPath, "utf8");
    // Syntax-check ESM using Node's native --check parser via stdin
    // (--input-type=module avoids ERR_UNKNOWN_FILE_EXTENSION on .example files)
    execFileSync(process.execPath, ["--check", "--input-type=module"], {
      input: content,
      stdio: ["pipe", "pipe", "pipe"],
    });

    assert.ok(
      !content.includes(retiredHost),
      `${relPath} must not contain retired host`
    );
    assert.ok(
      !/dos_sk_[A-Za-z0-9]{16,}/.test(content),
      `${relPath} must not contain real dos_sk_ keys`
    );
    assert.ok(
      !content.includes(forbiddenTenantField),
      `${relPath} must not contain literal server-bound tenant org field`
    );
    assert.ok(
      content.includes("DEMO_BASE_URL"),
      `${relPath} must target DEMO_BASE_URL`
    );
  }
});

test("demo-server.mjs rejects path traversal attempts and enforces security headers", async () => {
  const server = await startDemoServer({ host: "127.0.0.1", port: 0 });
  try {
    const traversalPaths = [
      "/../package.json",
      "/%2e%2e/package.json",
      "/%2e%2e/%2e%2e/package.json",
      "/%5c..%5cpackage.json",
      "/..%2fREADME.md",
    ];

    for (const badPath of traversalPaths) {
      const res = await rawHttpRequest({ port: server.port, path: badPath });
      assert.ok(
        res.status === 400 || res.status === 403,
        `Expected 400 or 403 for ${badPath}, got ${res.status}`
      );
      assert.equal(res.headers["x-content-type-options"], "nosniff");
      assert.equal(res.headers["x-frame-options"], "DENY");
      assert.ok(res.headers["content-security-policy"]?.includes("default-src 'self'"));
    }

    // Reject duplicate X-DOS-Legal-* headers on webhook route
    const deliveryId = randomUUID();
    const ts = String(Math.floor(Date.now() / 1000));
    const body = JSON.stringify({
      event_type: "legal.document.amended",
      delivery_id: deliveryId,
      occurred_at: new Date().toISOString(),
    });
    const sig = signLegalWatchWebhook({
      secret: DEFAULT_WEBHOOK_SECRET,
      timestamp: ts,
      rawBody: body,
    });
    const dupRes = await rawHttpRequest({
      port: server.port,
      method: "POST",
      path: "/api/law/webhooks/legal-watch",
      headers: {
        "Content-Type": "application/json",
        "X-DOS-Legal-Timestamp": [ts, ts],
        "X-DOS-Legal-Delivery-Id": deliveryId,
        "X-DOS-Legal-Signature": sig,
      },
      body,
    });
    assert.equal(dupRes.status, 401);
    const dupJson = JSON.parse(dupRes.body);
    assert.equal(dupJson.error?.code, "WEBHOOK_SIGNATURE_INVALID");
  } finally {
    await server.close();
  }
});

test("demo-server.mjs enforces HS tariff & TTHC input guardrails, pagination, and malformed path handling", async () => {
  const server = await startDemoServer({ host: "127.0.0.1", port: 0 });
  try {
    const longHsQ = await rawHttpRequest({
      port: server.port,
      path: `/api/law/hs-codes?q=${"x".repeat(201)}`,
    });
    assert.equal(longHsQ.status, 400);
    assert.equal(longHsQ.headers["cache-control"], "no-store");

    // Unrelated HS search must return empty list (no false fallback match)
    const noMatchHs = await rawHttpRequest({
      port: server.port,
      path: "/api/law/hs-codes?q=nonexistent-product-xyz",
    });
    assert.equal(noMatchHs.status, 200);
    assert.deepEqual(JSON.parse(noMatchHs.body).items, []);
    assert.equal(JSON.parse(noMatchHs.body).total, 0);

    const badHsCode = await rawHttpRequest({
      port: server.port,
      path: "/api/law/hs-codes/not-a-code",
    });
    assert.equal(badHsCode.status, 400);
    assert.equal(JSON.parse(badHsCode.body).error?.code, "INVALID_HS_CODE");

    // Malformed percent-encoding must return 400 instead of 500
    const badPctHs = await rawHttpRequest({
      port: server.port,
      path: "/api/law/hs-codes/%ZZ",
    });
    assert.equal(badPctHs.status, 400);
    assert.equal(JSON.parse(badPctHs.body).error?.code, "INVALID_HS_CODE");

    const badPctProc = await rawHttpRequest({
      port: server.port,
      path: "/api/law/procedures/%ZZ",
    });
    assert.equal(badPctProc.status, 400);
    assert.equal(JSON.parse(badPctProc.body).error?.code, "INVALID_PROCEDURE_ID");

    // Non-object JSON body (null / array) on POST /hs-codes/calculate must return 400
    for (const badBody of ["null", "[]"]) {
      const badCalc = await rawHttpRequest({
        port: server.port,
        method: "POST",
        path: "/api/law/hs-codes/calculate",
        headers: { "Content-Type": "application/json" },
        body: badBody,
      });
      assert.equal(badCalc.status, 400);
      assert.equal(JSON.parse(badCalc.body).error?.code, "INVALID_JSON");
    }

    const badPageSize = await rawHttpRequest({
      port: server.port,
      path: "/api/law/procedures?page_size=51",
    });
    assert.equal(badPageSize.status, 400);
    assert.equal(JSON.parse(badPageSize.body).error?.code, "INVALID_QUERY_PARAM");

    // Proper pagination slicing & total_pages computation + filters contract
    const page2 = await rawHttpRequest({
      port: server.port,
      path: "/api/law/procedures?page=2&page_size=1",
    });
    assert.equal(page2.status, 200);
    const page2Data = JSON.parse(page2.body);
    assert.equal(page2Data.pagination.page, 2);
    assert.equal(page2Data.pagination.page_size, 1);
    assert.equal(page2Data.pagination.total_items, 2);
    assert.equal(page2Data.pagination.total_pages, 2);
    assert.equal(page2Data.items.length, 1);
    assert.equal(page2Data.items[0].procedure_code, "2.002043.H26");
    assert.equal(page2Data.filters.q, null);

    // Optional q on GET /hs-codes + pagination fields
    const chapterOnly = await rawHttpRequest({
      port: server.port,
      path: "/api/law/hs-codes?chapter=09",
    });
    assert.equal(chapterOnly.status, 200);
    const chapterData = JSON.parse(chapterOnly.body);
    assert.equal(chapterData.items.length, 1);
    assert.equal(chapterData.page, 1);
    assert.equal(chapterData.limit, 10);

    // Dotted HS code path (0901.21.10) must be accepted
    const dottedHs = await rawHttpRequest({
      port: server.port,
      path: "/api/law/hs-codes/0901.21.10",
    });
    assert.equal(dottedHs.status, 200);
    assert.equal(JSON.parse(dottedHs.body).code, "09012110");

    // POST /hs-codes/calculate regime validation & strict input schema checks
    for (const invalidPayload of [
      { hs_code: "09012110", cif_value: 10_000, currency: "USD", regime: "VAT" },
      { hs_code: "09012110", cif_value: 10_000, currency: "USD", regime: "EVFTAA" },
      { hs_code: "09012110", cif_value: 10_000, currency: "EUR" },
      { hs_code: "09012110", cif_value: "10000", currency: "USD" },
      { hs_code: "09012110", cif_value: 10_000, currency: "USD", vat_rate_pct: 101 },
      { hs_code: "09012110", cif_value: 10_000, currency: "USD", sct_rate_pct: 501 },
    ]) {
      const res = await rawHttpRequest({
        port: server.port,
        method: "POST",
        path: "/api/law/hs-codes/calculate",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(invalidPayload),
      });
      assert.equal(res.status, 400, `Expected 400 for ${JSON.stringify(invalidPayload)}`);
    }

    // Valid regime without published rate for 09012110 (ATIGA) falls back to MFN with explicit note string
    const fallbackCalc = await rawHttpRequest({
      port: server.port,
      method: "POST",
      path: "/api/law/hs-codes/calculate",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hs_code: "09012110",
        cif_value: 10_000,
        currency: "USD",
        exchange_rate_vnd: 25_000,
        regime: "ATIGA",
      }),
    });
    assert.equal(fallbackCalc.status, 200);
    const fallbackData = JSON.parse(fallbackCalc.body);
    assert.equal(fallbackData.regime, "MFN");
    assert.equal(typeof fallbackData.notes, "string");
    assert.ok(fallbackData.notes.includes("ATIGA"));
    assert.ok(fallbackData.notes.includes("MFN fallback"));

    // Procedure detail legal_bases[].id must be UUIDs + include legal_basis_count & content_sha256
    const procDetail = await rawHttpRequest({
      port: server.port,
      path: "/api/law/procedures/1.000123",
    });
    assert.equal(procDetail.status, 200);
    const procData = JSON.parse(procDetail.body);
    assert.equal(procData.legal_basis_count, 2);
    assert.equal(typeof procData.content_sha256, "string");
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    for (const basis of procData.legal_bases) {
      assert.match(basis.id, uuidRe);
    }
  } finally {
    await server.close();
  }
});

test("runWalkthroughScenarios() executes all 5 scenarios end-to-end and passes 5/5", async () => {
  const report = await runWalkthroughScenarios();
  assert.equal(report.all_passed, true);
  assert.equal(report.total_scenarios, 5);
  assert.equal(report.passed_scenarios, 5);
  assert.equal(report.failed_scenarios, 0);
  assert.deepEqual(
    report.scenarios.map((s) => s.id),
    [
      "01-docs-portal-explorer",
      "02-legal-search-and-catalog-degraded",
      "03-templates-and-vbhn-badge",
      "04-legal-watch-webhook-replay",
      "05-hs-and-tthc",
    ]
  );
  assert.ok(typeof report.disclaimer?.en === "string" && /not legal/i.test(report.disclaimer.en));
  assert.ok(
    typeof report.disclaimer?.vi === "string" && report.disclaimer.vi.includes("tư vấn pháp lý")
  );

  const md = formatMarkdownReport(report);
  assert.ok(md.includes("# DOS/Luat Playwright Demo Walkthrough Report"));
  assert.ok(md.includes("5/5 scenarios passed (PASS)"));
  assert.ok(md.includes("Disclaimer (EN):"));
  assert.ok(md.includes("Miễn trừ (VI):"));
});

test("walkthrough-runner CLI emits valid --json and --markdown output with secret redaction", () => {
  const runnerPath = join(PKG_DIR, "src/walkthrough-runner.mjs");

  const jsonStdout = execFileSync(process.execPath, [runnerPath, "--json"], {
    encoding: "utf8",
  });
  const parsed = JSON.parse(jsonStdout);
  assert.equal(parsed.all_passed, true);
  assert.equal(parsed.passed_scenarios, 5);
  assert.ok(!jsonStdout.includes(DEFAULT_WEBHOOK_SECRET));
  assert.ok(!/v1=[0-9a-f]{64}/i.test(jsonStdout));

  const mdStdout = execFileSync(process.execPath, [runnerPath, "--markdown"], {
    encoding: "utf8",
  });
  assert.ok(mdStdout.includes("5/5 scenarios passed (PASS)"));
  assert.ok(!mdStdout.includes(DEFAULT_WEBHOOK_SECRET));

  // Verify redactSecrets helper directly
  const sample = `Authorization: Bearer fake-token key=dos_sk_test1234567890 sig=v1=${"a".repeat(64)} sec=${DEFAULT_WEBHOOK_SECRET}`;
  const redacted = redactSecrets(sample, [DEFAULT_WEBHOOK_SECRET]);
  assert.ok(!redacted.includes("fake-token"));
  assert.ok(!redacted.includes("dos_sk_test1234567890"));
  assert.ok(!redacted.includes("a".repeat(64)));
  assert.ok(!redacted.includes(DEFAULT_WEBHOOK_SECRET));
});
