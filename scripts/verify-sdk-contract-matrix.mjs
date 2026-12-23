#!/usr/bin/env node
/**
 * 7-SDK & 7-CLI E2E Contract Matrix Auditor for DOS/Luat.
 *
 * Audits all 7 Official SDKs (TypeScript, Python, Go, PHP, .NET, Java, Rust)
 * and their `dos-law-check` CLIs against `docs/openapi-v1.yaml` and
 * `mcp/tools.json`.
 *
 * Pure Node.js 22+ standard library ESM (zero external dependencies).
 */

import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

export const CANONICAL_BASE_URL = "https://api.dos.ai/v1/law";
export const CANONICAL_MCP_URL = "https://api.dos.ai/mcp/law";
export const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;

export const CANONICAL_REST_ENDPOINTS = Object.freeze([
  "/search",
  "/catalog",
  "/as-of",
  "/case-law",
  "/templates",
  "/hs-codes",
  "/hs-codes/calculate",
  "/procedures",
  "/compliance/impact",
  "/risk/lookup",
  "/risk/invoice-check",
  "/risk/watchlist",
  "/risk/corrections",
  "/watch/subscriptions",
  "/annotations",
  "/entitlements",
]);

export const WEBHOOK_HEADERS = Object.freeze([
  "X-DOS-Legal-Timestamp",
  "X-DOS-Legal-Delivery-Id",
  "X-DOS-Legal-Signature",
]);

export const CLI_SUBCOMMANDS = Object.freeze([
  "doctor",
  "mcp-test",
  "templates",
  "catalog",
  "hs",
  "procedures",
]);

export const SDK_SPECS = Object.freeze([
  {
    id: "typescript",
    label: "TypeScript",
    rootDir: "sdks/typescript",
    sourcePaths: ["sdks/typescript/src"],
    cliEntrypoints: ["sdks/typescript/src/cli.ts"],
    cliScanPaths: [
      "sdks/typescript/src/cli.ts",
      "sdks/typescript/src/cli-hs.ts",
      "sdks/typescript/src/cli-procedures.ts",
      "sdks/typescript/src/cli-query.ts",
      "sdks/typescript/src/cli-templates.ts",
      "sdks/typescript/src/doctor.ts",
      "sdks/typescript/src/mcp-test.ts",
    ],
    vbhnHelperSymbol: "isConsolidatedLegalDocRef",
    catalogMaxLenRe: /\bCATALOG_QUERY_MAX_LENGTH\s*=\s*160\b/,
  },
  {
    id: "python",
    label: "Python",
    rootDir: "sdks/python",
    sourcePaths: ["sdks/python/src/dos_law"],
    cliEntrypoints: ["sdks/python/src/dos_law/cli.py"],
    cliScanPaths: [
      "sdks/python/src/dos_law/cli.py",
      "sdks/python/src/dos_law/mcp_test.py",
    ],
    vbhnHelperSymbol: "is_consolidated_legal_doc_ref",
    catalogMaxLenRe: /\bCATALOG_QUERY_MAX_LENGTH\s*=\s*160\b/,
  },
  {
    id: "go",
    label: "Go",
    rootDir: "sdks/go",
    sourcePaths: ["sdks/go"],
    cliEntrypoints: ["sdks/go/cmd/dos-law-check", "sdks/go/cmd/dos-law-check/main.go"],
    cliScanPaths: ["sdks/go/cmd/dos-law-check"],
    vbhnHelperSymbol: "IsConsolidatedLegalDocRef",
    catalogMaxLenRe: /\bCatalogQueryMaxLength\s*=\s*160\b/,
  },
  {
    id: "php",
    label: "PHP",
    rootDir: "sdks/php",
    sourcePaths: ["sdks/php/src", "sdks/php/bin/dos-law-check"],
    cliEntrypoints: ["sdks/php/src/Cli.php", "sdks/php/bin/dos-law-check"],
    cliScanPaths: ["sdks/php/src/Cli.php", "sdks/php/bin/dos-law-check"],
    vbhnHelperSymbol: "isConsolidatedLegalDocRef",
    catalogMaxLenRe: /\bCATALOG_QUERY_MAX_LENGTH\s*=\s*160\b/,
  },
  {
    id: "dotnet",
    label: ".NET",
    rootDir: "sdks/dotnet",
    sourcePaths: ["sdks/dotnet/src/Dos.Law", "sdks/dotnet/src/Dos.Law.Cli"],
    cliEntrypoints: ["sdks/dotnet/src/Dos.Law.Cli", "sdks/dotnet/src/Dos.Law.Cli/Program.cs"],
    cliScanPaths: ["sdks/dotnet/src/Dos.Law.Cli"],
    vbhnHelperSymbol: "IsConsolidatedLegalDocRef",
    catalogMaxLenRe: /\bCatalogQueryMaxLength\s*=\s*160\b/,
  },
  {
    id: "java",
    label: "Java",
    rootDir: "sdks/java",
    sourcePaths: ["sdks/java/src/main/java"],
    cliEntrypoints: ["sdks/java/src/main/java/ai/dos/law/DosLawCheckCli.java"],
    cliScanPaths: ["sdks/java/src/main/java/ai/dos/law/DosLawCheckCli.java"],
    vbhnHelperSymbol: "isConsolidatedLegalDocRef",
    catalogMaxLenRe: /\bCATALOG_QUERY_MAX_LENGTH\s*=\s*160\b/,
  },
  {
    id: "rust",
    label: "Rust",
    rootDir: "sdks/rust",
    sourcePaths: ["sdks/rust/src"],
    cliEntrypoints: ["sdks/rust/src/bin/dos-law-check.rs"],
    cliScanPaths: ["sdks/rust/src/bin/dos-law-check.rs"],
    vbhnHelperSymbol: "is_consolidated_legal_doc_ref",
    catalogMaxLenRe: /\bCATALOG_QUERY_MAX_LENGTH\s*:\s*usize\s*=\s*160\b/,
  },
]);

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "target",
  "obj",
  "__pycache__",
  ".venv",
  "venv",
  "vendor",
  ".pytest_cache",
]);

const EXCLUDED_SOURCE_DIRS = new Set([
  "test",
  "tests",
  "conformance",
]);

const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".ico",
  ".webp",
  ".pdf",
  ".docx",
  ".zip",
  ".gz",
  ".tar",
  ".jar",
  ".class",
  ".dll",
  ".exe",
  ".so",
  ".dylib",
  ".wasm",
  ".bin",
]);

const CODE_EXTENSIONS = new Set([
  ".ts",
  ".mts",
  ".js",
  ".mjs",
  ".py",
  ".go",
  ".php",
  ".cs",
  ".java",
  ".rs",
]);

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isTestFileName(name) {
  return (
    /(_test\.(go|py|php)|\.(test|spec)\.(ts|mts|js|mjs)|Tests?\.(java|cs))$/.test(name) ||
    name.startsWith("test_")
  );
}

function isCodeFile(absPath) {
  const ext = extname(absPath).toLowerCase();
  if (CODE_EXTENSIONS.has(ext)) return true;
  // Extensionless executable scripts like `sdks/php/bin/dos-law-check`
  return ext === "" && absPath.endsWith("dos-law-check");
}

function collectFiles(absPath, { excludeTests = false, includeAllText = false } = {}) {
  if (!existsSync(absPath)) return [];
  const stat = statSync(absPath);
  if (stat.isFile()) {
    const ext = extname(absPath).toLowerCase();
    if (BINARY_EXTENSIONS.has(ext)) return [];
    if (!includeAllText && !isCodeFile(absPath)) return [];
    return [absPath];
  }
  if (!stat.isDirectory()) return [];

  const results = [];
  const entries = readdirSync(absPath, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  const parentBase = absPath.split(/[\\/]/).pop();
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    if (excludeTests && EXCLUDED_SOURCE_DIRS.has(entry.name)) continue;
    const child = join(absPath, entry.name);
    if (entry.isDirectory()) {
      // Skip .NET build artifacts under bin/Debug or bin/Release
      if (parentBase === "bin" && (entry.name === "Debug" || entry.name === "Release")) continue;
      results.push(...collectFiles(child, { excludeTests, includeAllText }));
    } else if (entry.isFile()) {
      if (excludeTests && isTestFileName(entry.name)) continue;
      const ext = extname(entry.name).toLowerCase();
      if (BINARY_EXTENSIONS.has(ext)) continue;
      if (!includeAllText && (!isCodeFile(child) || entry.name === "conformance.rs")) continue;
      results.push(child);
    }
  }
  return results;
}

function readFilesConcatenated(repoRoot, relPaths, options) {
  const seen = new Set();
  const files = [];
  for (const rel of relPaths) {
    const abs = resolve(repoRoot, rel);
    for (const file of collectFiles(abs, options)) {
      if (!seen.has(file)) {
        seen.add(file);
        files.push(file);
      }
    }
  }
  const chunks = [];
  for (const file of files) {
    chunks.push(readFileSync(file, "utf8"));
  }
  return {
    files: files.map((f) => relative(repoRoot, f).replace(/\\/g, "/")),
    content: chunks.join("\n"),
  };
}

function parseOpenApiPaths(openApiText) {
  const paths = new Set();
  const lines = openApiText.split(/\r?\n/);
  let inPaths = false;
  for (const line of lines) {
    if (/^paths:\s*$/.test(line)) {
      inPaths = true;
      continue;
    }
    if (inPaths && /^[A-Za-z0-9_-]+:\s*/.test(line)) {
      inPaths = false;
      continue;
    }
    if (inPaths) {
      const m = line.match(/^  ["']?(\/[^\s:"']+)["']?:\s*(?:#.*)?$/);
      if (m) paths.add(m[1]);
    }
  }
  return paths;
}

function inspectSpecs(repoRoot) {
  const errors = [];
  const openApiPath = resolve(repoRoot, "docs/openapi-v1.yaml");
  const mcpToolsPath = resolve(repoRoot, "mcp/tools.json");

  let openApiPaths = new Set();
  let missingOpenApiEndpoints = [...CANONICAL_REST_ENDPOINTS];
  if (!existsSync(openApiPath)) {
    errors.push("Missing docs/openapi-v1.yaml");
  } else {
    const text = readFileSync(openApiPath, "utf8");
    openApiPaths = parseOpenApiPaths(text);
    missingOpenApiEndpoints = CANONICAL_REST_ENDPOINTS.filter((ep) => !openApiPaths.has(ep));
    if (missingOpenApiEndpoints.length > 0) {
      errors.push(
        `docs/openapi-v1.yaml missing canonical REST paths: ${missingOpenApiEndpoints.join(", ")}`
      );
    }
    if (!text.includes(CANONICAL_BASE_URL)) {
      errors.push(`docs/openapi-v1.yaml missing canonical server URL: ${CANONICAL_BASE_URL}`);
    }
  }

  let mcpToolNames = [];
  let mcpEndpoint = null;
  if (!existsSync(mcpToolsPath)) {
    errors.push("Missing mcp/tools.json");
  } else {
    try {
      const manifest = JSON.parse(readFileSync(mcpToolsPath, "utf8"));
      mcpEndpoint = typeof manifest.endpoint === "string" ? manifest.endpoint : null;
      if (Array.isArray(manifest.tools)) {
        mcpToolNames = manifest.tools
          .map((t) => (t && typeof t.name === "string" ? t.name : null))
          .filter(Boolean);
      }
      if (mcpToolNames.length === 0) {
        errors.push("mcp/tools.json declares zero tools");
      }
      if (mcpEndpoint !== CANONICAL_MCP_URL) {
        errors.push(
          `mcp/tools.json endpoint mismatch: expected ${CANONICAL_MCP_URL}, got ${mcpEndpoint ?? "(missing)"}`
        );
      }
    } catch (err) {
      errors.push(`Invalid JSON in mcp/tools.json: ${err.message}`);
    }
  }

  return {
    ok: errors.length === 0,
    openApiPathCount: openApiPaths.size,
    canonicalRestCount: CANONICAL_REST_ENDPOINTS.length,
    missingOpenApiEndpoints,
    mcpEndpoint,
    mcpToolNames,
    errors,
  };
}

function hasEndpointPath(sourceText, endpoint) {
  const re = new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(endpoint)}(?![A-Za-z0-9_-])`);
  return re.test(sourceText);
}

function hasCliSubcommand(cliText, subcommand) {
  const re = new RegExp(`["'\`]${escapeRegExp(subcommand)}["'\`]`);
  return re.test(cliText);
}

function auditSingleSdk(repoRoot, spec, mcpToolNames) {
  const failures = [];
  const rootAbs = resolve(repoRoot, spec.rootDir);
  const rootExists = existsSync(rootAbs);
  if (!rootExists) {
    failures.push(`SDK directory missing: ${spec.rootDir}`);
  }

  const { files: sourceFiles, content: sourceText } = readFilesConcatenated(
    repoRoot,
    spec.sourcePaths,
    { excludeTests: true }
  );

  // 1. Canonical REST endpoints
  const missingEndpoints = CANONICAL_REST_ENDPOINTS.filter(
    (ep) => !hasEndpointPath(sourceText, ep)
  );
  if (missingEndpoints.length > 0) {
    failures.push(`Missing canonical REST endpoints: ${missingEndpoints.join(", ")}`);
  }

  // 2. MCP tools parity against mcp/tools.json
  const hasMcpUrl = sourceText.includes(CANONICAL_MCP_URL);
  const hasToolsList = sourceText.includes("tools/list");
  const hasToolsCall = sourceText.includes("tools/call");
  const missingMcpTools = mcpToolNames.filter(
    (tool) => !new RegExp(`\\b${escapeRegExp(tool)}\\b`).test(sourceText)
  );
  if (mcpToolNames.length === 0) {
    failures.push("Cannot verify MCP tool parity because mcp/tools.json declared zero tools");
  }
  if (!hasMcpUrl) {
    failures.push(`Missing canonical MCP endpoint URL: ${CANONICAL_MCP_URL}`);
  }
  if (!hasToolsList || !hasToolsCall) {
    const missingRpc = [
      !hasToolsList ? "tools/list" : null,
      !hasToolsCall ? "tools/call" : null,
    ].filter(Boolean);
    failures.push(`Missing MCP JSON-RPC methods: ${missingRpc.join(", ")}`);
  }
  if (missingMcpTools.length > 0) {
    failures.push(`Missing canonical MCP tools: ${missingMcpTools.join(", ")}`);
  }

  // 3. Catalog q (160) validation & degraded support
  const hasCatalogMaxLen = spec.catalogMaxLenRe.test(sourceText);
  const hasDegraded = /\bdegraded\b/i.test(sourceText);
  const catalogParityOk = hasCatalogMaxLen && hasDegraded;
  if (!hasCatalogMaxLen) {
    failures.push("Missing catalog q max-length (160) constant/validation");
  }
  if (!hasDegraded) {
    failures.push("Missing catalog degraded flag support");
  }

  // 4. VBHN editorial reference helper
  const vbhnRe = new RegExp(`\\b${escapeRegExp(spec.vbhnHelperSymbol)}\\b`);
  const hasVbhnHelper = vbhnRe.test(sourceText) && /\bvbhn\b/i.test(sourceText);
  if (!hasVbhnHelper) {
    failures.push(`Missing VBHN editorial reference helper (${spec.vbhnHelperSymbol})`);
  }

  // 5. HMAC-SHA256 webhook verification & canonical headers
  const hasHmacSha256 =
    /hmac/i.test(sourceText) && /sha-?256/i.test(sourceText);
  const missingWebhookHeaders = WEBHOOK_HEADERS.filter(
    (header) => !new RegExp(escapeRegExp(header), "i").test(sourceText)
  );
  const webhookOk = hasHmacSha256 && missingWebhookHeaders.length === 0;
  if (!hasHmacSha256) {
    failures.push("Missing HMAC-SHA256 webhook verification implementation");
  }
  if (missingWebhookHeaders.length > 0) {
    failures.push(`Missing webhook header constants: ${missingWebhookHeaders.join(", ")}`);
  }

  // 6. Canonical base URL
  const hasCanonicalBaseUrl = sourceText.includes(CANONICAL_BASE_URL);
  if (!hasCanonicalBaseUrl) {
    failures.push(`Missing canonical base URL: ${CANONICAL_BASE_URL}`);
  }

  // 7. Zero retired law.dos.ai across entire SDK tree
  const allSdkFiles = collectFiles(rootAbs, { excludeTests: false, includeAllText: true });
  const retiredHostFiles = [];
  for (const file of allSdkFiles) {
    const content = readFileSync(file, "utf8");
    if (RETIRED_HOST_RE.test(content)) {
      retiredHostFiles.push(relative(repoRoot, file).replace(/\\/g, "/"));
    }
  }
  const zeroRetiredHost = retiredHostFiles.length === 0;
  if (!zeroRetiredHost) {
    failures.push(`Found retired law.dos.ai host in: ${retiredHostFiles.join(", ")}`);
  }

  // 8. dos-law-check CLI parity
  const missingCliEntrypoints = spec.cliEntrypoints.filter(
    (rel) => !existsSync(resolve(repoRoot, rel))
  );
  const { files: cliFiles, content: cliText } = readFilesConcatenated(
    repoRoot,
    spec.cliScanPaths,
    { excludeTests: true }
  );
  const missingCliSubcommands = CLI_SUBCOMMANDS.filter(
    (sub) => !hasCliSubcommand(cliText, sub)
  );
  const hasCliDegradedWarning = /Warning:\s*catalog response is degraded/i.test(cliText);

  if (missingCliEntrypoints.length > 0) {
    failures.push(`Missing CLI entrypoints: ${missingCliEntrypoints.join(", ")}`);
  }
  if (missingCliSubcommands.length > 0) {
    failures.push(`Missing CLI subcommands: ${missingCliSubcommands.join(", ")}`);
  }
  if (!hasCliDegradedWarning) {
    failures.push("Missing CLI degraded warning handling");
  }

  const cliOk =
    missingCliEntrypoints.length === 0 &&
    missingCliSubcommands.length === 0 &&
    hasCliDegradedWarning;

  const restOk = missingEndpoints.length === 0;
  const mcpOk =
    mcpToolNames.length > 0 &&
    hasMcpUrl &&
    hasToolsList &&
    hasToolsCall &&
    missingMcpTools.length === 0;

  return {
    id: spec.id,
    label: spec.label,
    rootDir: spec.rootDir,
    ok: failures.length === 0,
    sourceFileCount: sourceFiles.length,
    checks: {
      rest: {
        ok: restOk,
        covered: CANONICAL_REST_ENDPOINTS.length - missingEndpoints.length,
        total: CANONICAL_REST_ENDPOINTS.length,
        missing: missingEndpoints,
      },
      mcp: {
        ok: mcpOk,
        covered: mcpToolNames.length - missingMcpTools.length,
        total: mcpToolNames.length,
        hasMcpUrl,
        hasToolsList,
        hasToolsCall,
        missing: missingMcpTools,
      },
      catalog: {
        ok: catalogParityOk,
        hasMaxLength160: hasCatalogMaxLen,
        hasDegraded,
      },
      vbhn: {
        ok: hasVbhnHelper,
        symbol: spec.vbhnHelperSymbol,
      },
      webhook: {
        ok: webhookOk,
        hasHmacSha256,
        missingHeaders: missingWebhookHeaders,
      },
      baseUrl: {
        ok: hasCanonicalBaseUrl,
        expected: CANONICAL_BASE_URL,
      },
      retiredHost: {
        ok: zeroRetiredHost,
        matches: retiredHostFiles,
      },
      cli: {
        ok: cliOk,
        entrypoints: spec.cliEntrypoints,
        scannedFiles: cliFiles,
        missingEntrypoints: missingCliEntrypoints,
        subcommandsCovered: CLI_SUBCOMMANDS.length - missingCliSubcommands.length,
        subcommandsTotal: CLI_SUBCOMMANDS.length,
        missingSubcommands: missingCliSubcommands,
        hasDegradedWarning: hasCliDegradedWarning,
      },
    },
    failures,
  };
}

/**
 * Audit all 7 Official SDKs and 7 `dos-law-check` CLIs against
 * `docs/openapi-v1.yaml` and `mcp/tools.json`.
 */
export function auditSdkContractMatrix(repoRoot = REPO_ROOT) {
  const resolvedRoot = resolve(repoRoot);
  const specs = inspectSpecs(resolvedRoot);
  const sdks = SDK_SPECS.map((spec) =>
    auditSingleSdk(resolvedRoot, spec, specs.mcpToolNames)
  );

  const passingSdks = sdks.filter((s) => s.ok).length;
  const passingClis = sdks.filter((s) => s.checks.cli.ok).length;
  const totalSdks = sdks.length;
  const ok = specs.ok && passingSdks === totalSdks && passingClis === totalSdks;

  return {
    ok,
    repoRoot: resolvedRoot,
    summary: {
      sdksPassing: passingSdks,
      sdksTotal: totalSdks,
      clisPassing: passingClis,
      clisTotal: totalSdks,
      canonicalRestEndpoints: CANONICAL_REST_ENDPOINTS.length,
      canonicalMcpTools: specs.mcpToolNames.length,
      cliSubcommands: CLI_SUBCOMMANDS.length,
    },
    specs,
    sdks,
  };
}

/**
 * Format an audit report as a GitHub-flavored Markdown contract matrix.
 */
export function formatSdkMatrixMarkdown(report) {
  const statusIcon = (ok) => (ok ? "PASS" : "FAIL");
  const lines = [
    `## DOS/Luat 7-SDK & 7-CLI E2E Contract Matrix (${report.ok ? "PASS" : "FAIL"})`,
    "",
    `- **SDKs Passing:** ${report.summary.sdksPassing}/${report.summary.sdksTotal}`,
    `- **CLIs Passing (\`dos-law-check\`):** ${report.summary.clisPassing}/${report.summary.clisTotal}`,
    `- **Canonical REST Endpoints:** ${report.summary.canonicalRestEndpoints} (\`docs/openapi-v1.yaml\`)`,
    `- **Canonical MCP Tools:** ${report.summary.canonicalMcpTools} (\`mcp/tools.json\`)`,
    `- **Canonical Base URL:** \`${CANONICAL_BASE_URL}\` (zero retired \`law.dos.ai\`)`,
    "",
    "| SDK | REST | MCP | Catalog (q=160 & degraded) | VBHN | Webhook HMAC | Base URL | Zero `law.dos.ai` | `dos-law-check` CLI | Overall |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];

  for (const sdk of report.sdks) {
    const c = sdk.checks;
    lines.push(
      `| ${sdk.label} (\`${sdk.id}\`) | ${c.rest.covered}/${c.rest.total} (${statusIcon(c.rest.ok)}) | ${c.mcp.covered}/${c.mcp.total} (${statusIcon(c.mcp.ok)}) | ${statusIcon(c.catalog.ok)} | ${statusIcon(c.vbhn.ok)} | ${statusIcon(c.webhook.ok)} | ${statusIcon(c.baseUrl.ok)} | ${statusIcon(c.retiredHost.ok)} | ${c.cli.subcommandsCovered}/${c.cli.subcommandsTotal} (${statusIcon(c.cli.ok)}) | **${statusIcon(sdk.ok)}** |`
    );
  }

  const allFailures = [];
  for (const err of report.specs.errors) {
    allFailures.push(`- **Specs:** ${err}`);
  }
  for (const sdk of report.sdks) {
    for (const failure of sdk.failures) {
      allFailures.push(`- **${sdk.label} (\`${sdk.id}\`):** ${failure}`);
    }
  }

  if (allFailures.length > 0) {
    lines.push("", "### Failures", "", ...allFailures);
  }

  return `${lines.join("\n")}\n`;
}

export function appendGithubStepSummary(
  report,
  summaryPath = process.env.GITHUB_STEP_SUMMARY
) {
  if (typeof summaryPath !== "string" || summaryPath.trim().length === 0) {
    return false;
  }
  appendFileSync(summaryPath, formatSdkMatrixMarkdown(report), "utf8");
  return true;
}

export const HELP_TEXT = `Usage: node scripts/verify-sdk-contract-matrix.mjs [options]

Audit all 7 Official DOS/Luat SDKs and 7 dos-law-check CLIs against
docs/openapi-v1.yaml and mcp/tools.json.

Options:
  --check              Exit 0 if 7/7 SDKs & 7/7 CLIs pass 100%, 1 otherwise
  --json               Emit machine-readable JSON report to stdout
  --markdown           Emit GitHub-flavored Markdown matrix to stdout
  --repo-root <dir>    Repository root directory to audit (default: repo root)
  --help, -h           Show this help message

Environment:
  GITHUB_STEP_SUMMARY  Optional file path to append the Markdown matrix summary`;

export function parseCliArgs(argv) {
  const opts = {
    check: false,
    json: false,
    markdown: false,
    repoRoot: REPO_ROOT,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
      continue;
    }
    if (arg === "--check") {
      opts.check = true;
      continue;
    }
    if (arg === "--json") {
      opts.json = true;
      continue;
    }
    if (arg === "--markdown") {
      opts.markdown = true;
      continue;
    }
    if (arg === "--repo-root") {
      const next = argv[++i];
      if (!next || next.startsWith("--")) {
        throw new Error("--repo-root requires a directory path");
      }
      opts.repoRoot = resolve(next);
      continue;
    }
    if (arg.startsWith("--repo-root=")) {
      const value = arg.slice("--repo-root=".length).trim();
      if (!value) {
        throw new Error("--repo-root requires a non-empty directory path");
      }
      opts.repoRoot = resolve(value);
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  if (opts.json && opts.markdown) {
    throw new Error("--json and --markdown cannot be used together");
  }

  return opts;
}

export function main(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv);
  if (opts.help) {
    process.stdout.write(`${HELP_TEXT}\n`);
    return 0;
  }

  const report = auditSdkContractMatrix(opts.repoRoot);
  appendGithubStepSummary(report, process.env.GITHUB_STEP_SUMMARY);

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(formatSdkMatrixMarkdown(report));
  }

  return report.ok ? 0 : 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exitCode = 2;
  }
}
