import { describe, it } from "node:test";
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
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CANONICAL_BASE_URL,
  CANONICAL_MCP_URL,
  CANONICAL_REST_ENDPOINTS,
  CLI_SUBCOMMANDS,
  REPO_ROOT,
  SDK_SPECS,
  WEBHOOK_HEADERS,
  auditSdkContractMatrix,
  formatSdkMatrixMarkdown,
} from "../scripts/verify-sdk-contract-matrix.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = resolve(__dirname, "../scripts/verify-sdk-contract-matrix.mjs");

function runCli(args = [], envOverrides = {}) {
  const env = { ...process.env };
  delete env.GITHUB_STEP_SUMMARY;
  Object.assign(env, envOverrides);
  return spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd: REPO_ROOT,
    env,
    encoding: "utf8",
  });
}

function writeFileEnsuringDir(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, "utf8");
}

function buildSyntheticValidRepo(rootDir) {
  // 1. Minimal valid docs/openapi-v1.yaml
  const openApiLines = [
    "openapi: 3.1.0",
    "servers:",
    `  - url: ${CANONICAL_BASE_URL}`,
    "paths:",
    ...CANONICAL_REST_ENDPOINTS.map((ep) => `  ${ep}:\n    get:\n      summary: ok`),
  ];
  writeFileEnsuringDir(
    join(rootDir, "docs/openapi-v1.yaml"),
    `${openApiLines.join("\n")}\n`
  );

  // 2. Minimal valid mcp/tools.json
  const syntheticTools = ["search_laws", "get_article", "check_business_risk"];
  writeFileEnsuringDir(
    join(rootDir, "mcp/tools.json"),
    JSON.stringify(
      {
        protocolVersion: "2025-03-26",
        transport: "streamable-http",
        endpoint: CANONICAL_MCP_URL,
        tools: syntheticTools.map((name) => ({ name })),
      },
      null,
      2
    )
  );

  // 3. Synthetic 7 SDKs & 7 CLIs
  const catalogConstBySdk = {
    typescript: "export const CATALOG_QUERY_MAX_LENGTH = 160;",
    python: "CATALOG_QUERY_MAX_LENGTH = 160",
    go: "const CatalogQueryMaxLength = 160",
    php: "public const CATALOG_QUERY_MAX_LENGTH = 160;",
    dotnet: "public const int CatalogQueryMaxLength = 160;",
    java: "public static final int CATALOG_QUERY_MAX_LENGTH = 160;",
    rust: "pub const CATALOG_QUERY_MAX_LENGTH: usize = 160;",
  };

  const mainSourceFileBySdk = {
    typescript: "sdks/typescript/src/client.ts",
    python: "sdks/python/src/dos_law/client.py",
    go: "sdks/go/client.go",
    php: "sdks/php/src/DosLawClient.php",
    dotnet: "sdks/dotnet/src/Dos.Law/DosLawClient.cs",
    java: "sdks/java/src/main/java/ai/dos/law/DosLawClient.java",
    rust: "sdks/rust/src/client.rs",
  };

  const cliSourceFileBySdk = {
    typescript: "sdks/typescript/src/cli.ts",
    python: "sdks/python/src/dos_law/cli.py",
    go: "sdks/go/cmd/dos-law-check/main.go",
    php: "sdks/php/src/Cli.php",
    dotnet: "sdks/dotnet/src/Dos.Law.Cli/Program.cs",
    java: "sdks/java/src/main/java/ai/dos/law/DosLawCheckCli.java",
    rust: "sdks/rust/src/bin/dos-law-check.rs",
  };

  for (const spec of SDK_SPECS) {
    const coreLines = [
      `// Synthetic SDK ${spec.id}`,
      `BASE_URL = "${CANONICAL_BASE_URL}"`,
      `MCP_URL = "${CANONICAL_MCP_URL}"`,
      ...CANONICAL_REST_ENDPOINTS.map((ep) => `PATH_${ep.replace(/[^a-z]/gi, "_")} = "${ep}"`),
      `RPC_LIST = "tools/list"`,
      `RPC_CALL = "tools/call"`,
      ...syntheticTools.map((t) => `TOOL_${t} = "${t}"`),
      catalogConstBySdk[spec.id],
      `degraded = false`,
      `function ${spec.vbhnHelperSymbol}() { return "vbhn"; }`,
      `HMAC_ALG = "hmac-sha256"`,
      ...WEBHOOK_HEADERS.map((h) => `HEADER = "${h}"`),
    ];
    writeFileEnsuringDir(
      join(rootDir, mainSourceFileBySdk[spec.id]),
      `${coreLines.join("\n")}\n`
    );

    const cliLines = [
      `// Synthetic CLI for ${spec.id}`,
      ...CLI_SUBCOMMANDS.map((cmd) => `CMD = "${cmd}"`),
      `WARNING = "Warning: catalog response is degraded (partial/fallback results; Cache-Control: no-store)."`,
    ];
    writeFileEnsuringDir(
      join(rootDir, cliSourceFileBySdk[spec.id]),
      `${cliLines.join("\n")}\n`
    );

    if (spec.id === "php") {
      writeFileEnsuringDir(
        join(rootDir, "sdks/php/bin/dos-law-check"),
        "#!/usr/bin/env php\n<?php\n"
      );
    }
  }
}

describe("7-SDK & 7-CLI E2E Contract Matrix Auditor", () => {
  it("passes 100% across all 7 Official SDKs & 7 CLIs on the live repository", () => {
    const report = auditSdkContractMatrix(REPO_ROOT);

    assert.equal(report.ok, true, `Expected live repo audit to pass, failures: ${JSON.stringify(report.sdks.flatMap((s) => s.failures))}`);
    assert.equal(report.specs.ok, true);
    assert.equal(report.summary.sdksPassing, 7);
    assert.equal(report.summary.sdksTotal, 7);
    assert.equal(report.summary.clisPassing, 7);
    assert.equal(report.summary.clisTotal, 7);
    const expectedMcpToolCount = JSON.parse(
      readFileSync(join(REPO_ROOT, "mcp/tools.json"), "utf8")
    ).tools.length;
    assert.ok(expectedMcpToolCount > 0);
    assert.equal(report.summary.canonicalRestEndpoints, 15);
    assert.equal(report.summary.canonicalMcpTools, expectedMcpToolCount);

    const ids = report.sdks.map((s) => s.id);
    assert.deepEqual(ids, ["typescript", "python", "go", "php", "dotnet", "java", "rust"]);

    for (const sdk of report.sdks) {
      assert.equal(sdk.ok, true, `${sdk.id} failed: ${sdk.failures.join("; ")}`);
      assert.equal(sdk.checks.rest.covered, 15);
      assert.equal(sdk.checks.mcp.covered, expectedMcpToolCount);
      assert.equal(sdk.checks.catalog.ok, true);
      assert.equal(sdk.checks.vbhn.ok, true);
      assert.equal(sdk.checks.webhook.ok, true);
      assert.equal(sdk.checks.baseUrl.ok, true);
      assert.equal(sdk.checks.retiredHost.ok, true);
      assert.equal(sdk.checks.cli.ok, true);
      assert.equal(sdk.checks.cli.subcommandsCovered, 5);
      assert.equal(sdk.checks.cli.hasDegradedWarning, true);
    }
  });

  it("exits 0 via CLI --check on the live repository", () => {
    const res = runCli(["--check"]);
    assert.equal(res.status, 0, `stderr: ${res.stderr}\nstdout: ${res.stdout}`);
    assert.match(res.stdout, /7\/7/);
    assert.match(res.stdout, /PASS/);
  });

  it("supports --json, --markdown, and GITHUB_STEP_SUMMARY output", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "dos-luat-sdk-matrix-summary-"));
    try {
      const summaryFile = join(tmpDir, "step-summary.md");

      const jsonRes = runCli(["--check", "--json"], {
        GITHUB_STEP_SUMMARY: summaryFile,
      });
      assert.equal(jsonRes.status, 0, `stderr: ${jsonRes.stderr}`);
      const parsed = JSON.parse(jsonRes.stdout);
      assert.equal(parsed.ok, true);
      assert.equal(parsed.summary.sdksPassing, 7);
      assert.equal(parsed.summary.clisPassing, 7);

      const summaryContent = readFileSync(summaryFile, "utf8");
      assert.match(summaryContent, /## DOS\/Luat 7-SDK & 7-CLI E2E Contract Matrix \(PASS\)/);
      assert.match(summaryContent, /\| TypeScript \(`typescript`\) \| 15\/15 \(PASS\)/);
      assert.match(summaryContent, /\| Rust \(`rust`\) \| 15\/15 \(PASS\)/);

      const mdRes = runCli(["--check", "--markdown"]);
      assert.equal(mdRes.status, 0, `stderr: ${mdRes.stderr}`);
      assert.equal(mdRes.stdout, formatSdkMatrixMarkdown(parsed));
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rejects invalid CLI options with exit code 2 and supports --help", () => {
    const helpRes = runCli(["--help"]);
    assert.equal(helpRes.status, 0);
    assert.match(helpRes.stdout, /--check/);
    assert.match(helpRes.stdout, /--repo-root/);

    const conflictRes = runCli(["--json", "--markdown"]);
    assert.equal(conflictRes.status, 2);
    assert.match(conflictRes.stderr, /cannot be used together/i);

    const unknownRes = runCli(["--unknown-flag"]);
    assert.equal(unknownRes.status, 2);
    assert.match(unknownRes.stderr, /Unknown argument/i);
  });

  it("detects missing REST endpoint in a synthetic temp-dir repository", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "dos-luat-sdk-matrix-rest-"));
    try {
      buildSyntheticValidRepo(tmpDir);

      // Baseline synthetic repo passes
      const passRes = runCli(["--check", "--repo-root", tmpDir]);
      assert.equal(passRes.status, 0, `Baseline failed:\n${passRes.stdout}\n${passRes.stderr}`);

      // Remove /risk/invoice-check from Go SDK
      const goClientPath = join(tmpDir, "sdks/go/client.go");
      const content = readFileSync(goClientPath, "utf8").replaceAll("/risk/invoice-check", "/removed");
      writeFileSync(goClientPath, content, "utf8");

      const failRes = runCli(["--check", "--json", "--repo-root", tmpDir]);
      assert.equal(failRes.status, 1);
      const report = JSON.parse(failRes.stdout);
      assert.equal(report.ok, false);
      assert.equal(report.summary.sdksPassing, 6);

      const goSdk = report.sdks.find((s) => s.id === "go");
      assert.equal(goSdk.ok, false);
      assert.equal(goSdk.checks.rest.ok, false);
      assert.deepEqual(goSdk.checks.rest.missing, ["/risk/invoice-check"]);
      assert.ok(goSdk.failures.some((f) => f.includes("/risk/invoice-check")));
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("detects missing CLI subcommand and degraded warning in a synthetic temp-dir repository", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "dos-luat-sdk-matrix-cli-"));
    try {
      buildSyntheticValidRepo(tmpDir);

      // Remove "catalog" subcommand from Java CLI
      const javaCliPath = join(tmpDir, "sdks/java/src/main/java/ai/dos/law/DosLawCheckCli.java");
      const javaContent = readFileSync(javaCliPath, "utf8")
        .replace('CMD = "catalog"', 'CMD = "other"');
      writeFileSync(javaCliPath, javaContent, "utf8");

      // Remove degraded warning from Rust CLI
      const rustCliPath = join(tmpDir, "sdks/rust/src/bin/dos-law-check.rs");
      const rustContent = readFileSync(rustCliPath, "utf8")
        .replace(/Warning: catalog response is degraded[^\n]*/, "ok");
      writeFileSync(rustCliPath, rustContent, "utf8");

      const failRes = runCli(["--check", "--json", `--repo-root=${tmpDir}`]);
      assert.equal(failRes.status, 1);
      const report = JSON.parse(failRes.stdout);
      assert.equal(report.ok, false);
      assert.equal(report.summary.clisPassing, 5);

      const javaSdk = report.sdks.find((s) => s.id === "java");
      assert.equal(javaSdk.ok, false);
      assert.equal(javaSdk.checks.cli.ok, false);
      assert.deepEqual(javaSdk.checks.cli.missingSubcommands, ["catalog"]);

      const rustSdk = report.sdks.find((s) => s.id === "rust");
      assert.equal(rustSdk.ok, false);
      assert.equal(rustSdk.checks.cli.ok, false);
      assert.equal(rustSdk.checks.cli.hasDegradedWarning, false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("detects retired law.dos.ai host in a synthetic temp-dir repository", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "dos-luat-sdk-matrix-host-"));
    try {
      buildSyntheticValidRepo(tmpDir);

      writeFileEnsuringDir(
        join(tmpDir, "sdks/php/README.md"),
        "Legacy endpoint: https://law.dos.ai/v1/search\n"
      );

      const failRes = runCli(["--check", "--json", "--repo-root", tmpDir]);
      assert.equal(failRes.status, 1);
      const report = JSON.parse(failRes.stdout);
      assert.equal(report.ok, false);

      const phpSdk = report.sdks.find((s) => s.id === "php");
      assert.equal(phpSdk.ok, false);
      assert.equal(phpSdk.checks.retiredHost.ok, false);
      assert.deepEqual(phpSdk.checks.retiredHost.matches, ["sdks/php/README.md"]);
      assert.ok(phpSdk.failures.some((f) => f.includes("law.dos.ai")));

      const md = formatSdkMatrixMarkdown(report);
      assert.match(md, /### Failures/);
      assert.match(md, /PHP \(`php`\)/);
      assert.match(md, /sdks\/php\/README\.md/);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
