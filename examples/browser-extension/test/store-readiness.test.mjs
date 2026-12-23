import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  collectExtensionPackageFiles,
  stageExtensionPackage,
  validateStrictPackageContents,
} from "../scripts/package-extension.mjs";

const EXT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const README_EN_PATH = join(EXT_DIR, "README.md");
const README_VI_PATH = join(EXT_DIR, "README.vi.md");
const CWS_PATH = join(EXT_DIR, "CHROMEWEBSTORE.md");
const PACKAGER_PATH = join(EXT_DIR, "scripts", "package-extension.mjs");

// Construct banned tokens dynamically so repo-wide hygiene scans do not flag test code.
const RETIRED_HOST_RE = new RegExp(["\\blaw", "dos", "ai\\b"].join("\\."), "i");
const SERVER_BOUND_TENANT_RE = new RegExp(["\\btenant", "org", "id\\b"].join("_"), "i");
const REAL_SECRET_RE = /dos_sk_[A-Za-z0-9]{16,}/;

function extractBoldFieldValue(markdown, fieldName) {
  const escaped = fieldName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`\\*\\*${escaped}\\*\\*[^\\n]*\\n([^\\n]+)`);
  const match = markdown.match(re);
  return match ? match[1].trim() : null;
}

function extractDetailedDescription(markdown) {
  const startMatch = markdown.match(/\*\*Detailed Description\*\*[^\n]*\n/);
  if (!startMatch) return null;
  const afterStart = markdown.slice(startMatch.index + startMatch[0].length);
  const endIdx = afterStart.search(/\n\*\*(?:Category|Single Purpose|Primary Language)\*\*/);
  if (endIdx === -1) return null;
  return afterStart.slice(0, endIdx).trim();
}

test("bilingual README.md and README.vi.md exist and cover Chrome/Edge setup, features, privacy, and commands", () => {
  assert.ok(existsSync(README_EN_PATH), "README.md must exist");
  assert.ok(existsSync(README_VI_PATH), "README.vi.md must exist");

  const en = readFileSync(README_EN_PATH, "utf8");
  const vi = readFileSync(README_VI_PATH, "utf8");

  assert.match(en, /README\.vi\.md/, "README.md must link to README.vi.md");
  assert.match(vi, /README\.md/, "README.vi.md must link to README.md");

  for (const [label, text] of [
    ["README.md", en],
    ["README.vi.md", vi],
  ]) {
    assert.match(text, /chrome:\/\/extensions/, `${label} must document chrome://extensions`);
    assert.match(text, /edge:\/\/extensions/, `${label} must document edge://extensions`);
    assert.match(text, /Load unpacked/, `${label} must document Load unpacked`);
    assert.match(text, /https:\/\/luat\.app\/api-mcp/, `${label} must link to https://luat.app/api-mcp`);
    assert.match(text, /chrome\.storage\.local/, `${label} must document chrome.storage.local API key storage`);
    assert.match(text, /https:\/\/api\.dos\.ai/, `${label} must document https://api.dos.ai`);
    assert.match(text, /https:\/\/beta-api\.dos\.ai/, `${label} must document https://beta-api.dos.ai`);
    assert.match(text, /<all_urls>/, `${label} must explicitly explain zero <all_urls> permission`);
    assert.match(text, /Án lệ TANDTC/, `${label} must cover Án lệ TANDTC precedents`);
    assert.match(text, /\.gov\.vn/, `${label} must cover official .gov.vn templates`);
    assert.match(text, /HOLD/, `${label} must document fail-closed HOLD gate`);
    assert.match(text, /REFUSE/, `${label} must document fail-closed REFUSE gate`);
    assert.match(text, /node --test/, `${label} must document offline node --test command`);
    assert.match(text, /package-extension\.mjs --dry-run/, `${label} must document package-extension.mjs --dry-run`);
    assert.match(text, /CHROMEWEBSTORE\.md/, `${label} must reference CHROMEWEBSTORE.md`);
  }
});

test("CHROMEWEBSTORE.md has valid store listing metadata, <=132-char short description, and zero implementation jargon in Detailed Description", () => {
  assert.ok(existsSync(CWS_PATH), "CHROMEWEBSTORE.md must exist");
  const cws = readFileSync(CWS_PATH, "utf8");

  const extName = extractBoldFieldValue(cws, "Extension Name");
  assert.ok(extName && extName.length > 0 && extName.length <= 75, `Extension Name must be 1..75 chars, got: ${JSON.stringify(extName)}`);

  const shortDesc = extractBoldFieldValue(cws, "Short Description");
  assert.ok(
    shortDesc && shortDesc.length > 0 && shortDesc.length <= 132,
    `Short Description must be 1..132 chars, got ${shortDesc?.length ?? 0} chars: ${JSON.stringify(shortDesc)}`
  );

  const detailedDesc = extractDetailedDescription(cws);
  assert.ok(detailedDesc && detailedDesc.length >= 200, "Detailed Description must be substantive");

  const forbiddenJargon = [
    /\bservice\s+worker\b/i,
    /\bDOM\s+API\b/i,
    /\bMutationObserver\b/i,
    /\bShadow\s+DOM\b/i,
    /\bchrome\.storage\b/i,
    /\bchrome\.runtime\b/i,
    /\bManifest\s+V3\b/i,
    /\bJavaScript\b/i,
    /\bcontent\s+script\b/i,
  ];
  for (const pattern of forbiddenJargon) {
    assert.doesNotMatch(
      detailedDesc,
      pattern,
      `Detailed Description must not contain implementation jargon matching ${pattern}`
    );
  }
});

test("CHROMEWEBSTORE.md covers Permissions Justification, Privacy & Data Use, Edge Add-ons, Pre-Publish Checklist, and Version History", () => {
  const cws = readFileSync(CWS_PATH, "utf8");

  // Required sections
  assert.match(cws, /^## Permissions Justification/m);
  assert.match(cws, /^## Privacy & Data Use/m);
  assert.match(cws, /^## Pre-Publish Review Checklist/m);
  assert.match(cws, /^## Version History/m);

  // All 4 permissions + 2 host_permissions + why <all_urls> is NOT requested
  for (const perm of [
    "`contextMenus`",
    "`sidePanel`",
    "`storage`",
    "`alarms`",
    "`https://api.dos.ai/*`",
    "`https://beta-api.dos.ai/*`",
  ]) {
    assert.ok(cws.includes(perm), `CHROMEWEBSTORE.md Permissions Justification must cover ${perm}`);
  }
  assert.match(cws, /Why `<all_urls>` Is NOT Requested/i);

  // Privacy & Data Use specifics
  assert.match(cws, /https:\/\/luat\.app\/privacy/);
  assert.match(cws, /chrome\.storage\.local/);
  assert.match(cws, /zero background browsing history tracking|no browsing history/i);
  assert.match(cws, /zero third-party analytics|no third-party analytics/i);

  // Pre-Publish Checklist items
  assert.match(cws, /16×16/);
  assert.match(cws, /48×48/);
  assert.match(cws, /128×128/);
  assert.match(cws, /1280×800/);
  assert.match(cws, /package-extension\.mjs/);

  // Edge Add-ons & Version History (current manifest.version + historical 0.24.0)
  assert.match(cws, /Microsoft Edge Add-ons/i);
  const manifest = JSON.parse(readFileSync(join(EXT_DIR, "manifest.json"), "utf8"));
  assert.match(cws, new RegExp(`\\|\\s*${manifest.version.replaceAll(".", "\\.")}\\s*\\|`));
  assert.match(cws, /\|\s*0\.24\.0\s*\|/);
});

test("hygiene: zero retired host, server-bound tenant field, or real dos_sk_ secrets across docs and scripts", () => {
  for (const filePath of [README_EN_PATH, README_VI_PATH, CWS_PATH, PACKAGER_PATH]) {
    const content = readFileSync(filePath, "utf8");
    assert.doesNotMatch(content, RETIRED_HOST_RE, `${filePath} must not reference retired host`);
    assert.doesNotMatch(content, SERVER_BOUND_TENANT_RE, `${filePath} must not expose server-bound tenant field`);
    assert.doesNotMatch(content, REAL_SECRET_RE, `${filePath} must not contain real dos_sk_ secrets`);
  }
});

test("package-extension.mjs includes runtime extension files and strictly excludes dev/store/test artifacts", (t) => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "dos-luat-ext-fixture-"));
  const outDir = mkdtempSync(join(tmpdir(), "dos-luat-ext-out-"));
  t.after(() => {
    rmSync(fixtureRoot, { recursive: true, force: true });
    rmSync(outDir, { recursive: true, force: true });
  });

  const expectedIncluded = [
    "manifest.json",
    "icons/icon-16.png",
    "icons/icon-48.png",
    "icons/icon-128.png",
    "src/background.js",
    "src/client.js",
    "src/scripts/nested-helper.js",
    "sidepanel/index.html",
    "sidepanel/app.js",
    "options/index.html",
    "options/app.js",
  ].sort();

  const excludedFixtures = [
    ".git/HEAD",
    "node_modules/fake-pkg/index.js",
    "src/node_modules/nested-pkg/index.js",
    ".env",
    ".env.local",
    "CHROMEWEBSTORE.md",
    "README.md",
    "README.vi.md",
    "package.json",
    "scripts/package-extension.mjs",
    "test/store-readiness.test.mjs",
    "src/client.test.mjs",
    ".DS_Store",
  ];

  for (const rel of [...expectedIncluded, ...excludedFixtures]) {
    const full = join(fixtureRoot, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, `fixture:${rel}\n`, "utf8");
  }

  // Symlink inside fixture must be excluded with a warning
  symlinkSync(join(fixtureRoot, "manifest.json"), join(fixtureRoot, "src", "link.js"));

  // Pre-populate stale file in outDir: must refuse without force, and clean when force: true
  writeFileSync(join(outDir, "stale-old-file.env"), "STALE=1\n", "utf8");
  assert.throws(
    () => stageExtensionPackage(fixtureRoot, outDir, { strict: true }),
    /not empty/
  );
  assert.ok(
    existsSync(join(outDir, "stale-old-file.env")),
    "Refused non-empty outDir must not delete pre-existing files"
  );

  const collected = collectExtensionPackageFiles(fixtureRoot);
  assert.deepEqual(collected.included, expectedIncluded);
  assert.ok(
    collected.warnings.some((w) => w.includes("src/link.js")),
    "Symlinks must be excluded with a warning"
  );

  for (const expectedExcluded of [
    ".git/",
    "node_modules/",
    "src/node_modules/",
    "src/link.js",
    ".env",
    ".env.local",
    "CHROMEWEBSTORE.md",
    "README.md",
    "README.vi.md",
    "package.json",
    "scripts/",
    "test/",
    "src/client.test.mjs",
    ".DS_Store",
  ]) {
    assert.ok(
      collected.excluded.includes(expectedExcluded),
      `Expected '${expectedExcluded}' in excluded list, got: ${JSON.stringify(collected.excluded)}`
    );
  }

  const strictCheck = validateStrictPackageContents(collected.included);
  assert.equal(strictCheck.ok, true, "Full fixture must pass strict check");

  const staged = stageExtensionPackage(fixtureRoot, outDir, { strict: true, force: true });
  assert.equal(staged.copiedCount, expectedIncluded.length);
  assert.ok(!existsSync(join(outDir, "stale-old-file.env")), "Stale files in outDir must be cleared when force: true");
  for (const rel of expectedIncluded) {
    assert.ok(existsSync(join(outDir, rel)), `Staged bundle must contain ${rel}`);
  }
  for (const forbiddenRel of [
    "CHROMEWEBSTORE.md",
    "README.md",
    "README.vi.md",
    "package.json",
    ".env",
    ".DS_Store",
    "scripts/package-extension.mjs",
    "test/store-readiness.test.mjs",
    "src/client.test.mjs",
    ".git/HEAD",
    "node_modules/fake-pkg/index.js",
  ]) {
    assert.ok(!existsSync(join(outDir, forbiddenRel)), `Staged bundle must NOT contain ${forbiddenRel}`);
  }
});

test("package-extension.mjs --strict rejects incomplete fixture missing manifest.json or runtime dirs", (t) => {
  const incompleteDir = mkdtempSync(join(tmpdir(), "dos-luat-ext-incomplete-"));
  t.after(() => {
    rmSync(incompleteDir, { recursive: true, force: true });
  });
  writeFileSync(join(incompleteDir, "README.md"), "# docs only\n", "utf8");

  const collected = collectExtensionPackageFiles(incompleteDir);
  const strictCheck = validateStrictPackageContents(collected.included);
  assert.equal(strictCheck.ok, false);
  assert.ok(strictCheck.missing.includes("manifest.json"));
  assert.ok(strictCheck.missing.includes("icons/"));
  assert.ok(strictCheck.missing.includes("src/"));
  assert.ok(strictCheck.missing.includes("sidepanel/"));
  assert.ok(strictCheck.missing.includes("options/"));
});

test("package-extension.mjs safety guards reject unsafe --out paths", (t) => {
  const parentRoot = mkdtempSync(join(tmpdir(), "dos-luat-ext-guards-"));
  const extRoot = join(parentRoot, "ext");
  mkdirSync(join(extRoot, "src"), { recursive: true });
  mkdirSync(join(extRoot, "scripts"), { recursive: true });
  mkdirSync(join(extRoot, ".git"), { recursive: true });
  writeFileSync(join(extRoot, "manifest.json"), "{}\n", "utf8");
  writeFileSync(join(extRoot, "scripts", "keep.mjs"), "// keep\n", "utf8");
  writeFileSync(join(extRoot, ".git", "HEAD"), "ref: refs/heads/main\n", "utf8");
  t.after(() => {
    rmSync(parentRoot, { recursive: true, force: true });
  });

  assert.throws(
    () => stageExtensionPackage(extRoot, extRoot, { force: true }),
    /must not be the same/
  );
  assert.throws(
    () => stageExtensionPackage(extRoot, parentRoot, { force: true }),
    /must not be a parent/
  );
  assert.throws(
    () => stageExtensionPackage(extRoot, join(extRoot, "src", "out"), { force: true }),
    /disallowed path/
  );
  assert.throws(
    () => stageExtensionPackage(extRoot, join(extRoot, "scripts"), { force: true }),
    /disallowed path/
  );
  assert.throws(
    () => stageExtensionPackage(extRoot, join(extRoot, ".git"), { force: true }),
    /disallowed path/
  );
  assert.ok(existsSync(join(extRoot, "scripts", "keep.mjs")), "scripts/ must remain untouched");
  assert.ok(existsSync(join(extRoot, ".git", "HEAD")), ".git/ must remain untouched");

  // Staging inside dist/ is allowed
  const distStage = stageExtensionPackage(extRoot, join(extRoot, "dist", "bundle"));
  assert.equal(distStage.copiedCount, 1);
  assert.ok(existsSync(join(extRoot, "dist", "bundle", "manifest.json")));
});

test("manifest.json parity check (when sibling runtime manifest.json is present in examples/browser-extension)", (t) => {
  const manifestPath = join(EXT_DIR, "manifest.json");
  if (!existsSync(manifestPath)) {
    t.skip("manifest.json is delivered by sibling Wave v0.36.0 Stage A PR");
    return;
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const cws = readFileSync(CWS_PATH, "utf8");

  assert.equal(manifest.manifest_version, 3, "manifest_version must be 3");
  assert.ok(
    !(manifest.host_permissions ?? []).includes("<all_urls>"),
    "manifest.json must not request <all_urls>"
  );
  for (const perm of manifest.permissions ?? []) {
    assert.ok(
      cws.includes(`\`${perm}\``),
      `CHROMEWEBSTORE.md must justify manifest permission '${perm}'`
    );
  }
  for (const host of manifest.host_permissions ?? []) {
    assert.ok(
      cws.includes(`\`${host}\``),
      `CHROMEWEBSTORE.md must justify manifest host_permission '${host}'`
    );
  }
});

test("CLI: package-extension.mjs --dry-run runs cleanly on examples/browser-extension and excludes docs/scripts/test", () => {
  const stdout = execFileSync(process.execPath, [PACKAGER_PATH, "--dry-run"], {
    encoding: "utf8",
  });
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.mode, "dry-run");
  assert.equal(parsed.valid, true);
  assert.ok(Array.isArray(parsed.included));
  assert.ok(Array.isArray(parsed.excluded));

  for (const mustExclude of [
    "CHROMEWEBSTORE.md",
    "README.md",
    "README.vi.md",
    "scripts/",
    "test/",
  ]) {
    assert.ok(
      parsed.excluded.includes(mustExclude),
      `CLI --dry-run must exclude ${mustExclude}, got: ${JSON.stringify(parsed.excluded)}`
    );
    assert.ok(
      !parsed.included.includes(mustExclude),
      `CLI --dry-run must NOT include ${mustExclude}`
    );
  }
});
