import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const ENTERPRISE_STARTERS = [
  {
    name: "Java Spring Boot / Kotlin",
    dir: "examples/java-spring-boot",
    sourceExts: [".java", ".kt.example", ".java.example"],
    hmacPattern: /\bWebhookVerifier\b/,
    replayPattern: /\bWebhookReplayCache\b/,
    vbhnPattern: /\bisConsolidatedLegalDocRef\b/,
    hsCodePattern: /\bnormalizeHsCodeInput\b/,
    ftaRegimePattern: /\bisHsFtaRegime\b/,
    procedureCodePattern: /\bisValidProcedureCodeOrSlug\b/,
    dvcqgUrlPattern: /\bisValidDvcqgSourceUrl\b/,
  },
  {
    name: ".NET ASP.NET Core",
    dir: "examples/dotnet-aspnet-core",
    sourceExts: [".cs"],
    hmacPattern: /\bWebhookVerifier\b/,
    replayPattern: /\bWebhookReplayCache\b/,
    vbhnPattern: /\bIsConsolidatedLegalDocRef\b/,
    hsCodePattern: /\bNormalizeHsCodeInput\b/,
    ftaRegimePattern: /\bIsHsFtaRegime\b/,
    procedureCodePattern: /\bIsValidProcedureCodeOrSlug\b/,
    dvcqgUrlPattern: /\bIsValidDvcqgSourceUrl\b/,
  },
  {
    name: "PHP Laravel / Symfony",
    dir: "examples/php-laravel",
    sourceExts: [".php", ".php.example"],
    hmacPattern: /\bWebhooks::verifyWebhookSignature\b/,
    replayPattern: /\bDeliveryIdStore\b/,
    vbhnPattern: /\bisConsolidatedLegalDocRef\b/,
    hsCodePattern: /\bnormalizeHsCodeInput\b/,
    ftaRegimePattern: /\bisHsFtaRegime\b/,
    procedureCodePattern: /\bisValidProcedureCodeOrSlug\b/,
    dvcqgUrlPattern: /\bisValidDvcqgSourceUrl\b/,
  },
  {
    name: "Go Gin / Fiber",
    dir: "examples/go-gin",
    sourceExts: [".go", ".go.example"],
    hmacPattern: /\bVerifyWebhookSignature\b/,
    replayPattern: /\bReplayCache\b/,
    vbhnPattern: /\bIsConsolidatedLegalDocRef\b/,
    hsCodePattern: /\bNormalizeHsCodeInput\b/,
    ftaRegimePattern: /\bIsHsFtaRegime\b/,
    procedureCodePattern: /\bIsValidProcedureCodeOrSlug\b/,
    dvcqgUrlPattern: /\bIsValidDvcqgSourceURL\b/,
  },
  {
    name: "Rust Axum",
    dir: "examples/rust-axum",
    sourceExts: [".rs", ".rs.example"],
    hmacPattern: /\bverify_webhook_signature\b/,
    replayPattern: /\bReplayCache\b/,
    vbhnPattern: /\bis_consolidated_legal_doc_ref\b/,
    hsCodePattern: /\bnormalize_hs_code_input\b/,
    ftaRegimePattern: /\bis_hs_fta_regime\b/,
    procedureCodePattern: /\bis_valid_procedure_code_or_slug\b/,
    dvcqgUrlPattern: /\bis_valid_dvcqg_source_url\b/,
  },
];

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const REAL_API_KEY_RE =
  /\bdos_sk_(?!replace_me\b|test_|mock_|loopback_|unconfigured_|secret_token_9999\b|example|placeholder)[A-Za-z0-9_-]{12,}/;
const FORBIDDEN_COMMITTED_PATH_RE =
  /(?:^|\/)(?:bin|obj|target|vendor|build)\/|(?:^|\/)Cargo\.lock$|\.class$/i;

function walkFiles(dirPath, skipBuildDirs = false) {
  const results = [];
  if (!existsSync(dirPath)) return results;
  for (const entry of readdirSync(dirPath)) {
    const full = join(dirPath, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (skipBuildDirs && /^(?:bin|obj|target|vendor|build)$/.test(entry)) {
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

describe("Wave v0.14.0 Enterprise Framework Starters hygiene & security parity", () => {
  it("all 5 enterprise starters have non-empty bilingual README.md and README.vi.md", () => {
    for (const starter of ENTERPRISE_STARTERS) {
      for (const readmeName of ["README.md", "README.vi.md"]) {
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
      }
    }
  });

  it("all 5 enterprise starters have zero third-party dependencies in manifests", () => {
    // 1. Go go.mod: only local github.com/DOS/Luat/sdks/go with replace
    const goModPath = join(REPO_ROOT, "examples/go-gin/go.mod");
    const goMod = readFileSync(goModPath, "utf8");
    assert.match(goMod, /^module\s+github\.com\/DOS\/Luat\/examples\/go-gin\b/m);
    assert.match(
      goMod,
      /^replace\s+github\.com\/DOS\/Luat\/sdks\/go\s*=>\s*\.\.\/\.\.\/sdks\/go\b/m,
      "examples/go-gin/go.mod must replace sdks/go with ../../sdks/go"
    );
    const goRequireLines = goMod
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("//"))
      .filter((l) => /^require\b/.test(l) || /^[a-z0-9.-]+\/[^\s]+\s+v\d/i.test(l));
    assert.equal(
      goRequireLines.length,
      1,
      `examples/go-gin/go.mod must only require local sdks/go, found: ${JSON.stringify(goRequireLines)}`
    );
    assert.match(
      goRequireLines[0],
      /^require\s+github\.com\/DOS\/Luat\/sdks\/go\s+v0\.0\.0$/,
      `Unexpected go.mod require line: ${goRequireLines[0]}`
    );

    // 2. Rust Cargo.toml: publish = false, only local dos-law path dep
    const cargoPath = join(REPO_ROOT, "examples/rust-axum/Cargo.toml");
    const cargoToml = readFileSync(cargoPath, "utf8");
    assert.match(cargoToml, /^publish\s*=\s*false\b/m, "examples/rust-axum/Cargo.toml must set publish = false");
    assert.match(cargoToml, /^license\s*=\s*"Apache-2\.0"/m);
    const tomlSections = [...cargoToml.matchAll(/^\s*\[([^\]]+)\]\s*$/gm)].map((m) => m[1].trim());
    const extraDepSections = tomlSections.filter(
      (sec) => sec !== "dependencies" && /\bdependencies\b/i.test(sec)
    );
    assert.deepEqual(
      extraDepSections,
      [],
      `examples/rust-axum/Cargo.toml must not declare extra dependency tables: ${JSON.stringify(extraDepSections)}`
    );
    const depsBlock = cargoToml.split(/^\[dependencies\]\s*$/m)[1] ?? "";
    const depLines = depsBlock
      .split(/^\[/m)[0]
      .split(/\r?\n/)
      .map((l) => l.replace(/#.*$/, "").trim())
      .filter(Boolean);
    assert.equal(
      depLines.length,
      1,
      `examples/rust-axum/Cargo.toml [dependencies] must only contain local dos-law, found: ${JSON.stringify(depLines)}`
    );
    assert.match(
      depLines[0],
      /^dos-law\s*=\s*\{\s*path\s*=\s*"\.\.\/\.\.\/sdks\/rust"\s*\}$/,
      `Unexpected Rust starter dependency: ${depLines[0]}`
    );

    // 3. .NET .csproj files: zero <PackageReference>, local <ProjectReference>
    const csprojPaths = [
      "examples/dotnet-aspnet-core/src/Dos.Law.AspNetCore/Dos.Law.AspNetCore.csproj",
      "examples/dotnet-aspnet-core/tests/Dos.Law.AspNetCore.Tests/Dos.Law.AspNetCore.Tests.csproj",
    ];
    for (const relCsproj of csprojPaths) {
      const raw = readFileSync(join(REPO_ROOT, relCsproj), "utf8");
      const stripped = raw.replace(/<!--[\s\S]*?-->/g, "");
      assert.ok(
        !/<PackageReference\b/i.test(stripped),
        `${relCsproj} must have zero <PackageReference> entries`
      );
      assert.match(
        stripped,
        /<ProjectReference\s+Include="[^"]*Dos\.Law\.csproj"/i,
        `${relCsproj} must reference local Dos.Law.csproj`
      );
    }

    // 4. Java & PHP starters must not commit external manifest lockfiles
    assert.ok(
      !existsSync(join(REPO_ROOT, "examples/php-laravel/composer.lock")),
      "examples/php-laravel must not contain composer.lock"
    );
    assert.ok(
      !existsSync(join(REPO_ROOT, "examples/java-spring-boot/pom.xml")),
      "examples/java-spring-boot must remain pure JDK zero-dependency without external Maven pom.xml"
    );
  });

  it("all 5 enterprise starters have zero retired law.dos.ai refs, zero real dos_sk_ keys, and zero committed build/vendor artifacts", () => {
    for (const starter of ENTERPRISE_STARTERS) {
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
        const keyMatch = content.match(REAL_API_KEY_RE);
        assert.equal(
          keyMatch,
          null,
          `${relPath} appears to contain a hardcoded real API key: ${keyMatch?.[0]}`
        );
      }
    }
  });

  it("all 5 enterprise starters implement required HMAC, replay cache, EXECUTION_GATE_BLOCKED, VBHN, and impact_basis security markers", () => {
    for (const starter of ENTERPRISE_STARTERS) {
      const files = walkFiles(join(REPO_ROOT, starter.dir), true).filter((f) => {
        const rel = relative(join(REPO_ROOT, starter.dir), f).replace(/\\/g, "/");
        if (/(?:^|\/)(?:test|tests)\/|_test\.go$/i.test(rel)) return false;
        return starter.sourceExts.some((ext) => f.endsWith(ext));
      });
      assert.ok(
        files.length > 0,
        `Expected source files matching ${starter.sourceExts.join(", ")} in ${starter.dir}`
      );
      const combined = files.map((f) => readFileSync(f, "utf8")).join("\n");

      assert.match(
        combined,
        starter.hmacPattern,
        `${starter.dir} missing HMAC webhook verification marker`
      );
      assert.match(
        combined,
        starter.replayPattern,
        `${starter.dir} missing replay/dedupe cache marker`
      );
      assert.ok(
        combined.includes("EXECUTION_GATE_BLOCKED"),
        `${starter.dir} missing EXECUTION_GATE_BLOCKED fail-closed gate`
      );
      assert.ok(
        /\bVBHN\b/.test(combined) && starter.vbhnPattern.test(combined),
        `${starter.dir} missing VBHN / ConsolidatedLegalDocRef separation guard`
      );
      assert.ok(
        /\b(?:impact_basis|ImpactBasis)\b/.test(combined) &&
          /\b(?:unmapped_text_change|UnmappedTextChange|RegulatoryImpactBasisUnmappedTextChange)\b/.test(
            combined
          ),
        `${starter.dir} missing impact_basis / unmapped_text_change fail-closed guard`
      );
      assert.match(
        combined,
        starter.hsCodePattern,
        `${starter.dir} missing pre-HTTP HS code normalization guard`
      );
      assert.match(
        combined,
        starter.ftaRegimePattern,
        `${starter.dir} missing HS FTA regime validation guard`
      );
      assert.match(
        combined,
        starter.procedureCodePattern,
        `${starter.dir} missing pre-HTTP ProcedureCodeOrSlug validation guard`
      );
      assert.match(
        combined,
        starter.dvcqgUrlPattern,
        `${starter.dir} missing https://dichvucong.gov.vn/ DVCQG URL allowlist guard`
      );
      assert.ok(
        combined.includes("HOLD_DRIFT_DETECTED") && combined.includes("TTHC_LEGAL_BASIS_DRIFT"),
        `${starter.dir} missing fail-closed TTHC legal-basis drift guard markers`
      );
    }
  });

  it("CI workflow wires all 5 enterprise starters and this hygiene test suite", () => {
    const ciYaml = readFileSync(join(REPO_ROOT, ".github/workflows/ci.yml"), "utf8");
    assert.ok(ciYaml.includes("tests/enterprise-starters.test.mjs"));
    for (const starter of ENTERPRISE_STARTERS) {
      assert.ok(
        ciYaml.includes(starter.dir),
        `.github/workflows/ci.yml must wire ${starter.dir}`
      );
    }
  });
});
