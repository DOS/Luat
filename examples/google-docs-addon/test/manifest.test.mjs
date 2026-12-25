/**
 * Offline validation tests for Google Docs Apps Script Add-on `appsscript.json`
 * and `package.json` metadata (`examples/google-docs-addon/`).
 *
 * Run: `node --test examples/google-docs-addon/test/manifest.test.mjs`
 *
 * @license Apache-2.0
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ADDON_ROOT = resolve(__dirname, "..");
const MANIFEST_PATH = resolve(ADDON_ROOT, "appsscript.json");
const PKG_PATH = resolve(ADDON_ROOT, "package.json");

describe("Google Docs Apps Script appsscript.json Validation", () => {
  const raw = readFileSync(MANIFEST_PATH, "utf8");
  const manifest = JSON.parse(raw);

  it("declares V8 runtime, Asia/Ho_Chi_Minh timezone, Stackdriver logging, and zero external dependencies", () => {
    assert.equal(manifest.runtimeVersion, "V8");
    assert.equal(manifest.timeZone, "Asia/Ho_Chi_Minh");
    assert.equal(manifest.exceptionLogging, "STACKDRIVER");
    assert.deepEqual(manifest.dependencies, {});
  });

  it("requests strictly least-privilege OAuth scopes (documents.currentonly, container.ui, external_request)", () => {
    assert.deepEqual(manifest.oauthScopes, [
      "https://www.googleapis.com/auth/documents.currentonly",
      "https://www.googleapis.com/auth/script.container.ui",
      "https://www.googleapis.com/auth/script.external_request",
    ]);
    // Must never request broad Google Drive or all-documents scopes
    assert.doesNotMatch(raw, /\/auth\/drive\b/);
    assert.doesNotMatch(raw, /\/auth\/documents["']/);
  });

  it("pins urlFetchWhitelist strictly to https://api.dos.ai/v1/law/ with no wildcards or retired hosts", () => {
    assert.deepEqual(manifest.urlFetchWhitelist, ["https://api.dos.ai/v1/law/"]);
    assert.doesNotMatch(raw, /http:\/\//i);
    assert.doesNotMatch(raw, /\*/);
    assert.doesNotMatch(raw, new RegExp(["law", "dos", "ai"].join("\\."), "i"));
  });
});

describe("package.json Alignment & Zero-Dependency Policy", () => {
  it("matches active repo version 0.48.0, Apache-2.0 license, and zero runtime dependencies", () => {
    const pkg = JSON.parse(readFileSync(PKG_PATH, "utf8"));
    assert.equal(pkg.name, "dos-law-google-docs-addon");
    assert.equal(pkg.version, "0.48.0");
    assert.equal(pkg.private, true);
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(pkg.type, "module");
    assert.equal(pkg.dependencies, undefined);
    assert.equal(pkg.devDependencies, undefined);
  });
});
