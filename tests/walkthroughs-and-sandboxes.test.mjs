import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const EXPECTED_RELEASE_VERSION = "0.38.0";

const SANDBOX_ROOT_REL = "examples/sandbox-templates";
const PLAYWRIGHT_ROOT_REL = "examples/playwright-demos";
const SITE_ROOT_REL = "site";

const EXPECTED_TEMPLATE_IDS = [
  "legal-search-ts",
  "webhook-verifier-ts",
  "mcp-agent-inspector",
  "templates-and-vbhn",
];

const EXPECTED_PLAYWRIGHT_SCENARIOS = [
  "01-docs-portal-explorer.spec.mjs.example",
  "02-legal-search-and-catalog-degraded.spec.mjs.example",
  "03-templates-and-vbhn-badge.spec.mjs.example",
  "04-legal-watch-webhook-replay.spec.mjs.example",
  "05-hs-and-tthc.spec.mjs.example",
];

const EXPECTED_SITE_EMBEDDED_SCENARIOS = EXPECTED_PLAYWRIGHT_SCENARIOS.slice(0, 4);

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const REAL_API_KEY_RE =
  /\bdos_sk_(?!replace_me\b|test_|mock_|loopback_|unconfigured_|secret_token_9999\b|secret_mock_token_9999\b|leaked_key_999\b|example|placeholder|demo_|fake_|sample_|synthetic_|live_(?:123456|abc123|abc12345|abc123456|leaked_key|secret999)\b)[A-Za-z0-9_-]{16,}/;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const FORBIDDEN_COMMITTED_PATH_RE =
  /(?:^|\/)(?:dist|node_modules|test-results|playwright-report|\.wrangler|\.dart_tool|__pycache__|\.next|\.nuxt|\.svelte-kit|build|target|vendor|bin|obj)\/|(?:^|\/)(?:pubspec\.lock|deno\.lock)$|\.pyc$/i;

const STACKBLITZ_URL_RE =
  /https:\/\/stackblitz\.com\/github\/DOS\/Luat\/tree\/main\/([A-Za-z0-9._/-]+)/g;
const CODESANDBOX_URL_RE =
  /https:\/\/codesandbox\.io\/p\/github\/DOS\/Luat\/main\?file=\/([A-Za-z0-9._/-]+)/g;
const PLAYWRIGHT_BLOB_URL_RE =
  /https:\/\/github\.com\/DOS\/Luat\/blob\/main\/(examples\/playwright-demos\/scenarios\/[A-Za-z0-9._/-]+)/g;

function walkFiles(dirPath, skipBuildDirs = false) {
  const results = [];
  if (!existsSync(dirPath)) return results;
  for (const entry of readdirSync(dirPath)) {
    const full = join(dirPath, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (
        skipBuildDirs &&
        /^(?:dist|node_modules|test-results|playwright-report|\.wrangler|\.dart_tool|__pycache__|\.next|\.nuxt|\.svelte-kit|build|target|vendor|bin|obj)$/.test(
          entry
        )
      ) {
        continue;
      }
      results.push(...walkFiles(full, skipBuildDirs));
    } else {
      if (skipBuildDirs && /^(?:pubspec\.lock|deno\.lock)$|\.pyc$/i.test(entry)) {
        continue;
      }
      results.push(full);
    }
  }
  return results;
}

function getCommittedFiles(relDir) {
  const gitRes = spawnSync("git", ["ls-files", relDir], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  if (gitRes.status === 0 && gitRes.stdout.trim().length > 0) {
    return gitRes.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }
  return walkFiles(join(REPO_ROOT, relDir), false).map((full) =>
    relative(REPO_ROOT, full).replace(/\\/g, "/")
  );
}

function extractAllMatches(text, regex) {
  const results = [];
  const re = new RegExp(regex.source, regex.flags);
  let match;
  while ((match = re.exec(text)) !== null) {
    results.push({ full: match[0], target: match[1] });
  }
  return results;
}

describe("Wave v0.38.0 Interactive Walkthroughs, Cloud Sandboxes & Playwright Demos parity", () => {
  it("sandbox-templates and playwright-demos both have non-empty bilingual README.md and README.vi.md (>= 200 chars)", () => {
    for (const relDir of [SANDBOX_ROOT_REL, PLAYWRIGHT_ROOT_REL]) {
      for (const readmeName of ["README.md", "README.vi.md"]) {
        const readmePath = join(REPO_ROOT, relDir, readmeName);
        assert.ok(existsSync(readmePath), `Missing ${relDir}/${readmeName}`);
        const content = readFileSync(readmePath, "utf8").trim();
        assert.ok(
          content.length >= 200,
          `${relDir}/${readmeName} is unexpectedly short (${content.length} chars)`
        );
      }
      const en = readFileSync(join(REPO_ROOT, relDir, "README.md"), "utf8");
      const vi = readFileSync(join(REPO_ROOT, relDir, "README.vi.md"), "utf8");
      assert.ok(en.includes("./README.vi.md"), `${relDir}/README.md must link to ./README.vi.md`);
      assert.ok(vi.includes("./README.md"), `${relDir}/README.vi.md must link to ./README.md`);
    }
  });

  it("all sandbox-templates and playwright-demos manifests have zero third-party runtime deps and align to v0.38.0", () => {
    const catalogPath = join(REPO_ROOT, SANDBOX_ROOT_REL, "catalog.json");
    assert.ok(existsSync(catalogPath), "Missing examples/sandbox-templates/catalog.json");
    const catalog = JSON.parse(readFileSync(catalogPath, "utf8"));
    assert.equal(
      catalog.sdk_version,
      EXPECTED_RELEASE_VERSION,
      `examples/sandbox-templates/catalog.json sdk_version must be ${EXPECTED_RELEASE_VERSION}`
    );
    assert.equal(catalog.templates.length, EXPECTED_TEMPLATE_IDS.length);
    assert.deepEqual(
      catalog.templates.map((t) => t.id),
      EXPECTED_TEMPLATE_IDS
    );

    for (const id of EXPECTED_TEMPLATE_IDS) {
      const pkgPath = join(REPO_ROOT, SANDBOX_ROOT_REL, id, "package.json");
      assert.ok(existsSync(pkgPath), `Missing ${SANDBOX_ROOT_REL}/${id}/package.json`);
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
      assert.equal(
        pkg.version,
        EXPECTED_RELEASE_VERSION,
        `${SANDBOX_ROOT_REL}/${id}/package.json version must be ${EXPECTED_RELEASE_VERSION}`
      );
      assert.equal(pkg.license, "Apache-2.0", `${id}/package.json license must be Apache-2.0`);
      assert.equal(pkg.private, true, `${id}/package.json must set private: true`);
      assert.deepEqual(
        pkg.dependencies,
        { "@dos.ai/law": `^${EXPECTED_RELEASE_VERSION}` },
        `${id}/package.json must depend only on @dos.ai/law ^${EXPECTED_RELEASE_VERSION}`
      );
      assert.equal(
        Object.keys(pkg.devDependencies ?? {}).length,
        0,
        `${id}/package.json must have zero devDependencies`
      );
    }

    const pwPkgPath = join(REPO_ROOT, PLAYWRIGHT_ROOT_REL, "package.json");
    assert.ok(existsSync(pwPkgPath), `Missing ${PLAYWRIGHT_ROOT_REL}/package.json`);
    const pwPkg = JSON.parse(readFileSync(pwPkgPath, "utf8"));
    assert.equal(
      pwPkg.version,
      EXPECTED_RELEASE_VERSION,
      `${PLAYWRIGHT_ROOT_REL}/package.json version must be ${EXPECTED_RELEASE_VERSION}`
    );
    assert.equal(pwPkg.license, "Apache-2.0", `${PLAYWRIGHT_ROOT_REL}/package.json license must be Apache-2.0`);
    assert.equal(pwPkg.private, true, `${PLAYWRIGHT_ROOT_REL}/package.json must set private: true`);
    assert.deepEqual(
      pwPkg.dependencies,
      {},
      `${PLAYWRIGHT_ROOT_REL}/package.json must have empty dependencies`
    );
    assert.equal(
      Object.keys(pwPkg.devDependencies ?? {}).length,
      0,
      `${PLAYWRIGHT_ROOT_REL}/package.json must have zero devDependencies`
    );
  });

  it("cross-artifact link integrity: every StackBlitz, CodeSandbox, and Playwright URL in catalog.json and site/ targets a real committed file on disk", () => {
    const committedSet = new Set([
      ...getCommittedFiles(SANDBOX_ROOT_REL),
      ...getCommittedFiles(PLAYWRIGHT_ROOT_REL),
    ]);

    const scenarioFiles = readdirSync(join(REPO_ROOT, PLAYWRIGHT_ROOT_REL, "scenarios"))
      .filter((f) => f.endsWith(".spec.mjs.example"))
      .sort();
    assert.deepEqual(scenarioFiles, EXPECTED_PLAYWRIGHT_SCENARIOS);
    for (const scenarioFile of EXPECTED_PLAYWRIGHT_SCENARIOS) {
      const scenarioRel = `${PLAYWRIGHT_ROOT_REL}/scenarios/${scenarioFile}`;
      assert.ok(
        committedSet.has(scenarioRel),
        `Playwright scenario file is not committed in git: ${scenarioRel}`
      );
    }

    // 1. Verify catalog.json links & scenario prefixes
    const catalog = JSON.parse(
      readFileSync(join(REPO_ROOT, SANDBOX_ROOT_REL, "catalog.json"), "utf8")
    );
    for (const tpl of catalog.templates) {
      const entryFull = join(REPO_ROOT, tpl.entry);
      assert.ok(existsSync(entryFull) && statSync(entryFull).isFile(), `Missing catalog entry: ${tpl.entry}`);
      assert.ok(committedSet.has(tpl.entry), `Catalog entry is not committed in git: ${tpl.entry}`);

      const sbMatches = extractAllMatches(tpl.stackblitz_url, STACKBLITZ_URL_RE);
      assert.equal(sbMatches.length, 1, `Invalid stackblitz_url for ${tpl.id}: ${tpl.stackblitz_url}`);
      assert.equal(
        sbMatches[0].full,
        tpl.stackblitz_url,
        `stackblitz_url for ${tpl.id} must match exact canonical URL without trailing characters`
      );
      const sbDirFull = join(REPO_ROOT, sbMatches[0].target);
      assert.ok(
        existsSync(sbDirFull) && statSync(sbDirFull).isDirectory(),
        `StackBlitz target directory missing on disk: ${sbMatches[0].target}`
      );
      assert.ok(
        committedSet.has(`${sbMatches[0].target}/index.mjs`),
        `StackBlitz target missing committed index.mjs: ${sbMatches[0].target}`
      );

      const csbMatches = extractAllMatches(tpl.codesandbox_url, CODESANDBOX_URL_RE);
      assert.equal(csbMatches.length, 1, `Invalid codesandbox_url for ${tpl.id}: ${tpl.codesandbox_url}`);
      assert.equal(
        csbMatches[0].full,
        tpl.codesandbox_url,
        `codesandbox_url for ${tpl.id} must match exact canonical URL without trailing characters`
      );
      const csbFileFull = join(REPO_ROOT, csbMatches[0].target);
      assert.ok(
        existsSync(csbFileFull) && statSync(csbFileFull).isFile(),
        `CodeSandbox target file missing on disk: ${csbMatches[0].target}`
      );
      assert.ok(
        committedSet.has(csbMatches[0].target),
        `CodeSandbox target file is not committed in git: ${csbMatches[0].target}`
      );

      const matchedScenario = scenarioFiles.find((f) =>
        f.startsWith(`${tpl.playwright_scenario}-`)
      );
      assert.ok(
        matchedScenario,
        `catalog.json playwright_scenario '${tpl.playwright_scenario}' for '${tpl.id}' does not match any file in ${PLAYWRIGHT_ROOT_REL}/scenarios/`
      );
      const scenarioRel = `${PLAYWRIGHT_ROOT_REL}/scenarios/${matchedScenario}`;
      assert.ok(
        committedSet.has(scenarioRel),
        `Playwright scenario file is not committed in git: ${scenarioRel}`
      );
    }

    // 2. Verify every StackBlitz, CodeSandbox & Playwright URL embedded in site/app.js and site/index.html
    const siteApp = readFileSync(join(REPO_ROOT, SITE_ROOT_REL, "app.js"), "utf8");
    const siteHtml = readFileSync(join(REPO_ROOT, SITE_ROOT_REL, "index.html"), "utf8");

    const siteSources = [
      { label: "site/app.js", content: siteApp, minLinks: 4 },
      { label: "site/index.html", content: siteHtml, minLinks: 1 },
    ];

    for (const src of siteSources) {
      const sbLinks = extractAllMatches(src.content, STACKBLITZ_URL_RE);
      const csbLinks = extractAllMatches(src.content, CODESANDBOX_URL_RE);
      const pwLinks = extractAllMatches(src.content, PLAYWRIGHT_BLOB_URL_RE);

      assert.ok(
        sbLinks.length >= src.minLinks,
        `${src.label}: expected at least ${src.minLinks} StackBlitz URL(s), found ${sbLinks.length}`
      );
      assert.ok(
        csbLinks.length >= src.minLinks,
        `${src.label}: expected at least ${src.minLinks} CodeSandbox URL(s), found ${csbLinks.length}`
      );
      assert.ok(
        pwLinks.length >= src.minLinks,
        `${src.label}: expected at least ${src.minLinks} Playwright scenario URL(s), found ${pwLinks.length}`
      );

      for (const { full, target } of sbLinks) {
        const dirFull = join(REPO_ROOT, target);
        assert.ok(
          existsSync(dirFull) && statSync(dirFull).isDirectory(),
          `${src.label}: broken StackBlitz URL '${full}' (missing directory '${target}')`
        );
        assert.ok(
          committedSet.has(`${target}/index.mjs`),
          `${src.label}: StackBlitz URL '${full}' missing committed '${target}/index.mjs'`
        );
      }

      for (const { full, target } of csbLinks) {
        const fileFull = join(REPO_ROOT, target);
        assert.ok(
          existsSync(fileFull) && statSync(fileFull).isFile(),
          `${src.label}: broken CodeSandbox URL '${full}' (missing file '${target}')`
        );
        assert.ok(
          committedSet.has(target),
          `${src.label}: CodeSandbox URL '${full}' target not committed: '${target}'`
        );
      }

      for (const { full, target } of pwLinks) {
        const fileFull = join(REPO_ROOT, target);
        assert.ok(
          existsSync(fileFull) && statSync(fileFull).isFile(),
          `${src.label}: broken Playwright URL '${full}' (missing file '${target}')`
        );
        assert.ok(
          committedSet.has(target),
          `${src.label}: Playwright URL '${full}' target not committed: '${target}'`
        );
      }
    }

    // 3. Ensure all 4 sandbox templates and the 4 site-embedded Playwright scenarios are wired into site/app.js
    for (const id of EXPECTED_TEMPLATE_IDS) {
      assert.ok(
        siteApp.includes(`examples/sandbox-templates/${id}`),
        `site/app.js must embed sandbox template '${id}'`
      );
    }
    for (const scenarioFile of EXPECTED_SITE_EMBEDDED_SCENARIOS) {
      assert.ok(
        siteApp.includes(scenarioFile),
        `site/app.js must embed Playwright scenario '${scenarioFile}'`
      );
    }
  });

  it("hygiene: zero retired law.dos.ai, zero real dos_sk_ keys, zero literal tenant_org_id, and zero forbidden committed artifacts", () => {
    for (const relDir of [SANDBOX_ROOT_REL, PLAYWRIGHT_ROOT_REL, SITE_ROOT_REL]) {
      const committed = getCommittedFiles(relDir);
      for (const relPath of committed) {
        assert.equal(
          FORBIDDEN_COMMITTED_PATH_RE.test(relPath),
          false,
          `Forbidden committed build/cache/result artifact: ${relPath}`
        );
      }

      for (const fullPath of walkFiles(join(REPO_ROOT, relDir), true)) {
        const relPath = relative(REPO_ROOT, fullPath).replace(/\\/g, "/");
        if (/\.(?:png|jpg|jpeg|gif|ico|webp|woff2?|ttf|eot|zip|docx|webm|mp4)$/i.test(relPath)) {
          continue;
        }
        const content = readFileSync(fullPath, "utf8");
        assert.equal(
          RETIRED_HOST_RE.test(content),
          false,
          `Retired law.dos.ai host reference found in ${relPath}`
        );
        assert.equal(
          REAL_API_KEY_RE.test(content),
          false,
          `Potential real dos_sk_ API key found in ${relPath}`
        );
        if (relDir !== SITE_ROOT_REL) {
          assert.equal(
            TENANT_ORG_ID_RE.test(content),
            false,
            `Forbidden literal tenant_org_id found in ${relPath}`
          );
        }
      }
    }

    // Verify site walkthrough sections and bilingual GitBook guides also have zero literal tenant_org_id
    const siteHtml = readFileSync(join(REPO_ROOT, SITE_ROOT_REL, "index.html"), "utf8");
    const wtSectionMatch = siteHtml.match(
      /<section id="interactive-walkthroughs"[\s\S]*?<\/section>/
    );
    assert.ok(wtSectionMatch, "site/index.html missing #interactive-walkthroughs section");
    assert.equal(
      TENANT_ORG_ID_RE.test(wtSectionMatch[0]),
      false,
      "site/index.html #interactive-walkthroughs section must not contain literal tenant_org_id"
    );

    const siteApp = readFileSync(join(REPO_ROOT, SITE_ROOT_REL, "app.js"), "utf8");
    const wtArrayIdx = siteApp.indexOf("const WALKTHROUGH_SCENARIOS");
    assert.ok(wtArrayIdx !== -1, "site/app.js missing WALKTHROUGH_SCENARIOS");
    assert.equal(
      TENANT_ORG_ID_RE.test(siteApp.slice(wtArrayIdx)),
      false,
      "site/app.js WALKTHROUGH_SCENARIOS must not contain literal tenant_org_id"
    );

    for (const guideRel of [
      "docs/ecosystem/interactive-walkthroughs.md",
      "docs/vi/ecosystem/interactive-walkthroughs.md",
    ]) {
      const guidePath = join(REPO_ROOT, guideRel);
      assert.ok(existsSync(guidePath), `Missing bilingual GitBook guide: ${guideRel}`);
      const content = readFileSync(guidePath, "utf8");
      assert.equal(RETIRED_HOST_RE.test(content), false, `${guideRel} contains retired law.dos.ai`);
      assert.equal(REAL_API_KEY_RE.test(content), false, `${guideRel} contains real dos_sk_ key`);
      assert.equal(TENANT_ORG_ID_RE.test(content), false, `${guideRel} contains literal tenant_org_id`);
    }
  });

  it("CI workflow wires walkthroughs-and-sandboxes, sandboxes, and playwright-demos tests into validate-specs", () => {
    const ciPath = join(REPO_ROOT, ".github/workflows/ci.yml");
    assert.ok(existsSync(ciPath), "Missing .github/workflows/ci.yml");
    const ci = readFileSync(ciPath, "utf8");

    const validateSpecsBlock = ci.match(/^\s{2}validate-specs:[\s\S]*?(?=^\s{2}typescript-sdk:)/m);
    assert.ok(validateSpecsBlock, "Could not locate validate-specs job in .github/workflows/ci.yml");

    for (const cmd of [
      "node --test tests/walkthroughs-and-sandboxes.test.mjs",
      "node --test examples/sandbox-templates/tests/sandboxes.test.mjs",
      "node --test examples/playwright-demos/tests/playwright-demos.test.mjs",
    ]) {
      assert.ok(
        validateSpecsBlock[0].includes(cmd),
        `.github/workflows/ci.yml validate-specs job missing: ${cmd}`
      );
    }

    // Confirm all 9 canonical CI YAML job keys remain intact (10 CI checks with python-sdk 3.11/3.12 matrix)
    for (const jobKey of [
      "validate-specs:",
      "typescript-sdk:",
      "python-sdk:",
      "conformance:",
      "go-sdk:",
      "php-sdk:",
      "dotnet-sdk:",
      "java-sdk:",
      "rust-sdk:",
    ]) {
      assert.ok(ci.includes(`  ${jobKey}`), `.github/workflows/ci.yml missing job '${jobKey}'`);
    }
  });
});
