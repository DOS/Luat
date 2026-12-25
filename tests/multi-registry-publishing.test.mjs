import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { validatePackageManifests } from "../scripts/validate-package-manifests.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

function extractJobBlock(workflowYaml, jobName) {
  const lines = workflowYaml.split(/\r?\n/);
  const startIdx = lines.findIndex((line) => line === `  ${jobName}:`);
  assert.notEqual(startIdx, -1, `Expected job "${jobName}" in .github/workflows/release.yml`);
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    if (/^  [a-zA-Z0-9_-]+:$/.test(lines[i])) {
      endIdx = i;
      break;
    }
  }
  return lines.slice(startIdx, endIdx).join("\n");
}

function assertNoUnsafeRunInterpolation(workflowYaml) {
  const lines = workflowYaml.split(/\r?\n/);
  let inRunBlock = false;
  let runIndent = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const indent = line.length - line.trimStart().length;

    if (inRunBlock && indent <= runIndent) {
      inRunBlock = false;
    }

    const singleLineRun = line.match(/^(\s*)(?:-\s+)?run:\s*(.+)$/);
    if (singleLineRun) {
      const value = singleLineRun[2].trim();
      if (value === "|" || value === "|-" || value === ">" || value === ">-") {
        inRunBlock = true;
        runIndent = singleLineRun[1].length;
        continue;
      }
      assert.doesNotMatch(
        value,
        /\$\{\{\s*(?:vars|secrets|github\.event)\./,
        `Unsafe expression interpolation in single-line run: at line ${i + 1}`
      );
      continue;
    }

    if (inRunBlock) {
      assert.doesNotMatch(
        line,
        /\$\{\{\s*(?:vars|secrets|github\.event)\./,
        `Unsafe expression interpolation inside run: block at line ${i + 1}: ${trimmed}`
      );
    }
  }
}

describe("Multi-registry package manifest validation", () => {
  it("validatePackageManifests() passes with full 8-SDK + server.json parity", () => {
    const result = validatePackageManifests(REPO_ROOT);
    assert.equal(result.ok, true, `Unexpected validation errors:\n${result.errors.join("\n")}`);
    assert.match(result.version, /^\d+\.\d+\.\d+$/);
    assert.ok(result.checkedCount >= 17, `Expected >= 17 version anchors, got ${result.checkedCount}`);
  });

  it("scripts/validate-package-manifests.mjs CLI exits 0 cleanly", () => {
    const res = spawnSync(
      process.execPath,
      [join(REPO_ROOT, "scripts/validate-package-manifests.mjs")],
      { cwd: REPO_ROOT, encoding: "utf8" }
    );
    assert.equal(res.status, 0, `Validator exited ${res.status}:\n${res.stderr}\n${res.stdout}`);
    assert.match(res.stdout, /^OK:/);
  });
});

describe("Java Maven Central Portal offline bundle packager", () => {
  it("packs 4 artifacts, 8 checksums, and Central Portal zip with zero MANIFEST.MF", (t) => {
    const javacCheck = spawnSync("javac", ["-version"], { encoding: "utf8" });
    if (javacCheck.error || javacCheck.status !== 0) {
      if (process.env.CI === "true") {
        assert.fail("javac must be available in CI to verify scripts/pack-java-bundle.mjs");
      }
      t.skip("javac is not available on PATH");
      return;
    }

    const { version } = validatePackageManifests(REPO_ROOT);
    const baseName = `dos-law-${version}`;
    const tmpBase = mkdtempSync(join(tmpdir(), "luat-java-pack-test-"));

    try {
      const outDir = join(tmpBase, "dist");
      const portalZip = join(tmpBase, "dos-law-portal.zip");

      const res = spawnSync(
        process.execPath,
        [
          join(REPO_ROOT, "scripts/pack-java-bundle.mjs"),
          "--out-dir",
          outDir,
          "--portal-zip",
          portalZip,
        ],
        { cwd: REPO_ROOT, encoding: "utf8" }
      );
      assert.equal(res.status, 0, `pack-java-bundle.mjs failed:\n${res.stderr}\n${res.stdout}`);

      const primaryFiles = [
        `${baseName}.jar`,
        `${baseName}-sources.jar`,
        `${baseName}-javadoc.jar`,
        `${baseName}.pom`,
      ];

      for (const fileName of primaryFiles) {
        const filePath = join(outDir, fileName);
        assert.equal(existsSync(filePath), true, `Missing primary artifact: ${fileName}`);
        const data = readFileSync(filePath);
        assert.ok(data.length > 0, `Primary artifact is empty: ${fileName}`);

        const md5Path = `${filePath}.md5`;
        const sha1Path = `${filePath}.sha1`;
        assert.equal(existsSync(md5Path), true, `Missing checksum: ${fileName}.md5`);
        assert.equal(existsSync(sha1Path), true, `Missing checksum: ${fileName}.sha1`);

        const md5Text = readFileSync(md5Path, "ascii");
        const sha1Text = readFileSync(sha1Path, "ascii");
        assert.match(md5Text, /^[0-9a-f]{32}$/, `Invalid md5 format for ${fileName}`);
        assert.match(sha1Text, /^[0-9a-f]{40}$/, `Invalid sha1 format for ${fileName}`);
        assert.equal(md5Text, createHash("md5").update(data).digest("hex"));
        assert.equal(sha1Text, createHash("sha1").update(data).digest("hex"));
      }

      assert.equal(existsSync(portalZip), true, "Missing Central Portal upload zip");
      const listRes = spawnSync("jar", ["tf", portalZip], { encoding: "utf8" });
      assert.equal(listRes.status, 0, `jar tf failed:\n${listRes.stderr}`);
      const entries = listRes.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);

      assert.equal(
        entries.some((e) => e.includes("META-INF/MANIFEST.MF")),
        false,
        `Central Portal zip must NOT contain META-INF/MANIFEST.MF; entries: ${entries.join(", ")}`
      );

      const expectedPrefix = `ai/dos/dos-law/${version}/`;
      for (const fileName of primaryFiles) {
        for (const suffix of ["", ".md5", ".sha1"]) {
          const expectedEntry = `${expectedPrefix}${fileName}${suffix}`;
          assert.ok(
            entries.includes(expectedEntry),
            `Portal zip missing expected entry: ${expectedEntry}`
          );
        }
      }
    } finally {
      rmSync(tmpBase, { recursive: true, force: true });
    }
  });
});

describe("Multi-registry release.yml workflow contract & security", () => {
  const releaseYmlPath = join(REPO_ROOT, ".github/workflows/release.yml");
  const releaseYml = readFileSync(releaseYmlPath, "utf8");

  it("contains zero retired law.dos.ai references in release.yml & PUBLISHING docs", () => {
    for (const rel of [
      ".github/workflows/release.yml",
      "docs/PUBLISHING.md",
      "docs/vi/PUBLISHING.md",
    ]) {
      const content = readFileSync(join(REPO_ROOT, rel), "utf8");
      assert.doesNotMatch(content, /\blaw\.dos\.ai\b/i, `${rel} must not contain retired law.dos.ai`);
    }
  });

  it("runs validate-package-manifests.mjs and attaches all 7 artifact sets to GitHub Release", () => {
    const verifyJob = extractJobBlock(releaseYml, "verify-and-build");
    assert.match(verifyJob, /node scripts\/validate-package-manifests\.mjs/);

    const ghReleaseJob = extractJobBlock(releaseYml, "github-release");
    for (const artifactSet of ["npm", "python", "nuget", "rust", "java", "php", "ruby"]) {
      assert.match(
        ghReleaseJob,
        new RegExp(`release-artifacts/${artifactSet}/\\*`),
        `github-release job must attach release-artifacts/${artifactSet}/*`
      );
    }
  });

  it("defines all 5 opt-in registry publish jobs with exact gates, environments, and permissions", () => {
    const expectedJobs = [
      {
        name: "publish-nuget",
        gate: "if: vars.ENABLE_NUGET_PUBLISH == 'true'",
        env: "environment: nuget-publish",
        oidc: true,
      },
      {
        name: "publish-crates",
        gate: "if: vars.ENABLE_CRATES_PUBLISH == 'true'",
        env: "environment: crates-publish",
        oidc: true,
      },
      {
        name: "publish-maven",
        gate: "if: vars.ENABLE_MAVEN_PUBLISH == 'true'",
        env: "environment: maven-central-publish",
        oidc: false,
      },
      {
        name: "publish-packagist",
        gate: "if: vars.ENABLE_PACKAGIST_PUBLISH == 'true'",
        env: "environment: packagist-publish",
        oidc: false,
      },
      {
        name: "publish-rubygems",
        gate: "if: vars.ENABLE_RUBYGEMS_PUBLISH == 'true'",
        env: "environment: rubygems-publish",
        oidc: true,
      },
    ];

    for (const spec of expectedJobs) {
      const block = extractJobBlock(releaseYml, spec.name);
      assert.ok(block.includes(spec.gate), `${spec.name} missing exact gate: ${spec.gate}`);
      assert.ok(block.includes(spec.env), `${spec.name} missing exact environment: ${spec.env}`);
      assert.match(
        block,
        /needs:\s*\[\s*verify-and-build\s*,\s*github-release\s*\]/,
        `${spec.name} must need [verify-and-build, github-release]`
      );
      assert.match(block, /contents:\s*read/, `${spec.name} must declare contents: read`);
      if (spec.oidc) {
        assert.match(block, /id-token:\s*write/, `${spec.name} must declare id-token: write for OIDC`);
      } else {
        assert.doesNotMatch(
          block,
          /id-token:\s*write/,
          `${spec.name} should not request unnecessary id-token: write`
        );
      }
    }
  });

  it("never interpolates vars/secrets/github.event directly inside run: shell blocks", () => {
    assertNoUnsafeRunInterpolation(releaseYml);
  });

  it("never references secrets.* inside any if: expression and disables persist-credentials in publish-packagist", () => {
    const lines = releaseYml.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^\s*if:\s*/.test(line)) {
        assert.doesNotMatch(
          line,
          /\bsecrets\./,
          `GitHub Actions disallows secrets.* inside if: expressions (line ${i + 1}: ${line.trim()})`
        );
      }
    }
    const packagistJob = extractJobBlock(releaseYml, "publish-packagist");
    assert.match(
      packagistJob,
      /persist-credentials:\s*false/,
      "publish-packagist must set persist-credentials: false on actions/checkout to avoid duplicate Authorization headers"
    );
  });
});
