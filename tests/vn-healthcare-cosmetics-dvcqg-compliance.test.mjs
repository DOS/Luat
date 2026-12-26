/**
 * Repo-level Contract & Hygiene Test Suite for
 * `examples/vn-healthcare-cosmetics-dvcqg-compliance` (Issue #662).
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
  BILINGUAL_DISCLAIMER,
  MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER,
  OFFLINE_STATUTE_FIXTURES,
  PRODUCT_CATEGORIES,
  assertStrongSecret,
  auditCopyDocument,
  auditProductDossiers,
  getOfflineProcedure,
  neutralizeCsvFormula,
  redactSecrets,
  sanitizeDvcqgSourceUrl,
  validateApiBaseUrl,
} from "../examples/vn-healthcare-cosmetics-dvcqg-compliance/src/auditor.mjs";
import {
  SARIF_SCHEMA_URL,
  buildSarifReport,
  formatCsvReport,
} from "../examples/vn-healthcare-cosmetics-dvcqg-compliance/src/reporters.mjs";
import { createHealthcareComplianceServer } from "../examples/vn-healthcare-cosmetics-dvcqg-compliance/src/server.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "vn-healthcare-cosmetics-dvcqg-compliance");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const REAL_API_KEY_RE =
  /\bdos_sk_(?!replace_me\b|test_|mock_|loopback_|unconfigured_|example|placeholder|demo_|forbidden_|leaked_|secret_)[A-Za-z0-9_-]{12,}/;
const OBSOLETE_TTHC_CODE_RE = /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/;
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
  "samples/product-dossiers-batch.csv",
  "samples/product-dossiers-batch.json",
  "samples/ad-copy-violations.md",
  "samples/ad-copy-compliant.md",
  "test/vn-healthcare-cosmetics-dvcqg-compliance.test.mjs",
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

describe("examples/vn-healthcare-cosmetics-dvcqg-compliance repo-level contract & hygiene (Issue #662)", () => {
  it("ships all required files and valid zero-dependency package.json pinned at 0.53.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/vn-healthcare-cosmetics-dvcqg-compliance/${rel}`,
      );
    }

    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.name, "vn-healthcare-cosmetics-dvcqg-compliance");
    assert.equal(pkg.version, "0.53.0");
    assert.equal(pkg.private, true);
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.match(pkg.engines?.node || "", />=20/);
    assert.equal(pkg.dependencies, undefined, "Starter must omit runtime dependencies");
    assert.equal(pkg.devDependencies, undefined, "Starter must omit devDependencies");
    assert.deepEqual(PRODUCT_CATEGORIES, [
      "cosmetics",
      "health_supplement",
      "ordinary_food",
      "medical_device",
      "pharmacy",
    ]);
  });

  it("enforces zero retired hosts, zero tenant_org_id, zero real keys, zero obsolete TTHC codes, and bilingual EN/VI README parity", () => {
    for (const fullPath of collectFiles(STARTER_DIR)) {
      const rel = relative(REPO_ROOT, fullPath).replace(/\\/g, "/");
      assert.ok(!FORBIDDEN_COMMITTED_PATH_RE.test(rel), `Forbidden artifact committed: ${rel}`);
      const text = readFileSync(fullPath, "utf8");
      assert.ok(!RETIRED_HOST_RE.test(text), `Retired host law.dos.ai found in ${rel}`);
      assert.ok(!TENANT_ORG_ID_RE.test(text), `Server-bound tenant_org_id found in ${rel}`);
      assert.equal(text.match(REAL_API_KEY_RE), null, `Possible real dos_sk_ API key found in ${rel}`);
      assert.ok(!OBSOLETE_TTHC_CODE_RE.test(text), `Obsolete TTHC code found in ${rel}`);
    }

    const readmeEn = readFileSync(join(STARTER_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(STARTER_DIR, "README.vi.md"), "utf8");
    assert.ok(readmeEn.includes("./README.vi.md"), "README.md missing switcher to ./README.vi.md");
    assert.ok(readmeVi.includes("./README.md"), "README.vi.md missing switcher to ./README.md");

    for (const doc of [readmeEn, readmeVi]) {
      assert.ok(doc.includes("https://api.dos.ai/v1/law"));
      assert.ok(doc.includes("https://dichvucong.gov.vn/"));
      assert.ok(doc.includes("https://moh.gov.vn/"));
      assert.ok(doc.includes("https://luat.app/"));
      assert.ok(doc.includes("06/2011/TT-BYT"));
      assert.ok(doc.includes("15/2018/NĐ-CP"));
      assert.ok(doc.includes("16/2012/QH13"));
      assert.ok(doc.includes("98/2021/NĐ-CP"));
      assert.ok(doc.includes("07/2023/NĐ-CP"));
      assert.ok(doc.includes("105/2016/QH13"));
      assert.ok(doc.includes("44/2024/QH15"));
      assert.ok(doc.includes("01/2021/NĐ-CP"));
      assert.ok(doc.includes("168/2025/NĐ-CP"));
      assert.ok(doc.includes("2.002043"));
      assert.ok(doc.includes("1.001193"));
      assert.ok(doc.includes("1.004602"));
      assert.ok(doc.includes("VBHN"));
      assert.ok(doc.includes(MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER));
      assert.ok(/Not legal advice, not medical advice, and not tax advice/i.test(doc));
      assert.ok(
        /Không phải tư vấn pháp lý, không phải tư vấn y tế và không phải tư vấn thuế/i.test(doc),
      );
    }

    assert.ok(/Not legal advice, not medical advice, and not tax advice/i.test(BILINGUAL_DISCLAIMER.en));
    assert.ok(
      /Không phải tư vấn pháp lý, không phải tư vấn y tế và không phải tư vấn thuế/i.test(
        BILINGUAL_DISCLAIMER.vi,
      ),
    );
  });

  it("verifies #545 canonical DVCQG codes, .env.example placeholder rejection, reporters, loopback server, and CLI demo", async () => {
    assert.equal(getOfflineProcedure("2.002043", "2026-07-01").name, "Đăng ký thành lập công ty cổ phần");
    assert.equal(getOfflineProcedure("1.001193", "2026-07-01").name, "Đăng ký khai sinh");
    assert.equal(
      getOfflineProcedure("1.004602", "2026-07-01").name,
      "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
    );
    assert.equal(OFFLINE_STATUTE_FIXTURES["01/2021/NĐ-CP"].expired_on, "2025-07-01");
    assert.equal(OFFLINE_STATUTE_FIXTURES["01/2021/NĐ-CP"].replaced_by_doc_number, "168/2025/NĐ-CP");

    assert.equal(validateApiBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.throws(() => validateApiBaseUrl("https://evil.example.com/v1/law"));
    assert.equal(
      sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn/p/home?ma_thu_tuc=2.002043"),
      "https://dichvucong.gov.vn/p/home?ma_thu_tuc=2.002043",
    );
    assert.equal(sanitizeDvcqgSourceUrl("https://evil.example.com/p/home"), null);
    assert.equal(neutralizeCsvFormula("=1+1"), "'=1+1");
    assert.ok(!redactSecrets("Bearer dos_sk_mock_99999999").includes("dos_sk_mock_99999999"));

    const envSecretLines = readFileSync(join(STARTER_DIR, ".env.example"), "utf8")
      .split(/\r?\n/)
      .map((line) => line.replace(/^#\s*/, "").trim())
      .filter((line) => /^[A-Z0-9_]*SECRET=/.test(line));
    assert.ok(envSecretLines.length >= 1);
    for (const line of envSecretLines) {
      assert.throws(() => assertStrongSecret(line.slice(line.indexOf("=") + 1).trim()));
    }

    const batchReport = await auditProductDossiers({
      filePath: "samples/product-dossiers-batch.csv",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(batchReport.decision, "HOLD");
    assert.equal(batchReport.batch.productCount, 5);
    assert.ok(formatCsvReport(batchReport).includes("product_id,product_name,category"));

    const copyReport = await auditCopyDocument({
      filePath: "samples/ad-copy-violations.md",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(copyReport.decision, "HOLD");
    const sarif = buildSarifReport(copyReport);
    assert.equal(sarif.$schema, SARIF_SCHEMA_URL);
    assert.equal(sarif.version, "2.1.0");
    assert.equal(sarif.runs[0].results.length, copyReport.allFindings.length);

    const server = createHealthcareComplianceServer({ offline: true });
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
      { encoding: "utf8" },
    );
    assert.equal(cliRun.status, 0, `CLI failed: ${cliRun.stderr}`);
    assert.ok(cliRun.stdout.includes("[offline_demo]"));
    assert.ok(cliRun.stdout.includes("Disclaimer (EN):"));
    assert.ok(cliRun.stdout.includes("Miễn trừ (VI):"));
  });
});
