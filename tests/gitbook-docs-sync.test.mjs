import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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

function validateGitbookSpace({
  configPath,
  label,
  forbidPrefixes = [],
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
  assert.ok(
    spaceRoot === REPO_ROOT || isWithinDir(REPO_ROOT, spaceRoot),
    `${label}: resolved root escapes repository`
  );
  assert.ok(existsSync(spaceRoot), `${label}: root directory does not exist: ${parsed.root}`);

  const readmePath = resolve(spaceRoot, parsed.structure.readme);
  const summaryPath = resolve(spaceRoot, parsed.structure.summary);
  assert.ok(isWithinDir(spaceRoot, readmePath), `${label}: readme escapes space root`);
  assert.ok(isWithinDir(spaceRoot, summaryPath), `${label}: summary escapes space root`);
  assert.ok(existsSync(readmePath), `${label}: readme missing at ${parsed.structure.readme}`);
  assert.ok(existsSync(summaryPath), `${label}: summary missing at ${parsed.structure.summary}`);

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

  return { parsed, links: [...seen] };
}

test("English GitBook space (docs/.gitbook.yaml & docs/SUMMARY.md) is valid and complete", () => {
  const { parsed, links } = validateGitbookSpace({
    configPath: join(REPO_ROOT, "docs", ".gitbook.yaml"),
    label: "EN GitBook (docs/)",
    forbidPrefixes: ["vi/"],
    strictHygieneFiles: ["README.md"],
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
    "ecosystem/erp-bots-ide.md",
    "mcp-tools.md",
    "mcp-registry.md",
    "integrations/README.md",
    "pre-commit.md",
    "observability.md",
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

test("English homepage (docs/README.md) publishes accurate v0.20.0 ecosystem counts and zero ../ links", () => {
  const readme = readFileSync(join(REPO_ROOT, "docs", "README.md"), "utf8");
  for (const token of [
    "31 REST",
    "28 paths",
    "18 structured MCP tools",
    "7 zero-dep SDKs",
    "10 Agent Skills",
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

test("Vietnamese GitBook space (docs/vi/.gitbook.yaml & docs/vi/SUMMARY.md, when present) is valid", () => {
  const viConfig = join(REPO_ROOT, "docs", "vi", ".gitbook.yaml");
  const viSummary = join(REPO_ROOT, "docs", "vi", "SUMMARY.md");
  if (!existsSync(viConfig) && !existsSync(viSummary)) {
    return;
  }
  assert.ok(existsSync(viConfig), "docs/vi/SUMMARY.md exists without docs/vi/.gitbook.yaml");
  validateGitbookSpace({
    configPath: viConfig,
    label: "VI GitBook (docs/vi/)",
    forbidPrefixes: [],
    strictHygieneFiles: [],
    strictHygieneDirs: ["luat-app", "ecosystem", "specs"],
  });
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
