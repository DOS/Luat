import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { auditContract } from "../examples/contract-redline-cli/src/cli.mjs";
import { OFFLINE_STATUTE_FIXTURES } from "../examples/contract-redline-cli/src/dos-client.mjs";
import { buildSarifReport, SARIF_SCHEMA_URL } from "../examples/contract-redline-cli/src/reporter.mjs";
import {
  BILINGUAL_DISCLAIMER,
  formatVietnamIsoDate,
  redactSecrets,
  validateDosLawBaseUrl,
} from "../examples/contract-redline-cli/src/security.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "contract-redline-cli");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const HARDCODED_SECRET_RE = /\bdos_sk_[A-Za-z0-9]{20,}\b/;
const UNSAFE_DOM_RE = /\.innerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b/;

const REQUIRED_FILES = [
  "package.json",
  ".env.example",
  "README.md",
  "README.vi.md",
  "playbooks/vn-corporate-playbook.json",
  "src/security.mjs",
  "src/docx-reader.mjs",
  "src/playbook-engine.mjs",
  "src/dos-client.mjs",
  "src/reporter.mjs",
  "src/cli.mjs",
  "samples/sample-saas-contract.md",
  "test/contract-redline-cli.test.mjs",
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

describe("examples/contract-redline-cli repo-level contract (Issue #591)", () => {
  it("contains all required starter files and valid zero-dependency manifest pinned at 0.52.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/contract-redline-cli/${rel}`
      );
    }

    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.name, "dos-law-contract-redline-cli");
    assert.equal(pkg.version, "0.52.0");
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.match(pkg.engines?.node || "", />=20/);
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

    const playbook = JSON.parse(
      readFileSync(join(STARTER_DIR, "playbooks", "vn-corporate-playbook.json"), "utf8")
    );
    for (const category of [
      "commercial",
      "saas",
      "pdpa",
      "game_tech_licensing",
      "nda",
      "labor",
      "fct_tax",
      "ip_ownership",
    ]) {
      assert.ok(
        playbook.categories.includes(category),
        `Playbook missing required category: ${category}`
      );
    }
  });

  it("enforces hygiene (zero retired hosts, hardcoded secrets, or unsafe DOM sinks) and bilingual EN/VI disclaimers", () => {
    const files = collectFiles(STARTER_DIR);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      assert.ok(!RETIRED_HOST_RE.test(text), `Retired host found in ${file}`);
      assert.ok(!HARDCODED_SECRET_RE.test(text), `Possible hardcoded secret found in ${file}`);
      if (/\.(?:mjs|js|ts|html)$/i.test(file)) {
        assert.ok(!UNSAFE_DOM_RE.test(text), `Unsafe DOM HTML injection API found in ${file}`);
      }
    }

    const readmeEn = readFileSync(join(STARTER_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(STARTER_DIR, "README.vi.md"), "utf8");

    for (const url of ["https://api.dos.ai/v1/law", "https://luat.app/"]) {
      assert.ok(readmeEn.includes(url), `README.md missing ${url}`);
      assert.ok(readmeVi.includes(url), `README.vi.md missing ${url}`);
    }
    assert.match(readmeEn, /Not legal advice/i);
    assert.match(readmeEn, /not tax advice/i);
    assert.match(readmeEn, /not professional advice/i);
    assert.match(readmeVi, /Không phải tư vấn pháp lý/i);
    assert.match(readmeVi, /tư vấn thuế/i);
    assert.match(readmeVi, /tư vấn chuyên môn/i);
  });

  it("enforces #545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP, PDPA 91/2025/QH15, VBHN separation, and SARIF 2.1.0 output", async () => {
    const d01 = OFFLINE_STATUTE_FIXTURES["01/2021/NĐ-CP"];
    assert.ok(d01);
    assert.equal(d01.expired_on, "2025-07-01");
    assert.equal(d01.replaced_by_doc_number, "168/2025/NĐ-CP");
    assert.equal(d01.replaced_by_uri, "vn/nd/2025/168-nd-cp");

    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");
    const leaked = redactSecrets("Bearer dos_sk_sample_secret_1234", ["dos_sk_sample_secret_1234"]);
    assert.ok(!leaked.includes("dos_sk_sample_secret_1234"));

    const report = await auditContract({
      filePath: "samples/sample-saas-contract.md",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });

    assert.equal(report.mode, "offline_dry_run");
    assert.equal(report.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(report.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);
    assert.ok(report.citations.expiredOrSupersededCount >= 2);
    assert.ok(report.citations.vbhnCount >= 1);

    const findingRuleIds = new Set(report.allFindings.map((f) => f.ruleId));
    assert.ok(findingRuleIds.has("commercial-penalty-cap-8-percent"));
    assert.ok(findingRuleIds.has("pdpa-legacy-decree-13-2023"));
    assert.ok(findingRuleIds.has("pdpa-cross-border-transfer-tia"));
    assert.ok(findingRuleIds.has("citation-expired-superseded"));
    assert.ok(findingRuleIds.has("citation-vbhn-non-operative"));

    const sarif = buildSarifReport(report);
    assert.equal(sarif.$schema, SARIF_SCHEMA_URL);
    assert.equal(sarif.version, "2.1.0");
    assert.ok(sarif.runs[0].tool.driver.rules.length > 0);
    assert.equal(sarif.runs[0].results.length, report.allFindings.length);
  });
});
