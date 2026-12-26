/**
 * Repo-level Contract & Hygiene Test Suite for `examples/vn-fintech-aml-payments-compliance` (Issue #661).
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
  auditComplianceDocument,
  auditPaymentBatch,
  OFFLINE_STATUTE_FIXTURES,
} from "../examples/vn-fintech-aml-payments-compliance/src/auditor.mjs";
import {
  buildSarifReport,
  formatCsvReport,
  SARIF_SCHEMA_URL,
} from "../examples/vn-fintech-aml-payments-compliance/src/reporters.mjs";
import {
  BILINGUAL_DISCLAIMER,
  formatVietnamIsoDate,
  neutralizeCsvFormula,
  redactSecrets,
  validateDosLawBaseUrl,
} from "../examples/vn-fintech-aml-payments-compliance/src/security.mjs";
import { createFintechComplianceServer } from "../examples/vn-fintech-aml-payments-compliance/src/server.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "vn-fintech-aml-payments-compliance");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const REAL_API_KEY_RE =
  /\bdos_sk_(?!replace_me\b|test_|mock_|loopback_|unconfigured_|example|placeholder|demo_|forbidden_|leaked_|secret_)[A-Za-z0-9_-]{12,}/;
const FORBIDDEN_COMMITTED_PATH_RE =
  /(?:^|\/)(?:node_modules|__pycache__|vendor|dist|build|target|bin|obj)\//i;

const REQUIRED_FILES = [
  "package.json",
  ".env.example",
  "README.md",
  "README.vi.md",
  "src/security.mjs",
  "src/parser.mjs",
  "src/auditor.mjs",
  "src/reporters.mjs",
  "src/server.mjs",
  "src/cli.mjs",
  "samples/sample-payment-batch.csv",
  "samples/sample-payment-batch-compliant.json",
  "samples/sample-fintech-policy-legacy.md",
  "samples/sample-fintech-policy-compliant.md",
  "test/vn-fintech-aml-payments-compliance.test.mjs",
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

describe("examples/vn-fintech-aml-payments-compliance repo-level contract & hygiene (Issue #661)", () => {
  it("ships all required files and valid zero-dependency package.json pinned at 0.53.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/vn-fintech-aml-payments-compliance/${rel}`
      );
    }

    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.name, "vn-fintech-aml-payments-compliance");
    assert.equal(pkg.version, "0.53.0");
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
      assert.ok(doc.includes("https://www.sbv.gov.vn/"));
      assert.ok(doc.includes("14/2022/QH15"));
      assert.ok(doc.includes("11/2023/QĐ-TTg"));
      assert.ok(doc.includes("52/2024/NĐ-CP"));
      assert.ok(doc.includes("101/2012/NĐ-CP"));
      assert.ok(doc.includes("2345/QĐ-NHNN"));
      assert.ok(doc.includes("17/2024/TT-NHNN"));
      assert.ok(doc.includes("48/2024/QH15"));
      assert.ok(doc.includes("13/2023/NĐ-CP"));
      assert.ok(doc.includes("91/2025/QH15"));
      assert.ok(doc.includes("VBHN"));
      assert.ok(/Not legal advice, not tax advice/i.test(doc));
      assert.ok(/Không phải tư vấn pháp lý, không phải tư vấn thuế/i.test(doc));
    }

    assert.ok(/Not legal advice, not tax advice/i.test(BILINGUAL_DISCLAIMER.en));
    assert.ok(/Không phải tư vấn pháp lý, không phải tư vấn thuế/i.test(BILINGUAL_DISCLAIMER.vi));
  });

  it("verifies statutory fixtures, SARIF 2.1.0, formula-safe CSV, loopback HTTP server, and CLI execution", async () => {
    assert.equal(OFFLINE_STATUTE_FIXTURES["101/2012/NĐ-CP"].expired_on, "2024-07-01");
    assert.equal(OFFLINE_STATUTE_FIXTURES["101/2012/NĐ-CP"].replaced_by_doc_number, "52/2024/NĐ-CP");
    assert.equal(OFFLINE_STATUTE_FIXTURES["07/2012/QH13"].expired_on, "2023-03-01");
    assert.equal(OFFLINE_STATUTE_FIXTURES["07/2012/QH13"].replaced_by_doc_number, "14/2022/QH15");
    assert.equal(OFFLINE_STATUTE_FIXTURES["13/2023/NĐ-CP"].expired_on, "2026-01-01");
    assert.equal(OFFLINE_STATUTE_FIXTURES["13/2023/NĐ-CP"].replaced_by_doc_number, "91/2025/QH15");

    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.throws(() => validateDosLawBaseUrl("https://evil.example.com/v1/law"));
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");
    assert.equal(neutralizeCsvFormula("=1+1"), "'=1+1");
    assert.ok(!redactSecrets("Bearer dos_sk_mock_99999999").includes("dos_sk_mock_99999999"));

    const policyReport = await auditComplianceDocument({
      filePath: "samples/sample-fintech-policy-legacy.md",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(policyReport.decision, "HOLD");
    const sarif = buildSarifReport(policyReport);
    assert.equal(sarif.$schema, SARIF_SCHEMA_URL);
    assert.equal(sarif.version, "2.1.0");
    assert.equal(sarif.runs[0].results.length, policyReport.allFindings.length);

    const batchReport = await auditPaymentBatch({
      filePath: "samples/sample-payment-batch.csv",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(batchReport.decision, "HOLD");
    assert.equal(batchReport.batch.transactionCount, 11);
    assert.ok(formatCsvReport(batchReport).includes("aml-split-structuring-detected"));

    const server = createFintechComplianceServer({ offline: true });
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
