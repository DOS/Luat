/**
 * Repo-level Contract & Hygiene Test Suite for
 * `examples/vn-ecommerce-platform-tax-compliance` (Issue #663).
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
  auditPolicyDocument,
  auditSettlementBatch,
  computeDecree117Withholding,
  computePlatformWithholding,
  DECREE_117_RATES,
  OFFLINE_STATUTE_FIXTURES,
  resolveEcommerceTaxTimeline,
} from "../examples/vn-ecommerce-platform-tax-compliance/src/auditor.mjs";
import {
  buildSarifReport,
  formatCsvReport,
  SARIF_SCHEMA_URL,
} from "../examples/vn-ecommerce-platform-tax-compliance/src/reporters.mjs";
import {
  BILINGUAL_DISCLAIMER,
  formatVietnamIsoDate,
  neutralizeCsvFormula,
  redactSecrets,
  validateDosLawBaseUrl,
  validateVietnamMst,
} from "../examples/vn-ecommerce-platform-tax-compliance/src/security.mjs";
import { createEcommerceTaxServer } from "../examples/vn-ecommerce-platform-tax-compliance/src/server.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "vn-ecommerce-platform-tax-compliance");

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
  "samples/shopee-tiktok-settlement-batch.csv",
  "samples/lazada-seller-settlement-batch.json",
  "samples/settlement-batch-compliant.json",
  "samples/platform-seller-policy-legacy.md",
  "samples/platform-seller-policy-compliant.md",
  "test/vn-ecommerce-platform-tax-compliance.test.mjs",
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

describe("examples/vn-ecommerce-platform-tax-compliance repo-level contract & hygiene (Issue #663)", () => {
  it("ships all required files and valid zero-dependency package.json pinned at 0.55.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/vn-ecommerce-platform-tax-compliance/${rel}`
      );
    }

    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.name, "vn-ecommerce-platform-tax-compliance");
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
      assert.ok(doc.includes("117/2025/NĐ-CP"));
      assert.ok(doc.includes("252/2026/NĐ-CP"));
      assert.ok(doc.includes("122/2025/QH15"));
      assert.ok(doc.includes("248/2026/NĐ-CP"));
      assert.ok(doc.includes("52/2013/NĐ-CP"));
      assert.ok(doc.includes("85/2021/NĐ-CP"));
      assert.ok(doc.includes("2027-06-30"));
      assert.ok(doc.includes("44(2)(b)"));
      assert.ok(doc.includes("19/2023/QH15"));
      assert.ok(doc.includes("48/2024/QH15"));
      assert.ok(doc.includes("70/2025/NĐ-CP"));
      assert.ok(doc.includes("254/2026/NĐ-CP"));
      assert.ok(doc.includes("108/2025/QH15"));
      assert.ok(doc.includes("168/2025/NĐ-CP"));
      assert.ok(doc.includes("VBHN"));
      assert.ok(/Not legal advice, not tax advice/i.test(doc));
      assert.ok(/Không phải tư vấn pháp lý, không phải tư vấn thuế/i.test(doc));
    }

    assert.ok(/Not legal advice, not tax advice/i.test(BILINGUAL_DISCLAIMER.en));
    assert.ok(/Không phải tư vấn pháp lý, không phải tư vấn thuế/i.test(BILINGUAL_DISCLAIMER.vi));
  });

  it("verifies Decree 117 rates, statutory transitions, security guards, SARIF/CSV, HTTP loopback, and CLI", async () => {
    assert.equal(DECREE_117_RATES.goods.vat_pct, 1);
    assert.equal(DECREE_117_RATES.goods.pit_resident_pct, 0.5);
    assert.equal(DECREE_117_RATES.goods.pit_non_resident_pct, 1);
    assert.equal(DECREE_117_RATES.services.vat_pct, 5);
    assert.equal(DECREE_117_RATES.services.pit_resident_pct, 2);
    assert.equal(DECREE_117_RATES.services.pit_non_resident_pct, 5);
    assert.equal(DECREE_117_RATES.transport_or_attached_services.vat_pct, 3);
    assert.equal(DECREE_117_RATES.transport_or_attached_services.pit_resident_pct, 1.5);
    assert.equal(DECREE_117_RATES.transport_or_attached_services.pit_non_resident_pct, 2);

    assert.equal(OFFLINE_STATUTE_FIXTURES["117/2025/NĐ-CP"].valid_from, "2025-07-01");
    assert.equal(OFFLINE_STATUTE_FIXTURES["117/2025/NĐ-CP"].expired_on, "2026-07-01");
    assert.equal(OFFLINE_STATUTE_FIXTURES["117/2025/NĐ-CP"].replaced_by_doc_number, "252/2026/NĐ-CP");
    assert.equal(OFFLINE_STATUTE_FIXTURES["91/2022/NĐ-CP"].expired_on, "2026-07-01");
    assert.equal(OFFLINE_STATUTE_FIXTURES["91/2022/NĐ-CP"].replaced_by_doc_number, "252/2026/NĐ-CP");
    assert.equal(OFFLINE_STATUTE_FIXTURES["52/2013/NĐ-CP"].expired_on, "2026-07-01");
    assert.equal(OFFLINE_STATUTE_FIXTURES["52/2013/NĐ-CP"].replaced_by_doc_number, "248/2026/NĐ-CP");
    assert.equal(OFFLINE_STATUTE_FIXTURES["85/2021/NĐ-CP"].expired_on, "2026-07-01");
    assert.equal(OFFLINE_STATUTE_FIXTURES["85/2021/NĐ-CP"].replaced_by_doc_number, "248/2026/NĐ-CP");
    assert.equal(OFFLINE_STATUTE_FIXTURES["122/2025/QH15"].canonical_uri, "vn/luat/2025/122-2025-qh15");
    assert.equal(OFFLINE_STATUTE_FIXTURES["248/2026/NĐ-CP"].canonical_uri, "vn/nd/2026/248-nd-cp");
    assert.equal(OFFLINE_STATUTE_FIXTURES["252/2026/NĐ-CP"].canonical_uri, "vn/nd/2026/252-nd-cp");
    assert.equal(OFFLINE_STATUTE_FIXTURES["59/2010/QH12"].replaced_by_doc_number, "19/2023/QH15");
    assert.equal(OFFLINE_STATUTE_FIXTURES["01/2021/NĐ-CP"].replaced_by_doc_number, "168/2025/NĐ-CP");
    assert.equal(OFFLINE_STATUTE_FIXTURES["38/2019/QH14"].replaced_by_doc_number, "108/2025/QH15");

    const preCutover = resolveEcommerceTaxTimeline("2026-06-30");
    assert.equal(preCutover.platform_withholding_statute, "117/2025/NĐ-CP");
    assert.equal(preCutover.ecommerce_decree, "52/2013/NĐ-CP");
    assert.equal(preCutover.ecommerce_amending_decree, "85/2021/NĐ-CP");

    const postCutover = resolveEcommerceTaxTimeline("2026-12-26");
    assert.equal(postCutover.platform_withholding_statute, "252/2026/NĐ-CP");
    assert.equal(postCutover.ecommerce_law, "122/2025/QH15");
    assert.equal(postCutover.ecommerce_decree, "248/2026/NĐ-CP");
    assert.equal(postCutover.ecommerce_art_53_transition_active, true);

    const art44Calc = computePlatformWithholding({
      sellerType: "household_business",
      residencyStatus: "resident",
      supplyCategory: "unclassified",
      grossRevenueVnd: 10_000_000,
      platformHasPayment: true,
      settlementDate: "2026-12-26",
    });
    assert.equal(art44Calc.highest_rate_fallback_applied, true);
    assert.equal(art44Calc.expected_vat_vnd, 500_000);
    assert.equal(art44Calc.expected_pit_vnd, 200_000);

    const calc = computeDecree117Withholding({
      sellerType: "household_business",
      residencyStatus: "non_resident",
      supplyCategory: "services",
      grossRevenueVnd: 20_000_000,
      platformHasPayment: true,
      settlementDate: "2025-07-01",
    });
    assert.equal(calc.expected_vat_vnd, 1_000_000);
    assert.equal(calc.expected_pit_vnd, 1_000_000);

    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.throws(() => validateDosLawBaseUrl("https://evil.example.com/v1/law"));
    assert.equal(validateVietnamMst("0101234565").valid, true);
    assert.equal(validateVietnamMst("0101234569").valid, false);
    assert.equal(neutralizeCsvFormula("=1+1"), "'=1+1");
    assert.equal(formatVietnamIsoDate(new Date("2026-07-14T20:00:00Z")), "2026-07-15");
    assert.ok(!redactSecrets("Bearer dos_sk_mock_99999999").includes("dos_sk_mock_99999999"));

    const batchReport = await auditSettlementBatch({
      filePath: "samples/shopee-tiktok-settlement-batch.csv",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-15",
      offline: true,
    });
    assert.equal(batchReport.decision, "HOLD");
    assert.equal(batchReport.batch.orderCount, 7);
    const sarif = buildSarifReport(batchReport);
    assert.equal(sarif.$schema, SARIF_SCHEMA_URL);
    assert.equal(sarif.version, "2.1.0");
    assert.ok(formatCsvReport(batchReport).includes("SHP-2026-001"));

    const policyReport = await auditPolicyDocument({
      filePath: "samples/platform-seller-policy-legacy.md",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-15",
      offline: true,
    });
    assert.equal(policyReport.decision, "HOLD");

    const server = createEcommerceTaxServer({ offline: true });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    try {
      const { port } = server.address();
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      assert.equal(res.status, 200);
    } finally {
      await new Promise((r) => server.close(r));
    }

    const cliRun = spawnSync(
      process.execPath,
      [join(STARTER_DIR, "src/cli.mjs"), "--offline", "--as-of", "2026-07-15"],
      { encoding: "utf8" }
    );
    assert.equal(cliRun.status, 0, `CLI failed: ${cliRun.stderr}`);
    assert.ok(cliRun.stdout.includes("[offline_demo]"));
    assert.ok(cliRun.stdout.includes("Disclaimer (EN):"));
    assert.ok(cliRun.stdout.includes("Miễn trừ (VI):"));
  });
});
