import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { auditVault } from "../examples/obsidian-legal-vault/src/auditor.mjs";
import { OFFLINE_PROCEDURE_FIXTURES } from "../examples/obsidian-legal-vault/src/dos-client.mjs";
import {
  BILINGUAL_DISCLAIMER,
  formatVietnamIsoDate,
  redactSecrets,
  sanitizeDvcqgUrl,
  sanitizeLuatAppUrl,
  validateDosLawBaseUrl,
} from "../examples/obsidian-legal-vault/src/security.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "obsidian-legal-vault");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const HARDCODED_SECRET_RE = /\bdos_sk_[A-Za-z0-9]{20,}\b/;
const UNSAFE_DOM_RE = /\.innerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b/;
const OBSOLETE_TTHC_CODE_RE = /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/;

const REQUIRED_FILES = [
  "package.json",
  "manifest.json",
  "versions.json",
  "main.js",
  ".env.example",
  "README.md",
  "README.vi.md",
  "src/core-security.mjs",
  "src/security.mjs",
  "src/parser.mjs",
  "src/dos-client.mjs",
  "src/formatter.mjs",
  "src/note-auditor.mjs",
  "src/vault-scanner.mjs",
  "src/auditor.mjs",
  "src/cli.mjs",
  "src/obsidian-plugin.mjs",
  "sample-vault/Enterprise-Registration-Checklist.md",
  "sample-vault/Civil-And-Travel-Procedures.md",
  "sample-vault/Customs-HS-Tariff-Notes.md",
  "test/obsidian-legal-vault.test.mjs",
];

// Plugin-shared modules must have zero `node:*` imports so `isDesktopOnly: false` holds on Obsidian Mobile.
const MOBILE_SAFE_PLUGIN_FILES = [
  "main.js",
  "src/core-security.mjs",
  "src/parser.mjs",
  "src/dos-client.mjs",
  "src/formatter.mjs",
  "src/note-auditor.mjs",
  "src/obsidian-plugin.mjs",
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

describe("examples/obsidian-legal-vault repo-level contract (Issue #553)", () => {
  it("contains all required starter files and valid zero-dependency manifests pinned at 0.55.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/obsidian-legal-vault/${rel}`
      );
    }

    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.version, "0.55.0");
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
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

    const manifest = JSON.parse(readFileSync(join(STARTER_DIR, "manifest.json"), "utf8"));
    assert.equal(manifest.id, "dos-law-citation-auditor");
    assert.equal(manifest.version, "0.55.0");
    assert.equal(manifest.authorUrl, "https://luat.app/");
    assert.equal(manifest.isDesktopOnly, false);
    assert.match(manifest.description, /Not legal.*advice/i);

    const versions = JSON.parse(readFileSync(join(STARTER_DIR, "versions.json"), "utf8"));
    assert.equal(versions["0.55.0"], manifest.minAppVersion);

    // Ensure every plugin-loaded module is free of `node:*` imports for Obsidian Mobile compatibility
    for (const rel of MOBILE_SAFE_PLUGIN_FILES) {
      const code = readFileSync(join(STARTER_DIR, rel), "utf8");
      assert.equal(
        /\bfrom\s+["']node:|\brequire\s*\(\s*["']node:/.test(code),
        false,
        `${rel} must not import Node-only built-ins when manifest.json sets isDesktopOnly: false`
      );
    }
  });

  it("enforces hygiene (zero retired hosts, hardcoded secrets, innerHTML, or obsolete TTHC codes) and bilingual disclaimers", () => {
    const files = collectFiles(STARTER_DIR);
    for (const file of files) {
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

  it("enforces Issue #545 offline TTHC & superseded decree parity (01/2021/NĐ-CP -> 168/2025/NĐ-CP, 1.001193, 1.004602)", () => {
    assert.equal(OFFLINE_PROCEDURE_FIXTURES["1.001193"]?.name, "Đăng ký khai sinh");
    assert.equal(
      OFFLINE_PROCEDURE_FIXTURES["1.004602"]?.name,
      "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế"
    );

    const corpProc = OFFLINE_PROCEDURE_FIXTURES["2.002043"];
    assert.ok(corpProc);
    assert.equal(corpProc.has_drift_alert, true);
    const basis = corpProc.legal_bases.find((b) => b.doc_number === "01/2021/NĐ-CP");
    assert.ok(basis);
    assert.equal(basis.effectiveness_status, "expired");
    assert.equal(basis.drift_alert, true);
    assert.equal(basis.drift_severity, "expired");
    assert.match(basis.drift_message, /168\/2025\/NĐ-CP/);
  });

  it("runs offline sample-vault audit with allowlists, Asia/Ho_Chi_Minh date, and Obsidian callout/frontmatter output", async () => {
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(
      sanitizeLuatAppUrl("https://luat.app/law/vn/nd/2025/168-nd-cp"),
      "https://luat.app/law/vn/nd/2025/168-nd-cp"
    );
    assert.equal(sanitizeLuatAppUrl("https://evil.example.com/law"), null);
    assert.equal(
      sanitizeDvcqgUrl("https://dichvucong.gov.vn/p/home"),
      "https://dichvucong.gov.vn/p/home"
    );
    assert.equal(sanitizeDvcqgUrl("https://evil.example.com/p/home"), null);

    const leaked = redactSecrets("Bearer dos_sk_sample_123", ["dos_sk_sample_123"]);
    assert.ok(!leaked.includes("dos_sk_sample_123"));

    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");

    const report = await auditVault({
      vaultDir: join(STARTER_DIR, "sample-vault"),
      asOfDate: "2026-07-01",
      offline: true,
    });

    assert.equal(report.mode, "offline_dry_run");
    assert.equal(report.counts.notesScanned, 3);
    assert.equal(report.counts.errors, 0);
    assert.ok(report.counts.superseded >= 1);
    assert.equal(report.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(report.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);

    const enterpriseNote = report.notes.find((n) =>
      n.relPath.includes("Enterprise-Registration-Checklist.md")
    );
    assert.ok(enterpriseNote);
    assert.equal(enterpriseNote.status, "action_required");
    assert.ok(enterpriseNote.calloutMarkdown.includes("168/2025/NĐ-CP"));
    assert.ok(enterpriseNote.calloutMarkdown.includes("https://luat.app/law/vn/nd/2025/168-nd-cp"));

    const civilNote = report.notes.find((n) =>
      n.relPath.includes("Civil-And-Travel-Procedures.md")
    );
    assert.ok(civilNote);
    assert.equal(civilNote.status, "clean");
    assert.ok(civilNote.citations.some((c) => c.procedureCode === "1.001193"));
    assert.ok(civilNote.citations.some((c) => c.procedureCode === "1.004602"));

    const customsNote = report.notes.find((n) =>
      n.relPath.includes("Customs-HS-Tariff-Notes.md")
    );
    assert.ok(customsNote);
    assert.ok(customsNote.citations.some((c) => c.hsCode === "84713020"));
    assert.ok(customsNote.citations.some((c) => c.hsCode === "09012110"));
    assert.ok(customsNote.citations.some((c) => c.hsCode === "85171300"));
  });
});
