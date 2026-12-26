/**
 * Repo-level verification test for `examples/google-docs-addon/` (Issue #527).
 *
 * Verifies required files, Apps Script manifest hygiene, package.json alignment,
 * zero XSS sinks / secret leaks, and bilingual README.md / README.vi.md parity
 * with mandatory non-professional-advice disclaimers.
 *
 * Run: `node --test tests/google-docs-addon.test.mjs`
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const ADDON_DIR = join(REPO_ROOT, "examples", "google-docs-addon");

const REQUIRED_FILES = [
  "appsscript.json",
  "Code.gs",
  "PlaybookEngine.gs",
  "Sidebar.html",
  "package.json",
  "README.md",
  "README.vi.md",
  "test/manifest.test.mjs",
  "test/core-and-api.test.mjs",
  "test/ui-safety.test.mjs",
];

const EN_DISCLAIMER =
  "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.";

const VI_DISCLAIMER =
  "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.";

describe("Google Docs Apps Script Add-on Starter (Issue #527)", () => {
  it("contains all required starter files, bilingual docs, and offline unit tests", () => {
    for (const rel of REQUIRED_FILES) {
      const full = join(ADDON_DIR, rel);
      assert.ok(existsSync(full), `Missing required file: examples/google-docs-addon/${rel}`);
    }
  });

  it("enforces bilingual README.md and README.vi.md with canonical non-professional-advice disclaimers", () => {
    const enReadme = readFileSync(join(ADDON_DIR, "README.md"), "utf8");
    const viReadme = readFileSync(join(ADDON_DIR, "README.vi.md"), "utf8");

    assert.ok(enReadme.includes(EN_DISCLAIMER), "README.md must include canonical EN disclaimer");
    assert.ok(viReadme.includes(VI_DISCLAIMER), "README.vi.md must include canonical VI disclaimer");
    assert.match(enReadme, /https:\/\/api\.dos\.ai\/v1\/law/);
    assert.match(enReadme, /https:\/\/dichvucong\.gov\.vn\//);
    assert.match(viReadme, /https:\/\/api\.dos\.ai\/v1\/law/);
    assert.match(viReadme, /https:\/\/dichvucong\.gov\.vn\//);
  });

  it("enforces strict Apps Script manifest security & package.json 0.53.0 zero-dependency policy", () => {
    const manifest = JSON.parse(readFileSync(join(ADDON_DIR, "appsscript.json"), "utf8"));
    const pkg = JSON.parse(readFileSync(join(ADDON_DIR, "package.json"), "utf8"));

    assert.equal(manifest.runtimeVersion, "V8");
    assert.deepEqual(manifest.urlFetchWhitelist, ["https://api.dos.ai/v1/law/"]);
    assert.ok(manifest.oauthScopes.includes("https://www.googleapis.com/auth/documents.currentonly"));

    assert.equal(pkg.version, "0.53.0");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(pkg.dependencies, undefined);
    assert.equal(pkg.devDependencies, undefined);
  });

  it("has zero innerHTML/outerHTML/document.write sinks, zero retired hosts, and zero real API keys", () => {
    const codeFiles = ["Code.gs", "PlaybookEngine.gs", "Sidebar.html"];
    for (const rel of codeFiles) {
      const content = readFileSync(join(ADDON_DIR, rel), "utf8");
      assert.doesNotMatch(content, /\.innerHTML\b/, `${rel} must not use innerHTML`);
      assert.doesNotMatch(content, /\.outerHTML\b/, `${rel} must not use outerHTML`);
      assert.doesNotMatch(content, /\bdocument\.write\b/, `${rel} must not use document.write`);
      assert.doesNotMatch(content, /\blaw\.dos\.ai\b/i, `${rel} must not reference retired host`);
      assert.doesNotMatch(
        content,
        /\bdos_sk_(?!\[REDACTED\])[A-Za-z0-9_-]{8,}/,
        `${rel} must not contain hardcoded API keys`
      );
    }
  });
});
