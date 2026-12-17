import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parseSimpleYaml } from "../scripts/build-docs-site.mjs";
import {
  EXIT_CODES,
  GITHUB_OIDC_SERVER_NAME,
  MAX_NESTED_STRING_BYTES,
  MAX_PUBLISHER_META_BYTES,
  MAX_SERVER_JSON_BYTES,
  parsePyprojectProjectVersion,
  validateMcpRegistry,
} from "../scripts/validate-mcp-registry.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const VALIDATOR_PATH = join(REPO_ROOT, "scripts/validate-mcp-registry.mjs");
const WORKFLOW_PATH = join(
  REPO_ROOT,
  ".github/workflows/mcp-registry-publish.yml"
);

function pickDifferentVersion(currentVersion) {
  return currentVersion === "9.9.9" ? "9.9.8" : "9.9.9";
}

function replacePyprojectProjectVersion(tomlText, newVersion) {
  return tomlText.replace(
    /(\[project\][\s\S]*?\nversion\s*=\s*")[^"]+(")/,
    `$1${newVersion}$2`
  );
}

function withTempRepoFixture(mutator, fn) {
  const tempDir = mkdtempSync(join(tmpdir(), "dos-luat-mcp-registry-"));
  try {
    mkdirSync(join(tempDir, "sdks/typescript"), { recursive: true });
    mkdirSync(join(tempDir, "sdks/python"), { recursive: true });
    mkdirSync(join(tempDir, "mcp"), { recursive: true });

    const serverJson = JSON.parse(
      readFileSync(join(REPO_ROOT, "server.json"), "utf8")
    );
    const tsPkg = JSON.parse(
      readFileSync(join(REPO_ROOT, "sdks/typescript/package.json"), "utf8")
    );
    const pyProject = readFileSync(
      join(REPO_ROOT, "sdks/python/pyproject.toml"),
      "utf8"
    );
    const mcpTools = JSON.parse(
      readFileSync(join(REPO_ROOT, "mcp/tools.json"), "utf8")
    );

    const fixture = {
      serverJson,
      rawServerJson: null,
      tsPkg,
      pyProject,
      mcpTools,
      rawMcpTools: null,
      skipServerJson: false,
      skipTsPkg: false,
      skipPyProject: false,
    };
    if (typeof mutator === "function") {
      mutator(fixture);
    }

    if (!fixture.skipServerJson) {
      writeFileSync(
        join(tempDir, "server.json"),
        fixture.rawServerJson ?? JSON.stringify(fixture.serverJson, null, 2)
      );
    }
    if (!fixture.skipTsPkg) {
      writeFileSync(
        join(tempDir, "sdks/typescript/package.json"),
        JSON.stringify(fixture.tsPkg, null, 2)
      );
    }
    if (!fixture.skipPyProject) {
      writeFileSync(
        join(tempDir, "sdks/python/pyproject.toml"),
        fixture.pyProject
      );
    }
    if (fixture.rawMcpTools !== null) {
      writeFileSync(join(tempDir, "mcp/tools.json"), fixture.rawMcpTools);
    } else if (fixture.mcpTools !== null) {
      writeFileSync(
        join(tempDir, "mcp/tools.json"),
        JSON.stringify(fixture.mcpTools, null, 2)
      );
    }

    return fn(tempDir);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function runValidatorCli(args) {
  return spawnSync(process.execPath, [VALIDATOR_PATH, ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
}

describe("scripts/validate-mcp-registry.mjs", () => {
  it("passes on the repository's canonical server.json and prints clean --json output", () => {
    const report = validateMcpRegistry({ repoRoot: REPO_ROOT });
    assert.equal(report.ok, true);
    assert.equal(report.exitCode, EXIT_CODES.OK);
    assert.equal(report.schemaVersion, "2025-12-11");
    assert.equal(report.protocolVersion, "2025-03-26");
    assert.equal(report.serverName, "ai.dos/law");
    assert.deepEqual(report.errors, []);
    assert.equal(report.versions.serverJson, report.versions.typescriptSdk);
    assert.equal(report.versions.serverJson, report.versions.pythonSdk);
    assert.equal(
      report.versions.serverJson,
      report.versions.serverJsonPackage
    );

    const cliRes = runValidatorCli(["--json"]);
    assert.equal(cliRes.status, 0);
    const parsed = JSON.parse(cliRes.stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.exitCode, 0);
    assert.equal(parsed.serverName, "ai.dos/law");

    const customServerCli = runValidatorCli([
      "--server",
      join(REPO_ROOT, "server.json"),
      "--json",
    ]);
    assert.equal(customServerCli.status, 0);
  });

  it("parses [project].version from pyproject.toml and ignores other sections", () => {
    const sample = `
[build-system]
requires = ["setuptools>=68.0"]

[project]
name = "dos-law"
version = "1.2.3" # inline comment

[project.urls]
version = "9.9.9"
`;
    assert.equal(parsePyprojectProjectVersion(sample), "1.2.3");
  });

  it("rejects version mismatch across server.json, TS SDK, and Python SDK dynamically", () => {
    withTempRepoFixture(
      (f) => {
        f.tsPkg.version = pickDifferentVersion(f.serverJson.version);
      },
      (dir) => {
        const report = validateMcpRegistry({ repoRoot: dir });
        assert.equal(report.ok, false);
        assert.equal(report.exitCode, EXIT_CODES.VALIDATION_FAILED);
        assert.ok(
          report.errors.some((e) => e.includes("Version parity mismatch"))
        );

        const cliRes = runValidatorCli(["--root", dir, "--json"]);
        assert.equal(cliRes.status, 1);
        const parsed = JSON.parse(cliRes.stdout);
        assert.equal(parsed.ok, false);
        assert.equal(parsed.exitCode, 1);
      }
    );

    withTempRepoFixture(
      (f) => {
        f.serverJson.packages[0].version = pickDifferentVersion(
          f.serverJson.version
        );
      },
      (dir) => {
        const report = validateMcpRegistry({ repoRoot: dir });
        assert.equal(report.ok, false);
        assert.equal(report.exitCode, EXIT_CODES.VALIDATION_FAILED);
        assert.ok(
          report.errors.some((e) => e.includes("Version parity mismatch"))
        );
      }
    );

    let expectedMismatch;
    withTempRepoFixture(
      (f) => {
        expectedMismatch = pickDifferentVersion(f.serverJson.version);
        f.pyProject = replacePyprojectProjectVersion(
          f.pyProject,
          expectedMismatch
        );
      },
      (dir) => {
        const report = validateMcpRegistry({ repoRoot: dir });
        assert.equal(report.ok, false);
        assert.equal(report.exitCode, EXIT_CODES.VALIDATION_FAILED);
        assert.equal(report.versions.pythonSdk, expectedMismatch);
        assert.ok(
          report.errors.some((e) => e.includes("Version parity mismatch"))
        );
      }
    );
  });

  it("supports io.github.DOS/luat only when --allow-github-namespace is opted in", () => {
    withTempRepoFixture(
      (f) => {
        f.serverJson.name = GITHUB_OIDC_SERVER_NAME;
        f.tsPkg.mcpName = GITHUB_OIDC_SERVER_NAME;
      },
      (dir) => {
        const defaultReport = validateMcpRegistry({ repoRoot: dir });
        assert.equal(defaultReport.ok, false);
        assert.equal(defaultReport.exitCode, EXIT_CODES.VALIDATION_FAILED);

        const oidcReport = validateMcpRegistry({
          repoRoot: dir,
          allowGitHubNamespace: true,
        });
        assert.equal(oidcReport.ok, true);
        assert.equal(oidcReport.exitCode, EXIT_CODES.OK);
        assert.deepEqual(oidcReport.warnings, []);

        const cliRes = runValidatorCli([
          "--root",
          dir,
          "--allow-github-namespace",
          "--json",
        ]);
        assert.equal(cliRes.status, 0);
      }
    );

    withTempRepoFixture(
      (f) => {
        f.serverJson.name = "io.github.other/luat";
      },
      (dir) => {
        const report = validateMcpRegistry({
          repoRoot: dir,
          allowGitHubNamespace: true,
        });
        assert.equal(report.ok, false);
        assert.equal(report.exitCode, EXIT_CODES.VALIDATION_FAILED);
      }
    );
  });

  it("validates npm mcpName matching, mismatch, and non-string errors", () => {
    withTempRepoFixture(
      (f) => {
        delete f.tsPkg.mcpName;
      },
      (dir) => {
        const defaultRes = validateMcpRegistry({ repoRoot: dir });
        assert.equal(defaultRes.ok, true);
        assert.equal(defaultRes.warnings.length, 1);

        const strictRes = validateMcpRegistry({
          repoRoot: dir,
          requireMcpName: true,
        });
        assert.equal(strictRes.ok, false);
        assert.equal(strictRes.exitCode, EXIT_CODES.VALIDATION_FAILED);

        const strictCli = runValidatorCli([
          "--root",
          dir,
          "--require-mcp-name",
          "--json",
        ]);
        assert.equal(strictCli.status, 1);
      }
    );

    withTempRepoFixture(
      (f) => {
        f.tsPkg.mcpName = f.serverJson.name;
      },
      (dir) => {
        const report = validateMcpRegistry({
          repoRoot: dir,
          requireMcpName: true,
        });
        assert.equal(report.ok, true);
        assert.deepEqual(report.warnings, []);
      }
    );

    withTempRepoFixture(
      (f) => {
        f.tsPkg.mcpName = "io.github.wrong/server";
      },
      (dir) => {
        const report = validateMcpRegistry({ repoRoot: dir });
        assert.equal(report.ok, false);
        assert.equal(report.exitCode, EXIT_CODES.VALIDATION_FAILED);
        assert.ok(report.errors.some((e) => e.includes("mcpName")));
      }
    );

    withTempRepoFixture(
      (f) => {
        f.tsPkg.mcpName = 123;
      },
      (dir) => {
        const report = validateMcpRegistry({ repoRoot: dir });
        assert.equal(report.ok, false);
        assert.equal(report.exitCode, EXIT_CODES.VALIDATION_FAILED);
        assert.ok(report.errors.some((e) => e.includes("mcpName")));
      }
    );
  });

  it("rejects retired law.dos.ai host in raw or unicode-escaped form without false-positiving on bylaw.dos.ai", () => {
    withTempRepoFixture(
      (f) => {
        f.serverJson.remotes[0].url = "https://law.dos.ai/mcp";
      },
      (dir) => {
        const report = validateMcpRegistry({ repoRoot: dir });
        assert.equal(report.ok, false);
        assert.equal(report.exitCode, EXIT_CODES.VALIDATION_FAILED);
        assert.ok(report.errors.some((e) => e.includes("law.dos.ai")));
      }
    );

    withTempRepoFixture(
      (f) => {
        f.rawServerJson = JSON.stringify(f.serverJson).replace(
          "https://luat.app/api-mcp",
          "https://law\\u002edos.ai/mcp"
        );
      },
      (dir) => {
        const report = validateMcpRegistry({ repoRoot: dir });
        assert.equal(report.ok, false);
        assert.equal(report.exitCode, EXIT_CODES.VALIDATION_FAILED);
        assert.ok(report.errors.some((e) => e.includes("law.dos.ai")));
      }
    );

    withTempRepoFixture(
      (f) => {
        f.serverJson.websiteUrl = "https://bylaw.dos.ai/docs";
      },
      (dir) => {
        const report = validateMcpRegistry({ repoRoot: dir });
        assert.equal(report.ok, true);
      }
    );
  });

  it("rejects secrets and redacts leaked credentials from diagnostics & JSON output", () => {
    const leakedKey = "dos_sk_live_SecretValue123456";
    withTempRepoFixture(
      (f) => {
        f.serverJson.remotes[0].url = `https://api.dos.ai/mcp/law?key=${leakedKey}`;
      },
      (dir) => {
        const cliRes = runValidatorCli(["--root", dir, "--json"]);
        assert.equal(cliRes.status, EXIT_CODES.VALIDATION_FAILED);
        assert.ok(!cliRes.stdout.includes(leakedKey));
        assert.ok(!cliRes.stderr.includes(leakedKey));
        const parsed = JSON.parse(cliRes.stdout);
        assert.equal(parsed.ok, false);
        assert.ok(parsed.errors.some((e) => e.includes("dos_sk_[REDACTED]")));
      }
    );

    const secretCases = [
      (f) => {
        f.serverJson.packages[0].environmentVariables[0].placeholder =
          "dos_sk_live_1234567890abcdef";
      },
      (f) => {
        f.serverJson.remotes[0].headers[0].value =
          "Bearer live_secret_token_9876543210";
      },
      (f) => {
        f.serverJson.description =
          "Test github_pat_123456789012345678901234567890";
      },
      (f) => {
        f.serverJson.description =
          "-----BEGIN PRIVATE KEY----- leaked";
      },
    ];

    for (const mutate of secretCases) {
      withTempRepoFixture(mutate, (dir) => {
        const report = validateMcpRegistry({ repoRoot: dir });
        assert.equal(report.ok, false);
        assert.equal(report.exitCode, EXIT_CODES.VALIDATION_FAILED);
        assert.ok(
          report.errors.some((e) => e.includes("Secret hygiene violation"))
        );
      });
    }

    withTempRepoFixture(
      (f) => {
        f.serverJson.remotes[0].headers[0].description =
          "Bearer your-dos-api-key";
      },
      (dir) => {
        const report = validateMcpRegistry({ repoRoot: dir });
        assert.equal(report.ok, true);
      }
    );
  });

  it("rejects contract, Authorization template, boolean schema, repo ID, and proxy arg violations", () => {
    const contractCases = [
      (f) => {
        f.serverJson.$schema =
          "https://static.modelcontextprotocol.io/schemas/2025-10-17/server.schema.json";
      },
      (f) => {
        f.serverJson.name = "dos-law-invalid";
      },
      (f) => {
        f.serverJson.repository.id = "999999999";
      },
      (f) => {
        f.serverJson.packages[0].identifier = "@other/pkg";
      },
      (f) => {
        f.serverJson.packages[0].runtimeHint = "node";
      },
      (f) => {
        delete f.serverJson.packages[0].packageArguments;
      },
      (f) => {
        f.serverJson.packages[0].fileSha256 = "a".repeat(64);
      },
      (f) => {
        f.serverJson.remotes[0].headers[0].value = "Bearer {typo}";
      },
      (f) => {
        delete f.serverJson.remotes[0].headers[0].variables.dos_api_key;
      },
      (f) => {
        f.serverJson.remotes[0].headers[0].isRequired = "true";
      },
      (f) => {
        f.serverJson.remotes[0].headers[0].variables.dos_api_key.isSecret = false;
      },
      (f) => {
        f.serverJson.remotes[0].headers[1].value = "2024-11-05";
      },
      (f) => {
        f.serverJson.version = "latest";
      },
      (f) => {
        f.serverJson.version = "1.0.0 - 2.0.0";
      },
      (f) => {
        f.serverJson.version = "1.2 || 1.3";
      },
      (f) => {
        f.serverJson.version = "1.x";
      },
      (f) => {
        f.mcpTools.protocolVersion = "2024-11-05";
      },
    ];

    for (const mutate of contractCases) {
      withTempRepoFixture(mutate, (dir) => {
        const report = validateMcpRegistry({ repoRoot: dir });
        assert.equal(report.ok, false);
        assert.equal(report.exitCode, EXIT_CODES.VALIDATION_FAILED);
        assert.ok(report.errors.length > 0);
      });
    }

    // Templated port URLs in additional remotes should parse cleanly
    withTempRepoFixture(
      (f) => {
        f.serverJson.remotes.push({
          type: "sse",
          url: "https://{host}:{port}/mcp",
          variables: {
            host: { format: "string", isRequired: true },
            port: { format: "number", isRequired: true },
          },
        });
      },
      (dir) => {
        const report = validateMcpRegistry({ repoRoot: dir });
        assert.equal(report.ok, true);
      }
    );
  });

  it("enforces submission size limits and _meta extension restrictions", () => {
    withTempRepoFixture(
      (f) => {
        f.serverJson.packages[0].packageArguments[0].description = "x".repeat(
          MAX_NESTED_STRING_BYTES + 1
        );
      },
      (dir) => {
        const report = validateMcpRegistry({ repoRoot: dir });
        assert.equal(report.ok, false);
        assert.equal(report.exitCode, EXIT_CODES.VALIDATION_FAILED);
      }
    );

    withTempRepoFixture(
      (f) => {
        f.serverJson._meta["io.modelcontextprotocol.registry/publisher-provided"].blob =
          "y".repeat(MAX_PUBLISHER_META_BYTES + 1);
      },
      (dir) => {
        const report = validateMcpRegistry({ repoRoot: dir });
        assert.equal(report.ok, false);
        assert.equal(report.exitCode, EXIT_CODES.VALIDATION_FAILED);
      }
    );

    withTempRepoFixture(
      (f) => {
        f.serverJson._meta["com.example/extra"] = { note: "dropped" };
        f.serverJson._meta["io.modelcontextprotocol.registry/publisher-provided"].protocolVersion =
          "2024-11-05";
      },
      (dir) => {
        const report = validateMcpRegistry({ repoRoot: dir });
        assert.equal(report.ok, false);
        assert.ok(report.warnings.some((w) => w.includes("com.example/extra")));
      }
    );

    withTempRepoFixture(
      (f) => {
        f.serverJson.extraPayload = "z".repeat(MAX_SERVER_JSON_BYTES);
      },
      (dir) => {
        const report = validateMcpRegistry({ repoRoot: dir });
        assert.equal(report.ok, false);
        assert.equal(report.exitCode, EXIT_CODES.VALIDATION_FAILED);
      }
    );
  });

  it("returns exit code 2 for CLI usage errors, missing files, or malformed JSON", () => {
    for (const badArgs of [
      ["--unknown-flag", "--json"],
      ["--root=", "--json"],
      ["--server=", "--json"],
    ]) {
      const res = runValidatorCli(badArgs);
      assert.equal(res.status, EXIT_CODES.USAGE_OR_IO_ERROR);
      const parsed = JSON.parse(res.stdout);
      assert.equal(parsed.exitCode, 2);
    }

    for (const mutate of [
      (f) => {
        f.rawServerJson = "{ invalid json";
      },
      (f) => {
        f.rawMcpTools = "{ invalid json";
      },
      (f) => {
        f.skipServerJson = true;
      },
      (f) => {
        f.skipTsPkg = true;
      },
      (f) => {
        f.skipPyProject = true;
      },
    ]) {
      withTempRepoFixture(mutate, (dir) => {
        const cliRes = runValidatorCli(["--root", dir, "--json"]);
        assert.equal(cliRes.status, EXIT_CODES.USAGE_OR_IO_ERROR);
        const parsed = JSON.parse(cliRes.stdout);
        assert.equal(parsed.ok, false);
        assert.equal(parsed.exitCode, 2);
      });
    }
  });
});

describe(".github/workflows/mcp-registry-publish.yml safety & gate checks", () => {
  it("restricts triggers to workflow_dispatch only with dry_run defaulting to true", () => {
    const raw = readFileSync(WORKFLOW_PATH, "utf8");
    const wf = parseSimpleYaml(raw);

    assert.deepEqual(Object.keys(wf.on), ["workflow_dispatch"]);
    const dryRun = wf.on?.workflow_dispatch?.inputs?.dry_run;
    assert.equal(dryRun?.type, "boolean");
    assert.equal(dryRun?.default, true);
  });

  it("enforces ENABLE_MCP_REGISTRY_PUBLISH, dry_run==false, main ref, protected environment, least-privilege permissions, and SHA-256 verification", () => {
    const raw = readFileSync(WORKFLOW_PATH, "utf8");
    const wf = parseSimpleYaml(raw);
    const expectedGate =
      "inputs.dry_run == false && vars.ENABLE_MCP_REGISTRY_PUBLISH == 'true' && github.ref == 'refs/heads/main'";

    assert.equal(wf.permissions?.contents, "read");
    assert.equal(wf.permissions?.["id-token"], undefined);

    const validateJob = wf.jobs?.validate;
    assert.ok(validateJob, "validate job must exist");
    assert.equal(validateJob.permissions?.contents, "read");
    const validateCheckout = validateJob.steps?.find((s) =>
      String(s.uses ?? "").startsWith("actions/checkout@")
    );
    assert.ok(validateCheckout, "validate job must checkout repo");
    assert.equal(validateCheckout.with?.["persist-credentials"], false);
    assert.ok(
      validateJob.steps?.some(
        (s) => s.run && s.run.includes("node scripts/validate-mcp-registry.mjs")
      ),
      "validate job must run node scripts/validate-mcp-registry.mjs"
    );

    const publishJob = wf.jobs?.publish;
    assert.ok(publishJob, "publish job must exist");
    assert.equal(publishJob.if, expectedGate);
    assert.equal(publishJob.environment, "mcp-registry-publish");
    assert.equal(publishJob.permissions?.["id-token"], "write");
    assert.equal(publishJob.permissions?.contents, "read");
    const publishCheckout = publishJob.steps?.find((s) =>
      String(s.uses ?? "").startsWith("actions/checkout@")
    );
    assert.match(
      String(publishCheckout?.uses ?? ""),
      /^actions\/checkout@[a-f0-9]{40}$/
    );
    assert.equal(publishCheckout?.with?.["persist-credentials"], false);
    const publishSetupNode = publishJob.steps?.find((s) =>
      String(s.uses ?? "").startsWith("actions/setup-node@")
    );
    assert.match(
      String(publishSetupNode?.uses ?? ""),
      /^actions\/setup-node@[a-f0-9]{40}$/
    );
    assert.ok(
      publishJob.steps?.some((s) =>
        String(s.run ?? "").includes("--require-mcp-name")
      ),
      "publish job must enforce --require-mcp-name"
    );

    const publishStep = publishJob.steps?.find(
      (s) =>
        String(s.run ?? "").includes("MCP_PUBLISHER_BIN") &&
        String(s.run ?? "").includes("publish server.json")
    );
    assert.ok(publishStep, "live publish step must exist");
    assert.equal(publishStep.if, expectedGate);

    const cleanupStep = publishJob.steps?.find((s) =>
      String(s.name ?? "").includes("Clean up")
    );
    assert.ok(cleanupStep, "cleanup step must exist");
    assert.equal(cleanupStep.if, "always()");
    assert.ok(String(cleanupStep.run ?? "").includes(".mcp_publisher_token"));
    assert.ok(
      String(cleanupStep.run ?? "").includes(".config/mcp-publisher/token.json")
    );

    assert.ok(!raw.includes("releases/latest"), "must pin mcp-publisher version");
    assert.ok(raw.includes("sha256sum -c"), "must verify SHA-256 checksum");
    assert.ok(
      raw.includes("login github-oidc"),
      "must support GitHub OIDC authentication"
    );
    assert.ok(
      raw.includes("login dns --domain dos.ai"),
      "must support DNS authentication for ai.dos/law"
    );
    assert.ok(
      !raw.includes("pull_request_target"),
      "must never use pull_request_target"
    );
  });
});

describe("bilingual MCP Registry docs (docs/mcp-registry.md & docs/vi/mcp-registry.md)", () => {
  it("keeps EN/VI switchers, dual namespace guidance, protected environment name, and zero secret/retired-host leaks", () => {
    const en = readFileSync(join(REPO_ROOT, "docs/mcp-registry.md"), "utf8");
    const vi = readFileSync(join(REPO_ROOT, "docs/vi/mcp-registry.md"), "utf8");

    assert.ok(en.includes("[Tiếng Việt](./vi/mcp-registry.md)"));
    assert.ok(vi.includes("[English](../mcp-registry.md)"));

    for (const [label, content] of [
      ["docs/mcp-registry.md", en],
      ["docs/vi/mcp-registry.md", vi],
    ]) {
      assert.ok(content.includes("ai.dos/law"), `${label} missing ai.dos/law`);
      assert.ok(
        content.includes("io.github.DOS/luat"),
        `${label} missing io.github.DOS/luat`
      );
      assert.ok(
        content.includes("ENABLE_MCP_REGISTRY_PUBLISH"),
        `${label} missing ENABLE_MCP_REGISTRY_PUBLISH`
      );
      assert.ok(
        content.includes("mcp-registry-publish"),
        `${label} missing protected environment name mcp-registry-publish`
      );
      assert.ok(
        !/dos_sk_[A-Za-z0-9]{20,}/.test(content),
        `${label} leaked secret pattern`
      );
      assert.ok(
        !/\blaw\.dos\.ai\b/i.test(content),
        `${label} referenced retired host law.dos.ai`
      );
    }
  });
});
