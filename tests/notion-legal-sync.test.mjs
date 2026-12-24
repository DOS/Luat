import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BILINGUAL_DISCLAIMER,
  redactSecrets,
  sanitizeDvcqgUrl,
  validateDosLawBaseUrl,
  validateNotionBaseUrl,
} from "../examples/notion-legal-sync/src/security.mjs";
import { buildNotionUpsertPayload } from "../examples/notion-legal-sync/src/notion-client.mjs";
import { syncWatchlistToNotion } from "../examples/notion-legal-sync/src/sync.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "notion-legal-sync");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const HARDCODED_SECRET_RE = /\b(?:dos_sk|ntn|secret)_[A-Za-z0-9]{20,}\b/;

const REQUIRED_FILES = [
  "package.json",
  ".env.example",
  "watchlist.example.json",
  "README.md",
  "README.vi.md",
  "src/security.mjs",
  "src/dos-client.mjs",
  "src/notion-client.mjs",
  "src/sync.mjs",
  "src/cli.mjs",
  "test/notion-legal-sync.test.mjs",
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

describe("examples/notion-legal-sync repo-level contract", () => {
  it("contains all required starter files and valid zero-dependency package.json at 0.41.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(existsSync(join(STARTER_DIR, rel)), `Missing required file: examples/notion-legal-sync/${rel}`);
    }

    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.version, "0.41.0");
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(Object.keys(pkg.dependencies || {}).length, 0, "Starter must have zero runtime dependencies");
    assert.equal(Object.keys(pkg.devDependencies || {}).length, 0, "Starter must have zero devDependencies");
  });

  it("has zero retired hosts or hardcoded secrets and includes bilingual EN/VI disclaimers", () => {
    const files = collectFiles(STARTER_DIR);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      assert.ok(!RETIRED_HOST_RE.test(text), `Retired host found in ${file}`);
      assert.ok(!HARDCODED_SECRET_RE.test(text), `Possible hardcoded secret found in ${file}`);
    }

    const readmeEn = readFileSync(join(STARTER_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(STARTER_DIR, "README.vi.md"), "utf8");
    assert.ok(readmeEn.includes("https://api.dos.ai/v1/law"));
    assert.ok(readmeEn.includes("https://api.notion.com/v1"));
    assert.ok(readmeEn.includes("https://dichvucong.gov.vn/"));
    assert.ok(/Not legal advice/i.test(readmeEn));

    assert.ok(readmeVi.includes("https://api.dos.ai/v1/law"));
    assert.ok(readmeVi.includes("https://api.notion.com/v1"));
    assert.ok(readmeVi.includes("https://dichvucong.gov.vn/"));
    assert.ok(/Không phải tư vấn pháp lý/i.test(readmeVi));
  });

  it("enforces allowlists, redaction, and offline dry-run idempotent upsert payloads", async () => {
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(validateNotionBaseUrl("https://api.notion.com/v1"), "https://api.notion.com/v1");
    assert.equal(sanitizeDvcqgUrl("https://dichvucong.gov.vn/p/home"), "https://dichvucong.gov.vn/p/home");
    assert.equal(sanitizeDvcqgUrl("https://evil.example.com/p/home"), null);

    const leaked = redactSecrets("err dos_sk_sample123 ntn_sample456", ["dos_sk_sample123", "ntn_sample456"]);
    assert.ok(!leaked.includes("dos_sk_sample123"));
    assert.ok(!leaked.includes("ntn_sample456"));

    const watchlist = JSON.parse(readFileSync(join(STARTER_DIR, "watchlist.example.json"), "utf8"));
    const report = await syncWatchlistToNotion({
      watchlist,
      offline: true,
    });

    assert.equal(report.mode, "offline_dry_run");
    assert.equal(report.counts.total, 4);
    assert.equal(report.counts.errors, 0);
    assert.equal(report.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(report.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);

    const samplePayload = buildNotionUpsertPayload("12345678-1234-1234-1234-1234567890ab", {
      itemType: "Law",
      externalKey: "law:vn/nd/2020/123-nd-cp/art-10",
      name: "NĐ 123/2020 Điều 10",
      reference: "vn/nd/2020/123-nd-cp/art-10",
      owner: "Tax",
      asOfDate: "2026-07-01",
      effectivenessStatus: "effective",
      validRange: "2022-07-01 -> present",
      hasDriftAlert: false,
      driftSummary: "OK",
      tariffSummary: "",
      sourceUrl: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx",
    });
    assert.equal(samplePayload.externalKey, "law:vn/nd/2020/123-nd-cp/art-10");
    assert.equal(samplePayload.createPayload.properties["Source URL"].url, "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx");
  });
});
