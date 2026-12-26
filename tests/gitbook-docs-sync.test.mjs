import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  diffGitbookEnglishMirror,
  syncGitbookEnglishMirror,
} from "../scripts/sync-gitbook-docs.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const REAL_API_KEY_RE = /dos_sk_[A-Za-z0-9]{20,}/;
const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const RETIRED_HOST_URL_RE = /https?:\/\/law\.dos\.ai\b/i;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const H1_HEADING_RE = /^#\s+\S/m;

/**
 * Minimal deterministic parser for GitBook `.gitbook.yaml` files:
 * supports top-level `root:` and nested `structure:` (`readme:`, `summary:`).
 */
function parseGitbookYaml(raw) {
  const result = { root: null, structure: {} };
  let inStructure = false;
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.replace(/(?:^|\s+)#.*$/, "");
    if (!line.trim()) continue;
    if (/^\s*root\s*:/.test(line) && !/^\s+/.test(line)) {
      inStructure = false;
      const val = line.replace(/^root\s*:\s*/, "").trim().replace(/^["']|["']$/g, "");
      result.root = val;
      continue;
    }
    if (/^structure\s*:\s*$/.test(line)) {
      inStructure = true;
      continue;
    }
    if (!/^\s+/.test(line)) {
      inStructure = false;
      continue;
    }
    if (inStructure) {
      const m = line.match(/^\s+(readme|summary)\s*:\s*(.+?)\s*$/);
      if (m) {
        result.structure[m[1]] = m[2].replace(/^["']|["']$/g, "");
      }
    }
  }
  return result;
}

/**
 * Extract all Markdown links `[label](target)` from a SUMMARY.md or page,
 * ignoring fenced code blocks.
 */
function extractMarkdownLinks(markdown) {
  const links = [];
  let inFence = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    // Strip standalone inline-code spans without erasing code-formatted link labels like [`foo`](bar.md).
    const sanitized = line.replace(/(?<!!)\[(`[^`]*`)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, "[code]($2)")
      .replace(/`[^`]*`/g, "");
    const re = /(?<!!)\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    let match;
    while ((match = re.exec(sanitized)) !== null) {
      links.push({ label: match[1], rawTarget: match[2] });
    }
  }
  return links;
}

function isWithinDir(parentDir, targetPath) {
  const rel = relative(parentDir, targetPath);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function collectMarkdownFiles(dir) {
  if (!existsSync(dir)) return [];
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      files.push(...collectMarkdownFiles(full));
    } else if (entry.endsWith(".md")) {
      files.push(full);
    }
  }
  return files;
}

/**
 * Minimal deterministic parser for GitBook Site Git Sync `docs/gitbook-docs.yaml`.
 */
function parseGitbookDocsYaml(raw) {
  const result = { schema: null, site: { title: null, structure: [] } };
  let inSite = false;
  let inStructure = false;
  let currentSpace = null;
  let inContent = false;

  const parseScalar = (v) => {
    const cleaned = v.trim().replace(/^["']|["']$/g, "");
    if (cleaned === "true") return true;
    if (cleaned === "false") return false;
    return cleaned;
  };

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.replace(/(?:^|\s+)#.*$/, "");
    if (!line.trim()) continue;

    if (/^\$schema\s*:/.test(line)) {
      result.schema = parseScalar(line.replace(/^\$schema\s*:\s*/, ""));
      inSite = false;
      inStructure = false;
      currentSpace = null;
      inContent = false;
      continue;
    }

    if (/^site\s*:\s*$/.test(line)) {
      inSite = true;
      inStructure = false;
      currentSpace = null;
      inContent = false;
      continue;
    }

    if (!/^\s+/.test(line)) {
      inSite = false;
      inStructure = false;
      currentSpace = null;
      inContent = false;
      continue;
    }

    if (!inSite) continue;

    const titleMatch = line.match(/^  title\s*:\s*(.+?)\s*$/);
    if (titleMatch) {
      result.site.title = parseScalar(titleMatch[1]);
      continue;
    }

    if (/^  structure\s*:\s*$/.test(line)) {
      inStructure = true;
      currentSpace = null;
      inContent = false;
      continue;
    }

    if (!inStructure) continue;

    const itemStart = line.match(/^    -\s+(\w+)\s*:\s*(.+?)\s*$/);
    if (itemStart) {
      currentSpace = { [itemStart[1]]: parseScalar(itemStart[2]), content: {} };
      result.site.structure.push(currentSpace);
      inContent = false;
      continue;
    }

    if (!currentSpace) continue;

    if (/^      content\s*:\s*$/.test(line)) {
      inContent = true;
      continue;
    }

    if (inContent) {
      const contentProp = line.match(/^        (\w+)\s*:\s*(.+?)\s*$/);
      if (contentProp) {
        currentSpace.content[contentProp[1]] = parseScalar(contentProp[2]);
        continue;
      }
    }

    const spaceProp = line.match(/^      (\w+)\s*:\s*(.+?)\s*$/);
    if (spaceProp) {
      inContent = false;
      currentSpace[spaceProp[1]] = parseScalar(spaceProp[2]);
    }
  }

  return result;
}

function validateGitbookDirectory({
  spaceRoot,
  readme = "README.md",
  summary = "SUMMARY.md",
  label,
  forbidPrefixes = [],
  forbidProductOwnerConfigFile = false,
  strictHygieneFiles = [],
  strictHygieneDirs = [],
}) {
  assert.ok(
    spaceRoot === REPO_ROOT || isWithinDir(REPO_ROOT, spaceRoot),
    `${label}: resolved root escapes repository`
  );
  assert.ok(existsSync(spaceRoot), `${label}: root directory does not exist: ${spaceRoot}`);

  const readmePath = resolve(spaceRoot, readme);
  const summaryPath = resolve(spaceRoot, summary);
  assert.ok(isWithinDir(spaceRoot, readmePath), `${label}: readme escapes space root`);
  assert.ok(isWithinDir(spaceRoot, summaryPath), `${label}: summary escapes space root`);
  assert.ok(existsSync(readmePath), `${label}: readme missing at ${readme}`);
  assert.ok(existsSync(summaryPath), `${label}: summary missing at ${summary}`);

  if (forbidProductOwnerConfigFile) {
    assert.equal(
      existsSync(join(spaceRoot, "product-owner-config.md")),
      false,
      `${label}: product-owner-config.md must never exist in published space root`
    );
  }

  const summaryRaw = readFileSync(summaryPath, "utf8");
  assert.doesNotMatch(summaryRaw, REAL_API_KEY_RE, `${label}: real dos_sk_ key in SUMMARY.md`);
  assert.doesNotMatch(summaryRaw, RETIRED_HOST_RE, `${label}: retired law.dos.ai in SUMMARY.md`);
  assert.doesNotMatch(summaryRaw, TENANT_ORG_ID_RE, `${label}: tenant_org_id in SUMMARY.md`);
  assert.ok(
    !summaryRaw.includes("product-owner-config.md"),
    `${label}: SUMMARY.md must strictly exclude product-owner-config.md`
  );

  const links = extractMarkdownLinks(summaryRaw);
  assert.ok(links.length > 0, `${label}: SUMMARY.md must contain navigation links`);

  const seen = new Set();
  for (const { label: linkLabel, rawTarget } of links) {
    assert.ok(
      !/^https?:\/\//i.test(rawTarget) && !rawTarget.startsWith("mailto:"),
      `${label}: SUMMARY.md link '${linkLabel}' should point to a local .md page, got '${rawTarget}'`
    );
    const targetNoHash = rawTarget.split("#")[0];
    assert.ok(
      !targetNoHash.includes(".."),
      `${label}: SUMMARY.md link '${rawTarget}' contains forbidden '..' escape`
    );
    assert.ok(
      !targetNoHash.startsWith("/"),
      `${label}: SUMMARY.md link '${rawTarget}' must be relative to GitBook root`
    );
    assert.ok(
      targetNoHash.endsWith(".md"),
      `${label}: SUMMARY.md link '${rawTarget}' must point to a .md file`
    );

    const normalized = posix.normalize(targetNoHash);
    assert.ok(
      !normalized.includes("product-owner-config.md"),
      `${label}: product-owner-config.md must never appear in SUMMARY.md`
    );
    for (const prefix of forbidPrefixes) {
      assert.ok(
        !normalized.startsWith(prefix),
        `${label}: SUMMARY.md must exclude '${prefix}*' (found '${normalized}')`
      );
    }
    assert.ok(
      !seen.has(normalized),
      `${label}: duplicate SUMMARY.md link '${normalized}'`
    );
    seen.add(normalized);

    const resolvedPage = resolve(spaceRoot, normalized);
    assert.ok(
      isWithinDir(spaceRoot, resolvedPage),
      `${label}: SUMMARY.md link '${rawTarget}' escapes space root`
    );
    assert.ok(
      existsSync(resolvedPage),
      `${label}: broken SUMMARY.md link '${rawTarget}' (missing ${relative(REPO_ROOT, resolvedPage)})`
    );

    const pageRaw = readFileSync(resolvedPage, "utf8");
    assert.match(
      pageRaw,
      H1_HEADING_RE,
      `${label}: linked page '${normalized}' must contain an H1 heading (# )`
    );
    assert.doesNotMatch(
      pageRaw,
      REAL_API_KEY_RE,
      `${label}: linked page '${normalized}' contains a real-looking dos_sk_ API key`
    );
    assert.doesNotMatch(
      pageRaw,
      RETIRED_HOST_URL_RE,
      `${label}: linked page '${normalized}' contains an active retired law.dos.ai URL`
    );
  }

  // Verify strict hygiene and internal link safety on GitBook hub/guide/spec pages
  const strictTargets = new Set();
  for (const relFile of strictHygieneFiles) {
    const full = resolve(spaceRoot, relFile);
    if (existsSync(full)) strictTargets.add(full);
  }
  for (const relDir of strictHygieneDirs) {
    for (const full of collectMarkdownFiles(resolve(spaceRoot, relDir))) {
      strictTargets.add(full);
    }
  }

  for (const fullPath of strictTargets) {
    const relFromRepo = relative(REPO_ROOT, fullPath);
    const content = readFileSync(fullPath, "utf8");
    assert.match(content, H1_HEADING_RE, `${label}: ${relFromRepo} missing H1 heading`);
    assert.doesNotMatch(content, REAL_API_KEY_RE, `${label}: ${relFromRepo} has real dos_sk_ key`);
    assert.doesNotMatch(content, RETIRED_HOST_RE, `${label}: ${relFromRepo} mentions retired law.dos.ai`);
    assert.doesNotMatch(content, TENANT_ORG_ID_RE, `${label}: ${relFromRepo} mentions tenant_org_id`);

    for (const { rawTarget } of extractMarkdownLinks(content)) {
      if (/^(https?:|mailto:|#)/i.test(rawTarget)) continue;
      const targetNoHash = rawTarget.split("#")[0];
      if (!targetNoHash) continue;
      const resolvedLink = resolve(dirname(fullPath), targetNoHash);
      assert.ok(
        isWithinDir(spaceRoot, resolvedLink),
        `${label}: ${relFromRepo} link '${rawTarget}' escapes GitBook root`
      );
      assert.ok(
        existsSync(resolvedLink),
        `${label}: ${relFromRepo} has broken internal link '${rawTarget}'`
      );
    }
  }

  return { links: [...seen] };
}

function validateGitbookSpace({
  configPath,
  label,
  forbidPrefixes = [],
  forbidProductOwnerConfigFile = false,
  strictHygieneFiles = [],
  strictHygieneDirs = [],
}) {
  assert.ok(existsSync(configPath), `${label}: missing ${relative(REPO_ROOT, configPath)}`);
  const configDir = dirname(configPath);
  const configRaw = readFileSync(configPath, "utf8");

  assert.doesNotMatch(configRaw, REAL_API_KEY_RE, `${label}: real dos_sk_ key in .gitbook.yaml`);
  assert.doesNotMatch(configRaw, RETIRED_HOST_RE, `${label}: retired law.dos.ai in .gitbook.yaml`);
  assert.doesNotMatch(configRaw, TENANT_ORG_ID_RE, `${label}: tenant_org_id in .gitbook.yaml`);

  const parsed = parseGitbookYaml(configRaw);
  assert.ok(parsed.root && parsed.root.length > 0, `${label}: .gitbook.yaml must declare root`);
  assert.ok(
    parsed.structure.readme && parsed.structure.readme.endsWith(".md"),
    `${label}: .gitbook.yaml must declare structure.readme (.md)`
  );
  assert.ok(
    parsed.structure.summary && parsed.structure.summary.endsWith(".md"),
    `${label}: .gitbook.yaml must declare structure.summary (.md)`
  );

  const spaceRoot = resolve(configDir, parsed.root);
  const { links } = validateGitbookDirectory({
    spaceRoot,
    readme: parsed.structure.readme,
    summary: parsed.structure.summary,
    label,
    forbidPrefixes,
    forbidProductOwnerConfigFile,
    strictHygieneFiles,
    strictHygieneDirs,
  });

  return { parsed, links };
}

test("English GitBook space (docs/.gitbook.yaml & docs/SUMMARY.md) is valid and complete", () => {
  const { parsed, links } = validateGitbookSpace({
    configPath: join(REPO_ROOT, "docs", ".gitbook.yaml"),
    label: "EN GitBook (docs/)",
    forbidPrefixes: ["vi/"],
    strictHygieneFiles: ["README.md", "contract-testing.md"],
    strictHygieneDirs: ["luat-app", "ecosystem", "specs"],
  });

  assert.equal(parsed.root, "./");
  assert.equal(parsed.structure.readme, "README.md");
  assert.equal(parsed.structure.summary, "SUMMARY.md");

  // Ensure all required EN hub, guide, spec, and existing reference pages are indexed
  const requiredPages = [
    "README.md",
    "luat-app/search-and-effectiveness.md",
    "luat-app/supreme-court-precedents.md",
    "luat-app/legal-templates-and-forms.md",
    "luat-app/business-and-invoice-risk.md",
    "luat-app/one-click-ai-connectors.md",
    "quickstart.md",
    "authentication.md",
    "ecosystem/rest-api-v1.md",
    "ecosystem/sdks.md",
    "ecosystem/ai-connectors-and-skills.md",
    "ecosystem/automation-workflows.md",
    "ecosystem/web-starters.md",
    "ecosystem/mobile-and-edge.md",
    "ecosystem/interactive-walkthroughs.md",
    "ecosystem/erp-bots-ide.md",
    "mcp-tools.md",
    "mcp-registry.md",
    "integrations/README.md",
    "pre-commit.md",
    "observability.md",
    "contract-testing.md",
    "specs/canonical-uri.md",
    "specs/evidence-pack.md",
    "PUBLISHING.md",
  ];
  for (const page of requiredPages) {
    assert.ok(links.includes(page), `EN SUMMARY.md missing required page: ${page}`);
  }

  // Ensure every integration guide under docs/integrations/*.md is included
  const integrationFiles = readdirSync(join(REPO_ROOT, "docs", "integrations"))
    .filter((f) => f.endsWith(".md"))
    .map((f) => `integrations/${f}`);
  for (const page of integrationFiles) {
    assert.ok(links.includes(page), `EN SUMMARY.md missing integration page: ${page}`);
  }
});

test("English homepage (docs/README.md) publishes accurate v0.54.0 ecosystem counts and zero ../ links", () => {
  const readme = readFileSync(join(REPO_ROOT, "docs", "README.md"), "utf8");
  for (const token of [
    "37 REST",
    "34 paths",
    "25 structured MCP tools",
    "8 zero-dep SDKs",
    "20 Agent Skills",
    "4 No-Code platforms",
    "3 reusable GitHub Actions",
    "3 Vietnam ERPs",
    "5 Chat Bots",
    "VS Code & Raycast",
    "OpenTelemetry",
  ]) {
    assert.ok(readme.includes(token), `docs/README.md missing expected ecosystem count/topic: ${token}`);
  }
  for (const { rawTarget } of extractMarkdownLinks(readme)) {
    if (/^https?:/i.test(rawTarget)) continue;
    assert.ok(!rawTarget.includes(".."), `docs/README.md must not contain ../ link: ${rawTarget}`);
  }
});

test("Root .gitbook.yaml (when present) is valid and resolves cleanly", () => {
  const rootConfig = join(REPO_ROOT, ".gitbook.yaml");
  if (!existsSync(rootConfig)) {
    return;
  }
  validateGitbookSpace({
    configPath: rootConfig,
    label: "Root GitBook (.gitbook.yaml)",
    forbidPrefixes: [],
    strictHygieneFiles: [],
    strictHygieneDirs: [],
  });
});

test("Vietnamese GitBook space (docs/vi/.gitbook.yaml & docs/vi/SUMMARY.md) is valid", () => {
  const viConfig = join(REPO_ROOT, "docs", "vi", ".gitbook.yaml");
  assert.ok(existsSync(viConfig), "docs/vi/.gitbook.yaml must exist");
  validateGitbookSpace({
    configPath: viConfig,
    label: "VI GitBook (docs/vi/)",
    forbidPrefixes: ["en/", "docs/"],
    forbidProductOwnerConfigFile: true,
    strictHygieneFiles: ["README.md", "contract-testing.md"],
    strictHygieneDirs: ["luat-app", "ecosystem", "specs"],
  });
});

test("GitBook Site Git Sync config (docs/gitbook-docs.yaml) is consolidated and publishes Luật VI live", () => {
  const configPath = join(REPO_ROOT, "docs", "gitbook-docs.yaml");
  assert.ok(existsSync(configPath), "docs/gitbook-docs.yaml must exist");
  const raw = readFileSync(configPath, "utf8");

  assert.doesNotMatch(raw, /^\s*draft\s*:\s*true\b/mi, "docs/gitbook-docs.yaml must not contain draft: true");
  assert.doesNotMatch(raw, REAL_API_KEY_RE, "docs/gitbook-docs.yaml must not contain real API keys");
  assert.doesNotMatch(raw, RETIRED_HOST_RE, "docs/gitbook-docs.yaml must not mention retired law.dos.ai");
  assert.doesNotMatch(raw, TENANT_ORG_ID_RE, "docs/gitbook-docs.yaml must not mention tenant_org_id");

  const parsed = parseGitbookDocsYaml(raw);
  assert.equal(parsed.schema, "https://api.gitbook.com/gitbook-docs.yaml");
  assert.equal(parsed.site.title, "Luat");
  assert.equal(parsed.site.structure.length, 2);

  const space1 = parsed.site.structure.find((s) => s.key === "space-1");
  const space2 = parsed.site.structure.find((s) => s.key === "space-2");
  assert.ok(space1, "docs/gitbook-docs.yaml missing space-1");
  assert.ok(space2, "docs/gitbook-docs.yaml missing space-2");

  assert.equal(space1.type, "space");
  assert.equal(space1.title, "Luat EN");
  assert.equal(space1.path, "luat-en");
  assert.equal(space1.content.directory, "./en");
  assert.equal(space1.content.language, "en");
  assert.notEqual(space1.draft, true);

  assert.equal(space2.type, "space");
  assert.equal(space2.title, "Luật VI");
  assert.equal(space2.path, "luat-vi");
  assert.equal(space2.default, true);
  assert.equal(space2.content.directory, "./vi");
  assert.equal(space2.content.language, "vi");
  assert.notEqual(space2.draft, true);

  const docsDir = join(REPO_ROOT, "docs");
  for (const space of [space1, space2]) {
    const resolvedDir = resolve(docsDir, space.content.directory);
    assert.ok(isWithinDir(docsDir, resolvedDir), `${space.key} directory escapes docs/`);
    assert.ok(existsSync(resolvedDir), `${space.key} directory missing: ${space.content.directory}`);
  }
});

test("Legacy duplicate docs/docs/ directory does not exist", () => {
  assert.equal(
    existsSync(join(REPO_ROOT, "docs", "docs")),
    false,
    "Duplicate docs/docs/ tree must be deleted"
  );
});

test("Generated English GitBook mirror (docs/en/) is valid, clean, and strictly excludes non-EN files", () => {
  const enDir = join(REPO_ROOT, "docs", "en");
  const { links } = validateGitbookDirectory({
    spaceRoot: enDir,
    label: "EN GitBook mirror (docs/en/)",
    forbidPrefixes: ["vi/", "en/", "docs/"],
    forbidProductOwnerConfigFile: true,
    strictHygieneFiles: ["README.md", "contract-testing.md"],
    strictHygieneDirs: ["luat-app", "ecosystem", "specs"],
  });
  assert.ok(links.includes("README.md"));
  assert.ok(links.includes("luat-app/legal-templates-and-forms.md"));

  for (const excluded of [
    "product-owner-config.md",
    "openapi-v1.yaml",
    "gitbook-docs.yaml",
    ".gitbook.yaml",
    "vi",
    "en",
    "docs",
  ]) {
    assert.equal(
      existsSync(join(enDir, excluded)),
      false,
      `docs/en/ must strictly exclude '${excluded}'`
    );
  }
});

test("scripts/sync-gitbook-docs.mjs --check passes and helper detects drift & prunes orphans", () => {
  const scriptPath = join(REPO_ROOT, "scripts", "sync-gitbook-docs.mjs");
  const out = execFileSync(process.execPath, [scriptPath, "--check"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  assert.match(out, /OK: docs\/en\/ matches canonical docs\//);

  // Verify sync & drift detection in an isolated temp directory
  const sandbox = mkdtempSync(join(tmpdir(), "luat-gitbook-sync-"));
  try {
    const fakeDocs = join(sandbox, "docs");
    const fakeEn = join(fakeDocs, "en");
    mkdirSync(join(fakeDocs, "luat-app"), { recursive: true });
    mkdirSync(join(fakeDocs, "vi"), { recursive: true });
    writeFileSync(join(fakeDocs, "README.md"), "# Home\n");
    writeFileSync(join(fakeDocs, "luat-app", "guide.md"), "# Guide\n");
    writeFileSync(join(fakeDocs, "product-owner-config.md"), "# Private\n");
    writeFileSync(join(fakeDocs, "openapi-v1.yaml"), "openapi: 3.1.0\n");
    writeFileSync(join(fakeDocs, "gitbook-docs.yaml"), "site:\n");
    writeFileSync(join(fakeDocs, ".gitbook.yaml"), "root: ./\n");
    writeFileSync(join(fakeDocs, "vi", "README.md"), "# VI\n");

    const stats = syncGitbookEnglishMirror(fakeDocs, fakeEn);
    assert.deepEqual(stats, { total: 2, created: 2, updated: 0, pruned: 0 });
    assert.equal(existsSync(join(fakeEn, "product-owner-config.md")), false);
    assert.equal(existsSync(join(fakeEn, "openapi-v1.yaml")), false);
    assert.equal(existsSync(join(fakeEn, "vi")), false);

    // Introduce drift + orphan
    writeFileSync(join(fakeEn, "README.md"), "# Drifted\n");
    mkdirSync(join(fakeEn, "stale-dir"), { recursive: true });
    writeFileSync(join(fakeEn, "stale-dir", "orphan.md"), "# Orphan\n");

    const diff = diffGitbookEnglishMirror(fakeDocs, fakeEn);
    assert.deepEqual(diff.missing, []);
    assert.deepEqual(diff.drifted, ["README.md"]);
    assert.deepEqual(diff.extra, ["stale-dir/orphan.md"]);

    const resync = syncGitbookEnglishMirror(fakeDocs, fakeEn);
    assert.deepEqual(resync, { total: 2, created: 0, updated: 1, pruned: 1 });
    assert.equal(existsSync(join(fakeEn, "stale-dir")), false);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test("Validator helpers catch malformed YAML, ../ escapes, and forbidden hygiene tokens", () => {
  const parsed = parseGitbookYaml("root: ./docs/\n\nstructure:\n  readme: README.md\n  summary: SUMMARY.md\n");
  assert.equal(parsed.root, "./docs/");
  assert.equal(parsed.structure.readme, "README.md");
  assert.equal(parsed.structure.summary, "SUMMARY.md");

  const extracted = extractMarkdownLinks(
    "```md\n[Ignored](../ignored.md)\n```\n* [Valid](quickstart.md)\n* [`code-label`](ecosystem/sdks.md)\n* [Bad](../escape.md)\n* Regex `^[a-z0-9](?:[a-z0-9-])$`\n"
  );
  assert.deepEqual(extracted, [
    { label: "Valid", rawTarget: "quickstart.md" },
    { label: "code", rawTarget: "ecosystem/sdks.md" },
    { label: "Bad", rawTarget: "../escape.md" },
  ]);

  assert.match("dos_sk_1234567890abcdefghij", REAL_API_KEY_RE);
  assert.doesNotMatch("dos_sk_...", REAL_API_KEY_RE);
  assert.match("https://law.dos.ai/v1", RETIRED_HOST_URL_RE);
  assert.match("tenant_org_id", TENANT_ORG_ID_RE);
});
