/**
 * Repo-level Contract & Hygiene Test Suite for `examples/vn-real-estate-land-law-compliance` (Issue #660).
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  auditProjectBatch,
  auditRealEstateDocument,
  OFFLINE_STATUTE_FIXTURES,
} from "../examples/vn-real-estate-land-law-compliance/src/auditor.mjs";
import {
  buildSarifReport,
  SARIF_SCHEMA_URL,
} from "../examples/vn-real-estate-land-law-compliance/src/reporters.mjs";
import {
  BILINGUAL_DISCLAIMER,
  formatVietnamIsoDate,
  redactSecrets,
  validateDosLawBaseUrl,
} from "../examples/vn-real-estate-land-law-compliance/src/security.mjs";
import { createRealEstateComplianceServer } from "../examples/vn-real-estate-land-law-compliance/src/server.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "vn-real-estate-land-law-compliance");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const REAL_API_KEY_RE =
  /\bdos_sk_(?!replace_me\b|test_|mock_|loopback_|unconfigured_|example|placeholder|demo_)[A-Za-z0-9_-]{12,}/;
const FORBIDDEN_COMMITTED_PATH_RE =
  /(?:^|\/)(?:node_modules|__pycache__|vendor|dist|build|target|bin|obj)\//i;

const REQUIRED_FILES = [
  "package.json",
  ".env.example",
  "README.md",
  "README.vi.md",
  "src/security.mjs",
  "src/auditor.mjs",
  "src/reporters.mjs",
  "src/server.mjs",
  "src/cli.mjs",
  "samples/sample-offplan-sale-contract-legacy.md",
  "samples/sample-offplan-sale-contract-compliant.md",
  "samples/sample-project-batch-legacy.json",
  "samples/sample-project-batch-compliant.json",
  "test/vn-real-estate-land-law-compliance.test.mjs",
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

describe("examples/vn-real-estate-land-law-compliance repo-level contract & hygiene (Issue #660)", () => {
  it("ships all required files and valid zero-dependency package.json pinned at 0.55.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/vn-real-estate-land-law-compliance/${rel}`
      );
    }

    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.name, "vn-real-estate-land-law-compliance");
    assert.equal(pkg.version, "0.55.0");
    assert.equal(pkg.private, true);
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.match(pkg.engines?.node || "", />=20/);
    assert.equal(pkg.dependencies, undefined, "Starter must omit runtime dependencies");
    assert.equal(pkg.devDependencies, undefined, "Starter must omit devDependencies");
  });

  it("enforces zero retired hosts, zero tenant_org_id, zero real keys, and bilingual EN/VI README parity", () => {
    for (const fullPath of collectFiles(STARTER_DIR)) {
      const rel = relative(REPO_ROOT, fullPath).replace(/\\/g, "/");
      assert.ok(!FORBIDDEN_COMMITTED_PATH_RE.test(rel), `Forbidden artifact committed: ${rel}`);
      const text = readFileSync(fullPath, "utf8");
      assert.ok(!RETIRED_HOST_RE.test(text), `Retired host law.dos.ai found in ${rel}`);
      assert.ok(!TENANT_ORG_ID_RE.test(text), `Server-bound tenant_org_id found in ${rel}`);
      assert.equal(text.match(REAL_API_KEY_RE), null, `Possible real dos_sk_ API key found in ${rel}`);
    }

    const readmeEn = readFileSync(join(STARTER_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(STARTER_DIR, "README.vi.md"), "utf8");
    assert.ok(readmeEn.includes("./README.vi.md"), "README.md missing switcher to ./README.vi.md");
    assert.ok(readmeVi.includes("./README.md"), "README.vi.md missing switcher to ./README.md");

    for (const doc of [readmeEn, readmeVi]) {
      assert.ok(doc.includes("https://api.dos.ai/v1/law"));
      assert.ok(doc.includes("https://luat.app/"));
      assert.ok(doc.includes("45/2013/QH13"));
      assert.ok(doc.includes("31/2024/QH15"));
      assert.ok(doc.includes("65/2014/QH13"));
      assert.ok(doc.includes("27/2023/QH15"));
      assert.ok(doc.includes("66/2014/QH13"));
      assert.ok(doc.includes("29/2023/QH15"));
      assert.ok(doc.includes("48/2024/QH15"));
      assert.ok(doc.includes("01/2021/NĐ-CP"));
      assert.ok(doc.includes("168/2025/NĐ-CP"));
      assert.ok(doc.includes("VBHN"));
      assert.ok(/Not legal advice, not tax advice/i.test(doc));
      assert.ok(/Không phải tư vấn pháp lý, tư vấn thuế/i.test(doc));
    }

    assert.ok(/Not legal advice, not tax advice/i.test(BILINGUAL_DISCLAIMER.en));
    assert.ok(/Không phải tư vấn pháp lý, tư vấn thuế/i.test(BILINGUAL_DISCLAIMER.vi));
  });

  it("verifies 2024-08-01 triple-law fixtures, #545 Decree 01->168, SARIF 2.1.0, loopback server, and CLI execution", async () => {
    assert.equal(OFFLINE_STATUTE_FIXTURES["45/2013/QH13"].expired_on, "2024-08-01");
    assert.equal(OFFLINE_STATUTE_FIXTURES["45/2013/QH13"].replaced_by_doc_number, "31/2024/QH15");
    assert.equal(OFFLINE_STATUTE_FIXTURES["65/2014/QH13"].expired_on, "2024-08-01");
    assert.equal(OFFLINE_STATUTE_FIXTURES["65/2014/QH13"].replaced_by_doc_number, "27/2023/QH15");
    assert.equal(OFFLINE_STATUTE_FIXTURES["66/2014/QH13"].expired_on, "2024-08-01");
    assert.equal(OFFLINE_STATUTE_FIXTURES["66/2014/QH13"].replaced_by_doc_number, "29/2023/QH15");
    assert.equal(OFFLINE_STATUTE_FIXTURES["01/2021/NĐ-CP"].expired_on, "2025-07-01");
    assert.equal(OFFLINE_STATUTE_FIXTURES["01/2021/NĐ-CP"].replaced_by_doc_number, "168/2025/NĐ-CP");

    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.throws(() => validateDosLawBaseUrl("https://evil.example.com/v1/law"));
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");
    assert.ok(!redactSecrets("Bearer dos_sk_mock_99999999").includes("dos_sk_mock_99999999"));

    const docReport = await auditRealEstateDocument({
      filePath: "samples/sample-offplan-sale-contract-legacy.md",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(docReport.decision, "HOLD");
    const sarif = buildSarifReport(docReport);
    assert.equal(sarif.$schema, SARIF_SCHEMA_URL);
    assert.equal(sarif.version, "2.1.0");
    assert.equal(sarif.runs[0].results.length, docReport.allFindings.length);

    const batchReport = await auditProjectBatch({
      filePath: "samples/sample-project-batch-legacy.json",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(batchReport.decision, "HOLD");
    assert.equal(batchReport.batch.transactionCount, 4);

    const server = createRealEstateComplianceServer({ offline: true });
    await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    try {
      const { port } = server.address();
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      assert.equal(res.status, 200);
    } finally {
      await new Promise((resolveClose) => server.close(resolveClose));
    }

    const cliRun = spawnSync(
      process.execPath,
      [join(STARTER_DIR, "src/cli.mjs"), "--offline", "--as-of", "2026-07-01"],
      { encoding: "utf8" }
    );
    assert.equal(cliRun.status, 0, `CLI failed: ${cliRun.stderr}`);
    assert.ok(cliRun.stdout.includes("[offline_demo]"));
    assert.ok(cliRun.stdout.includes("Disclaimer (EN):"));
    assert.ok(cliRun.stdout.includes("Miễn trừ (VI):"));
  });
});
