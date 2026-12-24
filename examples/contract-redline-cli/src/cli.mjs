#!/usr/bin/env node
/**
 * Standalone Zero-Dependency Contract Redline & Corporate Legal Playbook CLI
 * (`examples/contract-redline-cli/src/cli.mjs`).
 *
 * Audits `.docx`, `.md`, and `.txt` contracts on Linux/macOS/Windows/CI without Microsoft Word
 * against deterministic Corporate Legal Playbook JSON rulesets and live/offline DOS Legal
 * Core citation verification (`POST /v1/law/citations/verify`, `POST /v1/law/effectiveness`).
 *
 * Exit codes:
 * - 0: Audit completed without breaching `--fail-on-severity`
 * - 2: One or more findings met or exceeded `--fail-on-severity`
 * - 1: Usage, security, file-read, or API error (secret-redacted)
 *
 * @license Apache-2.0
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { readContractFile } from "./docx-reader.mjs";
import { verifyExtractedCitations } from "./dos-client.mjs";
import {
  evaluatePlaybook,
  extractLegalCitations,
  loadPlaybook,
  SEVERITY_RANK,
} from "./playbook-engine.mjs";
import {
  formatJsonReport,
  formatMarkdownReport,
  formatSarifReport,
  TOOL_NAME,
  TOOL_VERSION,
} from "./reporter.mjs";
import {
  assertSafeWorkspaceRoot,
  BILINGUAL_DISCLAIMER,
  DEFAULT_DOS_LAW_BASE_URL,
  formatVietnamIsoDate,
  redactObjectDeep,
  redactSecrets,
  resolveSafeWorkspacePath,
  validateIsoDate,
} from "./security.mjs";

const VALID_FORMATS = new Set(["markdown", "json", "sarif"]);
const VALID_LANGS = new Set(["en", "vi", "bilingual"]);
const VALID_FAIL_SEVERITIES = new Set(["critical", "high", "medium", "low", "none"]);

/**
 * Evaluates whether any finding meets or exceeds the configured severity gate.
 *
 * @param {Array<{ severity: string }>} findings
 * @param {string} failOnSeverity
 * @returns {boolean}
 */
export function shouldFailOnSeverity(findings, failOnSeverity = "none") {
  if (!failOnSeverity || failOnSeverity === "none") return false;
  const threshold = SEVERITY_RANK[failOnSeverity];
  if (!threshold) {
    throw new Error(
      `Invalid --fail-on-severity value "${failOnSeverity}" (expected critical|high|medium|low|none)`
    );
  }
  return findings.some((f) => (SEVERITY_RANK[f.severity] || 0) >= threshold);
}

/**
 * Runs a complete contract audit (read -> playbook -> citation verification -> report object).
 *
 * @param {{
 *   filePath: string,
 *   workspaceRoot?: string,
 *   playbookPath?: string | null,
 *   categories?: string[] | null,
 *   asOfDate?: string | null,
 *   offline?: boolean,
 *   apiKey?: string,
 *   baseUrl?: string,
 *   allowLoopback?: boolean,
 *   fetchImpl?: typeof globalThis.fetch,
 *   timeoutMs?: number,
 *   nowImpl?: () => Date,
 * }} options
 */
export async function auditContract({
  filePath,
  workspaceRoot = process.cwd(),
  playbookPath = null,
  categories = null,
  asOfDate = null,
  offline = false,
  apiKey = "",
  baseUrl = DEFAULT_DOS_LAW_BASE_URL,
  allowLoopback = false,
  fetchImpl = globalThis.fetch,
  timeoutMs = undefined,
  nowImpl = () => new Date(),
}) {
  const realWorkspace = assertSafeWorkspaceRoot(workspaceRoot);
  const effectiveAsOf = asOfDate
    ? validateIsoDate(asOfDate, "as_of_date")
    : formatVietnamIsoDate(nowImpl());

  const contract = readContractFile(realWorkspace, filePath);
  const playbook = loadPlaybook({
    customPlaybookPath: playbookPath,
    workspaceRoot: realWorkspace,
  });

  const playbookResult = evaluatePlaybook(contract.lines, playbook, { categories });
  const extractedCitations = extractLegalCitations(contract.lines);
  const citationResult = await verifyExtractedCitations(extractedCitations, {
    asOfDate: effectiveAsOf,
    offline,
    apiKey,
    baseUrl,
    allowLoopback,
    fetchImpl,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  });

  const allFindings = [...playbookResult.findings, ...citationResult.findings].sort((a, b) => {
    const rankDiff = (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0);
    if (rankDiff !== 0) return rankDiff;
    return (a.line || 0) - (b.line || 0);
  });

  const summary = {
    totalFindings: allFindings.length,
    playbookFindings: playbookResult.findings.length,
    citationFindings: citationResult.findings.length,
    critical: allFindings.filter((f) => f.severity === "critical").length,
    high: allFindings.filter((f) => f.severity === "high").length,
    medium: allFindings.filter((f) => f.severity === "medium").length,
    low: allFindings.filter((f) => f.severity === "low").length,
  };

  const secretsToRedact = apiKey ? [apiKey] : [];
  return redactObjectDeep(
    {
      tool: { name: TOOL_NAME, version: TOOL_VERSION },
      mode: citationResult.mode,
      asOfDate: effectiveAsOf,
      contract: {
        relPath: contract.relPath,
        format: contract.format,
        byteSize: contract.byteSize,
        lineCount: contract.lines.length,
        metadata: contract.metadata,
      },
      playbook: playbookResult,
      citations: citationResult,
      allFindings,
      summary,
      disclaimer: BILINGUAL_DISCLAIMER,
    },
    secretsToRedact
  );
}

/**
 * Parses CLI flags cleanly without third-party dependencies.
 *
 * @param {string[]} argv
 */
export function parseCliArgs(argv) {
  const opts = {
    filePath: null,
    workspaceRoot: process.cwd(),
    playbookPath: null,
    format: "markdown",
    lang: "bilingual",
    asOfDate: null,
    offline: false,
    baseUrl: process.env.DOS_LAW_BASE_URL || DEFAULT_DOS_LAW_BASE_URL,
    allowLoopback: false,
    failOnSeverity: "none",
    categories: null,
    outPath: null,
    help: false,
    version: false,
  };

  const nextValue = (idx, flag) => {
    if (idx + 1 >= argv.length) {
      throw new Error(`Missing value for ${flag}`);
    }
    return argv[idx + 1];
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "-v" || arg === "--version") {
      opts.version = true;
    } else if (arg === "--offline") {
      opts.offline = true;
    } else if (arg === "--allow-loopback") {
      opts.allowLoopback = true;
    } else if (arg === "--format") {
      opts.format = nextValue(i, arg).toLowerCase();
      i += 1;
    } else if (arg.startsWith("--format=")) {
      opts.format = arg.slice("--format=".length).toLowerCase();
    } else if (arg === "--lang") {
      opts.lang = nextValue(i, arg).toLowerCase();
      i += 1;
    } else if (arg.startsWith("--lang=")) {
      opts.lang = arg.slice("--lang=".length).toLowerCase();
    } else if (arg === "--as-of") {
      opts.asOfDate = nextValue(i, arg);
      i += 1;
    } else if (arg.startsWith("--as-of=")) {
      opts.asOfDate = arg.slice("--as-of=".length);
    } else if (arg === "--fail-on-severity") {
      opts.failOnSeverity = nextValue(i, arg).toLowerCase();
      i += 1;
    } else if (arg.startsWith("--fail-on-severity=")) {
      opts.failOnSeverity = arg.slice("--fail-on-severity=".length).toLowerCase();
    } else if (arg === "--workspace") {
      opts.workspaceRoot = nextValue(i, arg);
      i += 1;
    } else if (arg.startsWith("--workspace=")) {
      opts.workspaceRoot = arg.slice("--workspace=".length);
    } else if (arg === "--playbook") {
      opts.playbookPath = nextValue(i, arg);
      i += 1;
    } else if (arg.startsWith("--playbook=")) {
      opts.playbookPath = arg.slice("--playbook=".length);
    } else if (arg === "--categories") {
      opts.categories = nextValue(i, arg).split(",").map((s) => s.trim()).filter(Boolean);
      i += 1;
    } else if (arg.startsWith("--categories=")) {
      opts.categories = arg.slice("--categories=".length).split(",").map((s) => s.trim()).filter(Boolean);
    } else if (arg === "--base-url") {
      opts.baseUrl = nextValue(i, arg);
      i += 1;
    } else if (arg.startsWith("--base-url=")) {
      opts.baseUrl = arg.slice("--base-url=".length);
    } else if (arg === "--out") {
      opts.outPath = nextValue(i, arg);
      i += 1;
    } else if (arg.startsWith("--out=")) {
      opts.outPath = arg.slice("--out=".length);
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown CLI option: ${arg}`);
    } else if (!opts.filePath) {
      opts.filePath = arg;
    } else {
      throw new Error(`Unexpected extra positional argument: ${arg}`);
    }
  }

  if (!VALID_FORMATS.has(opts.format)) {
    throw new Error(`Invalid --format "${opts.format}" (expected markdown|json|sarif)`);
  }
  if (!VALID_LANGS.has(opts.lang)) {
    throw new Error(`Invalid --lang "${opts.lang}" (expected en|vi|bilingual)`);
  }
  if (!VALID_FAIL_SEVERITIES.has(opts.failOnSeverity)) {
    throw new Error(
      `Invalid --fail-on-severity "${opts.failOnSeverity}" (expected critical|high|medium|low|none)`
    );
  }
  return opts;
}

export function getHelpText() {
  return [
    `${TOOL_NAME} v${TOOL_VERSION} — Zero-dependency Vietnamese Contract Redline & Playbook CLI`,
    "",
    "Usage:",
    "  node src/cli.mjs <contract.(docx|md|txt)> [options]",
    "",
    "Options:",
    "  --offline                       Run deterministic offline fixtures (no network / no API key)",
    "  --format markdown|json|sarif    Report output format (default: markdown)",
    "  --lang bilingual|en|vi          Output language (default: bilingual)",
    "  --as-of YYYY-MM-DD              Point-in-time date (default: today in Asia/Ho_Chi_Minh)",
    "  --fail-on-severity <level>      Exit 2 if findings >= critical|high|medium|low (default: none)",
    "  --workspace <dir>               Allowed workspace root for input/output paths (default: cwd)",
    "  --playbook <path>               Custom Corporate Legal Playbook JSON inside workspace",
    "  --categories <a,b,...>          Filter playbook categories (commercial,saas,pdpa,...)",
    "  --base-url <url>                DOS Legal API base URL (default: https://api.dos.ai/v1/law)",
    "  --allow-loopback                Allow local loopback HTTP base URL (testing/dev only)",
    "  --out <path>                    Write report to a workspace-scoped file instead of stdout",
    "  -h, --help                      Show help",
    "  -v, --version                   Show version",
    "",
    "Environment:",
    "  DOS_API_KEY                     API key for live POST /v1/law/citations/verify & /effectiveness",
    "  DOS_LAW_BASE_URL                Optional base URL override (allowlisted hosts only)",
    "",
    `Disclaimer (EN): ${BILINGUAL_DISCLAIMER.en}`,
    `Disclaimer (VI): ${BILINGUAL_DISCLAIMER.vi}`,
  ].join("\n");
}

/**
 * Executes the CLI programmatically (returns exit code and stdout/stderr strings).
 */
export async function runCli(argv = process.argv.slice(2), env = process.env) {
  const apiKey = typeof env.DOS_API_KEY === "string" ? env.DOS_API_KEY.trim() : "";
  const secrets = apiKey ? [apiKey] : [];

  try {
    const opts = parseCliArgs(argv);
    if (opts.help) {
      return { exitCode: 0, stdout: `${getHelpText()}\n`, stderr: "" };
    }
    if (opts.version) {
      return { exitCode: 0, stdout: `${TOOL_NAME} ${TOOL_VERSION}\n`, stderr: "" };
    }
    if (!opts.filePath) {
      return {
        exitCode: 1,
        stdout: "",
        stderr: `Error: missing required contract file path (.docx, .md, or .txt).\n\n${getHelpText()}\n`,
      };
    }

    const report = await auditContract({
      filePath: opts.filePath,
      workspaceRoot: opts.workspaceRoot,
      playbookPath: opts.playbookPath,
      categories: opts.categories,
      asOfDate: opts.asOfDate,
      offline: opts.offline,
      apiKey,
      baseUrl: opts.baseUrl,
      allowLoopback: opts.allowLoopback,
    });

    let rendered;
    if (opts.format === "json") {
      rendered = formatJsonReport(report, { secretsToRedact: secrets });
    } else if (opts.format === "sarif") {
      rendered = formatSarifReport(report, { lang: opts.lang, secretsToRedact: secrets });
    } else {
      rendered = formatMarkdownReport(report, { lang: opts.lang, secretsToRedact: secrets });
    }

    if (opts.outPath) {
      const safeOut = resolveSafeWorkspacePath(opts.workspaceRoot, opts.outPath, {
        mustExist: false,
      });
      mkdirSync(dirname(safeOut.absPath), { recursive: true });
      writeFileSync(safeOut.absPath, rendered, "utf8");
    }

    const failed = shouldFailOnSeverity(report.allFindings, opts.failOnSeverity);
    return {
      exitCode: failed ? 2 : 0,
      stdout: opts.outPath ? "" : rendered,
      stderr: "",
      report,
    };
  } catch (err) {
    const safeMsg = redactSecrets(err?.message || String(err), secrets);
    return {
      exitCode: 1,
      stdout: "",
      stderr: `Error: ${safeMsg}\n`,
    };
  }
}

async function main() {
  const result = await runCli(process.argv.slice(2), process.env);
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exit(result.exitCode);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
