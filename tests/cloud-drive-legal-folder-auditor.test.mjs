import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  auditFolder,
  OFFLINE_HS_CODE_FIXTURES,
  OFFLINE_PROCEDURE_FIXTURES,
  OFFLINE_STATUTE_FIXTURES,
} from "../examples/cloud-drive-legal-folder-auditor/src/auditor.mjs";
import {
  buildSarifReport,
  formatCsvReport,
  SARIF_SCHEMA_URL,
} from "../examples/cloud-drive-legal-folder-auditor/src/reporters.mjs";
import {
  BILINGUAL_DISCLAIMER,
  escapeSpreadsheetFormula,
  formatVietnamIsoDate,
  redactSecrets,
  validateDosLawBaseUrl,
  validateGoogleDriveApiBaseUrl,
  validateSharePointDownloadUrl,
  validateSharePointGraphBaseUrl,
} from "../examples/cloud-drive-legal-folder-auditor/src/security.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "cloud-drive-legal-folder-auditor");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const HARDCODED_SECRET_RE = /\bdos_sk_[A-Za-z0-9]{20,}\b/;
const UNSAFE_DOM_RE = /\.innerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b/;
const OBSOLETE_TTHC_CODE_RE = /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/;

const REQUIRED_FILES = [
  "package.json",
  ".env.example",
  "README.md",
  "README.vi.md",
  "src/security.mjs",
  "src/docx-reader.mjs",
  "src/providers.mjs",
  "src/auditor.mjs",
  "src/reporters.mjs",
  "src/cli.mjs",
  "samples/enterprise-registration-policy.docx",
  "samples/hr-social-insurance-tax-memo.md",
  "samples/customs-and-procedures.txt",
  "test/cloud-drive-legal-folder-auditor.test.mjs",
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

describe("examples/cloud-drive-legal-folder-auditor repo-level contract (Issue #639)", () => {
  it("contains all required starter files and valid zero-dependency manifest pinned at 0.56.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/cloud-drive-legal-folder-auditor/${rel}`
      );
    }

    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.name, "dos-law-cloud-drive-legal-folder-auditor");
    assert.equal(pkg.version, "0.56.0");
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.match(pkg.engines?.node || "", />=20/);
    assert.equal(Object.keys(pkg.dependencies || {}).length, 0);
    assert.equal(Object.keys(pkg.devDependencies || {}).length, 0);
  });

  it("enforces hygiene (zero retired hosts, hardcoded secrets, unsafe DOM sinks, or obsolete TTHC codes) and bilingual EN/VI disclaimers", () => {
    const files = collectFiles(STARTER_DIR);
    for (const file of files) {
      if (file.endsWith(".docx")) continue;
      const text = readFileSync(file, "utf8");
      assert.ok(!RETIRED_HOST_RE.test(text), `Retired host found in ${file}`);
      assert.ok(!HARDCODED_SECRET_RE.test(text), `Possible hardcoded secret found in ${file}`);
      if (/\.(?:mjs|js|ts|html)$/i.test(file)) {
        assert.ok(!UNSAFE_DOM_RE.test(text), `Unsafe DOM HTML injection API found in ${file}`);
      }
      assert.ok(!OBSOLETE_TTHC_CODE_RE.test(text), `Obsolete TTHC code found in ${file}`);
    }

    const readmeEn = readFileSync(join(STARTER_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(STARTER_DIR, "README.vi.md"), "utf8");
    for (const url of [
      "https://api.dos.ai/v1/law",
      "https://luat.app/",
      "https://dichvucong.gov.vn/",
      "https://www.googleapis.com",
      "https://graph.microsoft.com",
    ]) {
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

  it("verifies all required superseded statute chains, TTHC/HS fixtures, origin allowlists, and sample folder audit", async () => {
    assert.equal(OFFLINE_STATUTE_FIXTURES["01/2021/NĐ-CP"]?.replaced_by_doc_number, "168/2025/NĐ-CP");
    assert.equal(OFFLINE_STATUTE_FIXTURES["58/2014/QH13"]?.replaced_by_doc_number, "41/2024/QH15");
    assert.equal(OFFLINE_STATUTE_FIXTURES["13/2008/QH12"]?.replaced_by_doc_number, "48/2024/QH15");
    assert.equal(OFFLINE_STATUTE_FIXTURES["123/2020/NĐ-CP"]?.replaced_by_doc_number, "254/2026/NĐ-CP");
    assert.equal(OFFLINE_STATUTE_FIXTURES["70/2025/NĐ-CP"]?.replaced_by_doc_number, "254/2026/NĐ-CP");
    assert.equal(OFFLINE_PROCEDURE_FIXTURES["2.002043"]?.has_drift_alert, true);
    assert.equal(OFFLINE_PROCEDURE_FIXTURES["1.001193"]?.name, "Đăng ký khai sinh");
    assert.equal(
      OFFLINE_PROCEDURE_FIXTURES["1.004602"]?.name,
      "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế"
    );
    assert.ok(OFFLINE_HS_CODE_FIXTURES["84713020"]);

    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(
      validateGoogleDriveApiBaseUrl("https://www.googleapis.com"),
      "https://www.googleapis.com"
    );
    assert.equal(
      validateSharePointGraphBaseUrl("https://graph.microsoft.com"),
      "https://graph.microsoft.com"
    );
    assert.throws(() => validateSharePointDownloadUrl("https://169.254.169.254/latest/meta-data/"));
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");
    assert.equal(escapeSpreadsheetFormula("=1+1"), "'=1+1");
    assert.ok(!redactSecrets("Bearer ya29.sample_token_123456", ["ya29.sample_token_123456"]).includes("ya29.sample_token_123456"));

    const report = await auditFolder({
      source: "local",
      folderDir: join(STARTER_DIR, "samples"),
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });

    assert.equal(report.mode, "offline_dry_run");
    assert.equal(report.summary.filesScanned, 3);
    assert.ok(report.files.some((f) => f.format === "docx" && f.relPath === "enterprise-registration-policy.docx"));
    assert.ok(report.summary.expiredOrSupersededCount >= 6);
    assert.ok(report.summary.vbhnCount >= 2);
    assert.ok(report.summary.tthcDriftCount >= 2);
    assert.ok(report.summary.hsCodeCount >= 3);
    assert.equal(report.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(report.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);

    const sarif = buildSarifReport(report);
    assert.equal(sarif.$schema, SARIF_SCHEMA_URL);
    assert.equal(sarif.version, "2.1.0");
    assert.equal(sarif.runs[0].results.length, report.allFindings.length);

    const csv = formatCsvReport(report);
    assert.ok(csv.startsWith("provider,file_id,file_path,format,file_status,severity,rule_id"));
  });
});
