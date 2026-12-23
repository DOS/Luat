import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const WAVE_018_STARTERS = [
  {
    name: "VS Code / Cursor / Windsurf Extension",
    dir: "examples/vscode-extension",
    kind: "ide-desktop",
    sourceExts: [".mjs"],
    ssrfPattern: /\bisAllowedEndpointUrl\b/,
    redirectPattern: /redirect:\s*["']error["']/,
    redactionPattern: /\bredactSecrets\b/,
  },
  {
    name: "Raycast Desktop Quick-Lookup Extension",
    dir: "examples/raycast-extension",
    kind: "ide-desktop",
    sourceExts: [".mjs", ".tsx.example"],
    ssrfPattern: /\bassertAllowedBaseUrl\b/,
    redirectPattern: /redirect:\s*["']error["']/,
    redactionPattern: /\bredactSecrets\b/,
  },
  {
    name: "OpenTelemetry TypeScript / Node.js Starter",
    dir: "examples/observability-otel-ts",
    kind: "otel",
    sourceExts: [".mjs", ".ts.example"],
    ssrfPattern: /\bvalidateSafeEndpoint\b/,
    redirectPattern: /redirect:\s*["']error["']/,
    redactionPattern: /\bredactSensitiveString\b/,
  },
  {
    name: "OpenTelemetry Python Starter",
    dir: "examples/observability-otel-python",
    kind: "otel",
    sourceExts: [".py", ".py.example"],
    ssrfPattern: /\bvalidate_endpoint_url\b/,
    redirectPattern: /\bHTTPRedirectHandler\b/,
    redactionPattern: /\bredact_text\b/,
  },
  {
    name: "OpenTelemetry Go Starter",
    dir: "examples/observability-otel-go",
    kind: "otel",
    sourceExts: [".go"],
    ssrfPattern: /\bValidateOTLPEndpoint\b/,
    redirectPattern: /\bCheckRedirect\b/,
    redactionPattern: /\bRedactString\b/,
  },
];

const OBSERVABILITY_DOCS = [
  { path: "docs/observability.md", switcher: "./vi/observability.md" },
  { path: "docs/vi/observability.md", switcher: "../observability.md" },
];

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const REAL_API_KEY_RE =
  /\bdos_sk_(?!replace_me\b|test_|mock_|loopback_|unconfigured_|secret_token_9999\b|example|placeholder|live_test|demo_)[A-Za-z0-9_-]{12,}/;
const FORBIDDEN_COMMITTED_PATH_RE =
  /(?:^|\/)(?:node_modules|__pycache__|vendor|dist|build|target|bin|obj)\/|(?:^|\/)Cargo\.lock$|\.class$|\.pyc$/i;

function walkFiles(dirPath, skipBuildDirs = false) {
  const results = [];
  if (!existsSync(dirPath)) return results;
  for (const entry of readdirSync(dirPath)) {
    const full = join(dirPath, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (
        skipBuildDirs &&
        /^(?:node_modules|__pycache__|vendor|dist|build|target|bin|obj)$/.test(entry)
      ) {
        continue;
      }
      results.push(...walkFiles(full, skipBuildDirs));
    } else {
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

describe("Wave v0.18.0 IDE/Desktop & OpenTelemetry Starters hygiene & security parity", () => {
  it("all 5 starters and observability docs have non-empty bilingual Markdown documentation", () => {
    for (const starter of WAVE_018_STARTERS) {
      for (const [readmeName, expectedSwitcher] of [
        ["README.md", "./README.vi.md"],
        ["README.vi.md", "./README.md"],
      ]) {
        const readmePath = join(REPO_ROOT, starter.dir, readmeName);
        assert.ok(
          existsSync(readmePath),
          `Missing ${starter.dir}/${readmeName} for ${starter.name}`
        );
        const content = readFileSync(readmePath, "utf8").trim();
        assert.ok(
          content.length >= 200,
          `${starter.dir}/${readmeName} is unexpectedly short (${content.length} chars)`
        );
        assert.ok(
          content.includes(expectedSwitcher),
          `${starter.dir}/${readmeName} missing bilingual language switcher (${expectedSwitcher})`
        );
      }
    }

    for (const doc of OBSERVABILITY_DOCS) {
      const fullPath = join(REPO_ROOT, doc.path);
      assert.ok(existsSync(fullPath), `Missing ${doc.path}`);
      const content = readFileSync(fullPath, "utf8").trim();
      assert.ok(
        content.length >= 1000,
        `${doc.path} is unexpectedly short (${content.length} chars)`
      );
      assert.ok(
        content.includes(doc.switcher),
        `${doc.path} missing bilingual switcher (${doc.switcher})`
      );
      assert.ok(
        content.includes("https://api.dos.ai/v1/law") &&
          content.includes("https://api.dos.ai/mcp/law"),
        `${doc.path} must document canonical REST and MCP endpoints`
      );
      for (const semPrefix of ["dos.law.hs.", "dos.law.procedure.", "dos.law.template."]) {
        assert.ok(
          content.includes(semPrefix),
          `${doc.path} must document ${semPrefix}* semantic attributes`
        );
      }
      assert.ok(
        content.includes("37") && content.includes("22"),
        `${doc.path} must document 37 REST operations and 22 MCP tools`
      );
    }
  });

  it("validates manifest schemas and enforces zero third-party runtime dependencies across all 5 starters", () => {
    const canonicalSdkVersion = JSON.parse(
      readFileSync(join(REPO_ROOT, "sdks/typescript/package.json"), "utf8")
    ).version;

    // 1. VS Code Extension manifest
    const vscodePkg = JSON.parse(
      readFileSync(join(REPO_ROOT, "examples/vscode-extension/package.json"), "utf8")
    );
    assert.equal(vscodePkg.name, "dos-law-vscode");
    assert.equal(vscodePkg.license, "Apache-2.0");
    assert.equal(vscodePkg.type, "module");
    assert.equal(vscodePkg.version, canonicalSdkVersion);
    assert.equal(vscodePkg.dependencies, undefined, "vscode-extension must have zero runtime dependencies");
    assert.equal(vscodePkg.devDependencies, undefined, "vscode-extension must have zero devDependencies");
    assert.ok(
      Array.isArray(vscodePkg.contributes?.commands) &&
        vscodePkg.contributes.commands.length === 6,
      "vscode-extension must declare 6 contributed commands"
    );
    assert.ok(
      vscodePkg.contributes.commands.some((c) => c.command === "dosLaw.lookupHsTariff"),
      "vscode-extension must declare dosLaw.lookupHsTariff"
    );
    assert.ok(
      vscodePkg.contributes.commands.some((c) => c.command === "dosLaw.lookupProcedure"),
      "vscode-extension must declare dosLaw.lookupProcedure"
    );
    const vscodeBaseUrlProp =
      vscodePkg.contributes?.configuration?.properties?.["dosLaw.baseUrl"];
    assert.equal(vscodeBaseUrlProp?.default, "https://api.dos.ai/v1/law");
    assert.equal(vscodeBaseUrlProp?.scope, "application");

    // 2. Raycast Extension manifest
    const raycastPkg = JSON.parse(
      readFileSync(join(REPO_ROOT, "examples/raycast-extension/package.json"), "utf8")
    );
    assert.equal(raycastPkg.name, "dos-law-quick-lookup");
    assert.equal(raycastPkg.license, "Apache-2.0");
    assert.equal(raycastPkg.type, "module");
    assert.equal(raycastPkg.dependencies, undefined, "raycast-extension must have zero runtime dependencies");
    assert.equal(raycastPkg.devDependencies, undefined, "raycast-extension must have zero devDependencies");
    assert.ok(
      Array.isArray(raycastPkg.commands) && raycastPkg.commands.length === 6,
      "raycast-extension must declare 6 commands"
    );
    assert.ok(
      raycastPkg.commands.some((c) => c.name === "lookup-hs-tariff"),
      "raycast-extension must declare lookup-hs-tariff"
    );
    assert.ok(
      raycastPkg.commands.some((c) => c.name === "lookup-procedure"),
      "raycast-extension must declare lookup-procedure"
    );
    const apiKeyPref = (raycastPkg.preferences ?? []).find((p) => p.name === "dosApiKey");
    assert.equal(apiKeyPref?.type, "password");
    assert.equal(apiKeyPref?.required, true);
    const baseUrlPref = (raycastPkg.preferences ?? []).find((p) => p.name === "baseUrl");
    assert.equal(baseUrlPref?.default, "https://api.dos.ai/v1/law");

    // 3. OTel TypeScript manifest
    const otelTsPkg = JSON.parse(
      readFileSync(join(REPO_ROOT, "examples/observability-otel-ts/package.json"), "utf8")
    );
    assert.equal(otelTsPkg.name, "observability-otel-ts");
    assert.equal(otelTsPkg.license, "Apache-2.0");
    assert.equal(otelTsPkg.type, "module");
    assert.equal(otelTsPkg.private, true);
    assert.equal(otelTsPkg.version, canonicalSdkVersion);
    assert.equal(otelTsPkg.dependencies, undefined, "observability-otel-ts must have zero runtime dependencies");
    assert.equal(otelTsPkg.devDependencies, undefined, "observability-otel-ts must have zero devDependencies");

    // 4. OTel Python starter: pure Python 3.11+ stdlib (no third-party lock/requirements manifests)
    for (const forbiddenPyManifest of [
      "requirements.txt",
      "pyproject.toml",
      "Pipfile",
      "poetry.lock",
    ]) {
      assert.ok(
        !existsSync(join(REPO_ROOT, "examples/observability-otel-python", forbiddenPyManifest)),
        `examples/observability-otel-python must remain zero-dependency stdlib without ${forbiddenPyManifest}`
      );
    }

    // 5. OTel Go manifest
    const goMod = readFileSync(
      join(REPO_ROOT, "examples/observability-otel-go/go.mod"),
      "utf8"
    );
    assert.match(
      goMod,
      /^module\s+github\.com\/DOS\/Luat\/examples\/observability-otel-go\b/m
    );
    assert.match(
      goMod,
      /^replace\s+github\.com\/DOS\/Luat\/sdks\/go\s*=>\s*\.\.\/\.\.\/sdks\/go\b/m,
      "examples/observability-otel-go/go.mod must replace sdks/go with ../../sdks/go"
    );
    const goRequireLines = goMod
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("//"))
      .filter((l) => /^require\b/.test(l) || /^[a-z0-9.-]+\/[^\s]+\s+v\d/i.test(l));
    assert.equal(
      goRequireLines.length,
      1,
      `examples/observability-otel-go/go.mod must only require local sdks/go, found: ${JSON.stringify(goRequireLines)}`
    );
    assert.match(
      goRequireLines[0],
      /^require\s+github\.com\/DOS\/Luat\/sdks\/go\s+v0\.0\.0$/
    );
  });

  it("enforces zero retired law.dos.ai refs, zero tenant_org_id, zero real dos_sk_ keys, and zero committed build/vendor artifacts", () => {
    for (const starter of WAVE_018_STARTERS) {
      const committed = getCommittedFiles(starter.dir);
      assert.ok(
        committed.length > 0,
        `Expected tracked/source files under ${starter.dir}`
      );
      for (const relPath of committed) {
        assert.ok(
          !FORBIDDEN_COMMITTED_PATH_RE.test(relPath),
          `Forbidden build/vendor artifact committed in ${starter.dir}: ${relPath}`
        );
      }

      const files = walkFiles(join(REPO_ROOT, starter.dir), true);
      for (const fullPath of files) {
        const relPath = relative(REPO_ROOT, fullPath).replace(/\\/g, "/");
        const content = readFileSync(fullPath, "utf8");
        assert.ok(
          !RETIRED_HOST_RE.test(content),
          `${relPath} contains retired law.dos.ai reference`
        );
        assert.ok(
          !TENANT_ORG_ID_RE.test(content),
          `${relPath} must never expose server-bound tenant_org_id`
        );
        const keyMatch = content.match(REAL_API_KEY_RE);
        assert.equal(
          keyMatch,
          null,
          `${relPath} appears to contain a hardcoded real API key: ${keyMatch?.[0]}`
        );
      }
    }

    for (const doc of OBSERVABILITY_DOCS) {
      const content = readFileSync(join(REPO_ROOT, doc.path), "utf8");
      assert.ok(
        !RETIRED_HOST_RE.test(content),
        `${doc.path} contains retired law.dos.ai reference`
      );
      assert.ok(
        !TENANT_ORG_ID_RE.test(content),
        `${doc.path} must never expose server-bound tenant_org_id`
      );
      const keyMatch = content.match(REAL_API_KEY_RE);
      assert.equal(
        keyMatch,
        null,
        `${doc.path} appears to contain a hardcoded real API key: ${keyMatch?.[0]}`
      );
    }
  });

  it("all 5 starters implement SSRF guards, redirect blocking, secret redaction, and domain security invariants", () => {
    for (const starter of WAVE_018_STARTERS) {
      const sourceFiles = walkFiles(join(REPO_ROOT, starter.dir), true).filter((f) => {
        const rel = relative(join(REPO_ROOT, starter.dir), f).replace(/\\/g, "/");
        if (/(?:^|\/)(?:test|tests)\/|_test\.go$|^test_.*\.py$/i.test(rel)) return false;
        return starter.sourceExts.some((ext) => f.endsWith(ext));
      });
      assert.ok(
        sourceFiles.length > 0,
        `Expected source files matching ${starter.sourceExts.join(", ")} in ${starter.dir}`
      );
      const combined = sourceFiles.map((f) => readFileSync(f, "utf8")).join("\n");

      assert.match(
        combined,
        starter.ssrfPattern,
        `${starter.dir} missing SSRF endpoint guard marker`
      );
      assert.match(
        combined,
        starter.redirectPattern,
        `${starter.dir} missing HTTP redirect blocking guard`
      );
      assert.match(
        combined,
        starter.redactionPattern,
        `${starter.dir} missing secret redaction marker`
      );

      if (starter.kind === "ide-desktop") {
        assert.ok(
          combined.includes("https://anle.toaan.gov.vn/"),
          `${starter.dir} must strictly verify official TANDTC precedent portal URL (https://anle.toaan.gov.vn/)`
        );
        assert.ok(
          combined.includes("insufficient_evidence"),
          `${starter.dir} must handle insufficient_evidence fail-closed`
        );
      } else if (starter.kind === "otel") {
        assert.ok(
          /\btraceparent\b/i.test(combined),
          `${starter.dir} must implement W3C traceparent propagation`
        );
        assert.ok(
          combined.includes("/v1/traces") && combined.includes("/v1/metrics"),
          `${starter.dir} must export OTLP/HTTP JSON to /v1/traces and /v1/metrics`
        );
        assert.ok(
          combined.includes("dos.law."),
          `${starter.dir} must emit canonical dos.law.* semantic attributes`
        );
        for (const semPrefix of ["dos.law.hs.", "dos.law.procedure.", "dos.law.template."]) {
          assert.ok(
            combined.includes(semPrefix),
            `${starter.dir} must emit ${semPrefix}* semantic attributes`
          );
        }
      }
    }
  });

  it("CI workflow and validate-specs.mjs wire all 5 Wave v0.18.0 starters and observability docs", () => {
    const ciYaml = readFileSync(join(REPO_ROOT, ".github/workflows/ci.yml"), "utf8");
    assert.ok(
      ciYaml.includes("tests/ide-desktop-and-observability.test.mjs"),
      ".github/workflows/ci.yml must wire tests/ide-desktop-and-observability.test.mjs"
    );
    for (const starter of WAVE_018_STARTERS) {
      assert.ok(
        ciYaml.includes(starter.dir),
        `.github/workflows/ci.yml must wire ${starter.dir}`
      );
    }

    const validateSpecs = readFileSync(
      join(REPO_ROOT, "scripts/validate-specs.mjs"),
      "utf8"
    );
    for (const doc of OBSERVABILITY_DOCS) {
      assert.ok(
        validateSpecs.includes(doc.path),
        `scripts/validate-specs.mjs must validate ${doc.path}`
      );
    }
    for (const starter of WAVE_018_STARTERS) {
      assert.ok(
        validateSpecs.includes(starter.dir),
        `scripts/validate-specs.mjs must validate ${starter.dir}`
      );
    }
  });
});
