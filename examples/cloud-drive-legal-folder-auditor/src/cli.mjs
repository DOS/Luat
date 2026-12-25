#!/usr/bin/env node
/**
 * Zero-Dependency Google Drive, SharePoint & Local Batch Legal Folder Auditor CLI
 * (`examples/cloud-drive-legal-folder-auditor/src/cli.mjs`).
 *
 * Exit codes:
 * - 0: Audit completed without breaching `--fail-on-severity`
 * - 2: One or more findings met or exceeded `--fail-on-severity`
 * - 1: Usage, security, provider, or API error (secret-redacted)
 *
 * @license Apache-2.0
 */

import { closeSync, constants as fsConstants, mkdirSync, openSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { auditFolder, SEVERITY_RANK } from "./auditor.mjs";
import {
  formatCsvReport,
  formatJsonReport,
  formatMarkdownReport,
  formatSarifReport,
  TOOL_NAME,
  TOOL_VERSION,
} from "./reporters.mjs";
import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_DOS_LAW_BASE_URL,
  redactSecrets,
  resolveSafeWorkspacePath,
} from "./security.mjs";

const VALID_SOURCES = new Set(["local", "gdrive", "sharepoint"]);
const VALID_FORMATS = new Set(["markdown", "json", "sarif", "csv"]);
const VALID_LANGS = new Set(["en", "vi", "bilingual"]);
const VALID_FAIL_SEVERITIES = new Set(["critical", "high", "medium", "low", "none"]);
const O_NOFOLLOW = fsConstants.O_NOFOLLOW ?? 0;

/**
 * Evaluates whether any finding meets or exceeds the configured severity gate.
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
 * Parses CLI flags cleanly without third-party dependencies.
 */
export function parseCliArgs(argv, env = process.env) {
  const opts = {
    source: "local",
    folderDir: null,
    folderId: null,
    driveId: env.SHAREPOINT_DRIVE_ID || null,
    workspaceRoot: process.cwd(),
    format: "markdown",
    lang: "bilingual",
    asOfDate: null,
    offline: false,
    baseUrl: env.DOS_LAW_BASE_URL || DEFAULT_DOS_LAW_BASE_URL,
    googleApiBaseUrl: null,
    sharePointGraphBaseUrl: null,
    allowLoopback: false,
    failOnSeverity: "none",
    cachePath: null,
    outPath: null,
    maxFiles: undefined,
    help: false,
    version: false,
  };

  const nextValue = (idx, flag) => {
    if (idx + 1 >= argv.length) {
      throw new Error(`Missing value for ${flag}`);
    }
    const val = argv[idx + 1];
    if (typeof val === "string" && val.startsWith("--")) {
      throw new Error(`Missing value for ${flag} (got flag "${val}")`);
    }
    return val;
  };
  const requireNonEmpty = (val, flag) => {
    if (typeof val !== "string" || val.trim().length === 0) {
      throw new Error(`Empty value not allowed for ${flag}`);
    }
    return val;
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
    } else if (arg === "--source") {
      opts.source = requireNonEmpty(nextValue(i, arg), arg).toLowerCase();
      i += 1;
    } else if (arg.startsWith("--source=")) {
      opts.source = requireNonEmpty(arg.slice("--source=".length), "--source").toLowerCase();
    } else if (arg === "--folder") {
      opts.folderDir = requireNonEmpty(nextValue(i, arg), arg);
      i += 1;
    } else if (arg.startsWith("--folder=")) {
      opts.folderDir = requireNonEmpty(arg.slice("--folder=".length), "--folder");
    } else if (arg === "--folder-id") {
      opts.folderId = requireNonEmpty(nextValue(i, arg), arg);
      i += 1;
    } else if (arg.startsWith("--folder-id=")) {
      opts.folderId = requireNonEmpty(arg.slice("--folder-id=".length), "--folder-id");
    } else if (arg === "--drive-id") {
      opts.driveId = requireNonEmpty(nextValue(i, arg), arg);
      i += 1;
    } else if (arg.startsWith("--drive-id=")) {
      opts.driveId = requireNonEmpty(arg.slice("--drive-id=".length), "--drive-id");
    } else if (arg === "--workspace") {
      opts.workspaceRoot = requireNonEmpty(nextValue(i, arg), arg);
      i += 1;
    } else if (arg.startsWith("--workspace=")) {
      opts.workspaceRoot = requireNonEmpty(arg.slice("--workspace=".length), "--workspace");
    } else if (arg === "--format") {
      opts.format = requireNonEmpty(nextValue(i, arg), arg).toLowerCase();
      i += 1;
    } else if (arg.startsWith("--format=")) {
      opts.format = requireNonEmpty(arg.slice("--format=".length), "--format").toLowerCase();
    } else if (arg === "--lang") {
      opts.lang = requireNonEmpty(nextValue(i, arg), arg).toLowerCase();
      i += 1;
    } else if (arg.startsWith("--lang=")) {
      opts.lang = requireNonEmpty(arg.slice("--lang=".length), "--lang").toLowerCase();
    } else if (arg === "--as-of") {
      opts.asOfDate = requireNonEmpty(nextValue(i, arg), arg);
      i += 1;
    } else if (arg.startsWith("--as-of=")) {
      opts.asOfDate = requireNonEmpty(arg.slice("--as-of=".length), "--as-of");
    } else if (arg === "--fail-on-severity") {
      opts.failOnSeverity = requireNonEmpty(nextValue(i, arg), arg).toLowerCase();
      i += 1;
    } else if (arg.startsWith("--fail-on-severity=")) {
      opts.failOnSeverity = requireNonEmpty(
        arg.slice("--fail-on-severity=".length),
        "--fail-on-severity"
      ).toLowerCase();
    } else if (arg === "--cache") {
      opts.cachePath = requireNonEmpty(nextValue(i, arg), arg);
      i += 1;
    } else if (arg.startsWith("--cache=")) {
      opts.cachePath = requireNonEmpty(arg.slice("--cache=".length), "--cache");
    } else if (arg === "--out") {
      opts.outPath = requireNonEmpty(nextValue(i, arg), arg);
      i += 1;
    } else if (arg.startsWith("--out=")) {
      opts.outPath = requireNonEmpty(arg.slice("--out=".length), "--out");
    } else if (arg === "--base-url") {
      opts.baseUrl = requireNonEmpty(nextValue(i, arg), arg);
      i += 1;
    } else if (arg.startsWith("--base-url=")) {
      opts.baseUrl = requireNonEmpty(arg.slice("--base-url=".length), "--base-url");
    } else if (arg === "--google-api-base-url") {
      opts.googleApiBaseUrl = requireNonEmpty(nextValue(i, arg), arg);
      i += 1;
    } else if (arg.startsWith("--google-api-base-url=")) {
      opts.googleApiBaseUrl = requireNonEmpty(
        arg.slice("--google-api-base-url=".length),
        "--google-api-base-url"
      );
    } else if (arg === "--sharepoint-graph-base-url") {
      opts.sharePointGraphBaseUrl = requireNonEmpty(nextValue(i, arg), arg);
      i += 1;
    } else if (arg.startsWith("--sharepoint-graph-base-url=")) {
      opts.sharePointGraphBaseUrl = requireNonEmpty(
        arg.slice("--sharepoint-graph-base-url=".length),
        "--sharepoint-graph-base-url"
      );
    } else if (arg === "--max-files") {
      const parsed = Number(requireNonEmpty(nextValue(i, arg), arg));
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10_000) {
        throw new Error("--max-files must be an integer between 1 and 10000");
      }
      opts.maxFiles = parsed;
      i += 1;
    } else if (arg.startsWith("--max-files=")) {
      const parsed = Number(requireNonEmpty(arg.slice("--max-files=".length), "--max-files"));
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10_000) {
        throw new Error("--max-files must be an integer between 1 and 10000");
      }
      opts.maxFiles = parsed;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown CLI option: ${arg}`);
    } else if (!opts.folderDir && opts.source === "local") {
      opts.folderDir = arg;
    } else {
      throw new Error(`Unexpected extra positional argument: ${arg}`);
    }
  }

  if (!VALID_SOURCES.has(opts.source)) {
    throw new Error(`Invalid --source "${opts.source}" (expected local|gdrive|sharepoint)`);
  }
  if (!VALID_FORMATS.has(opts.format)) {
    throw new Error(`Invalid --format "${opts.format}" (expected markdown|json|sarif|csv)`);
  }
  if (!VALID_LANGS.has(opts.lang)) {
    throw new Error(`Invalid --lang "${opts.lang}" (expected en|vi|bilingual)`);
  }
  if (!VALID_FAIL_SEVERITIES.has(opts.failOnSeverity)) {
    throw new Error(
      `Invalid --fail-on-severity "${opts.failOnSeverity}" (expected critical|high|medium|low|none)`
    );
  }

  if (opts.source === "gdrive" && !opts.folderId) {
    opts.folderId = env.GOOGLE_DRIVE_FOLDER_ID || null;
  }
  if (opts.source === "sharepoint" && !opts.folderId) {
    opts.folderId = env.SHAREPOINT_FOLDER_ID || "root";
  }

  return opts;
}

export function getHelpText() {
  return [
    `${TOOL_NAME} v${TOOL_VERSION} — Zero-dependency Google Drive, SharePoint & Local Batch Legal Folder Auditor`,
    "",
    "Usage:",
    "  node src/cli.mjs --source local --folder <dir> [options]",
    "  node src/cli.mjs --source gdrive --folder-id <id> [options]",
    "  node src/cli.mjs --source sharepoint --drive-id <id> [--folder-id <id|root>] [options]",
    "",
    "Options:",
    "  --source local|gdrive|sharepoint  Document source adapter (default: local)",
    "  --folder <dir>                    Local folder path to scan (--source local)",
    "  --folder-id <id>                  Google Drive folder ID or SharePoint item ID (default: root)",
    "  --drive-id <id>                   SharePoint / OneDrive drive ID (--source sharepoint)",
    "  --offline                         Run deterministic offline verification (no DOS API calls)",
    "  --format markdown|json|sarif|csv  Report output format (default: markdown)",
    "  --lang bilingual|en|vi            Output language (default: bilingual)",
    "  --as-of YYYY-MM-DD                Point-in-time date (default: today in Asia/Ho_Chi_Minh)",
    "  --cache <path>                    Incremental SHA-256 cache JSON path inside --workspace",
    "  --fail-on-severity <level>        Exit 2 if findings >= critical|high|medium|low (default: none)",
    "  --workspace <dir>                 Allowed workspace root for --cache and --out (default: cwd)",
    "  --out <path>                      Write report to workspace-scoped file instead of stdout",
    "  --base-url <url>                  DOS Legal API base URL (default: https://api.dos.ai/v1/law)",
    "  --allow-loopback                  Allow local loopback HTTP servers (testing/dev only)",
    "  --max-files <n>                   Max files to scan per run (default: 500)",
    "  -h, --help                        Show help",
    "  -v, --version                     Show version",
    "",
    "Environment:",
    "  DOS_API_KEY                       API key for live https://api.dos.ai/v1/law verification",
    "  GOOGLE_DRIVE_ACCESS_TOKEN         OAuth Bearer token pinned to https://www.googleapis.com",
    "  SHAREPOINT_ACCESS_TOKEN           OAuth Bearer token pinned to https://graph.microsoft.com",
    "",
    `Disclaimer (EN): ${BILINGUAL_DISCLAIMER.en}`,
    `Disclaimer (VI): ${BILINGUAL_DISCLAIMER.vi}`,
  ].join("\n");
}

function writeReportSafe(workspaceRoot, outPath, content) {
  const safeOut = resolveSafeWorkspacePath(workspaceRoot, outPath, { mustExist: false });
  mkdirSync(dirname(safeOut.absPath), { recursive: true });
  const fd = openSync(
    safeOut.absPath,
    fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_TRUNC | O_NOFOLLOW,
    0o644
  );
  try {
    writeFileSync(fd, content, "utf8");
  } finally {
    closeSync(fd);
  }
  return safeOut.relPath;
}

/**
 * Executes the CLI programmatically (returns exit code, stdout, stderr, and report).
 */
export async function runCli(argv = process.argv.slice(2), env = process.env) {
  const dosApiKey = typeof env.DOS_API_KEY === "string" ? env.DOS_API_KEY.trim() : "";
  const googleAccessToken =
    typeof env.GOOGLE_DRIVE_ACCESS_TOKEN === "string" ? env.GOOGLE_DRIVE_ACCESS_TOKEN.trim() : "";
  const sharePointAccessToken =
    typeof env.SHAREPOINT_ACCESS_TOKEN === "string" ? env.SHAREPOINT_ACCESS_TOKEN.trim() : "";
  const secrets = [dosApiKey, googleAccessToken, sharePointAccessToken].filter(Boolean);

  try {
    const opts = parseCliArgs(argv, env);
    if (opts.help) {
      return { exitCode: 0, stdout: `${getHelpText()}\n`, stderr: "" };
    }
    if (opts.version) {
      return { exitCode: 0, stdout: `${TOOL_NAME} ${TOOL_VERSION}\n`, stderr: "" };
    }

    if (opts.source === "local" && !opts.folderDir) {
      return {
        exitCode: 1,
        stdout: "",
        stderr: `Error: missing --folder <dir> for --source local.\n\n${getHelpText()}\n`,
      };
    }

    const resolvedFolderDir =
      opts.source === "local" ? resolve(opts.workspaceRoot, opts.folderDir) : null;
    const excludedLocalPaths = [];
    let resolvedOutAbs = null;
    if (opts.outPath) {
      const safeOutPreview = resolveSafeWorkspacePath(opts.workspaceRoot, opts.outPath, {
        mustExist: false,
      });
      resolvedOutAbs = safeOutPreview.absPath;
      excludedLocalPaths.push(safeOutPreview.absPath);
    }
    if (opts.cachePath && resolvedOutAbs) {
      const safeCachePreview = resolveSafeWorkspacePath(opts.workspaceRoot, opts.cachePath, {
        mustExist: false,
      });
      if (safeCachePreview.absPath === resolvedOutAbs) {
        throw new Error("--out and --cache must not resolve to the same file path");
      }
    }

    const report = await auditFolder({
      source: opts.source,
      folderDir: resolvedFolderDir,
      folderId: opts.folderId,
      driveId: opts.driveId,
      workspaceRoot: opts.workspaceRoot,
      asOfDate: opts.asOfDate,
      offline: opts.offline,
      dosApiKey,
      dosBaseUrl: opts.baseUrl,
      googleAccessToken,
      googleApiBaseUrl: opts.googleApiBaseUrl || undefined,
      sharePointAccessToken,
      sharePointGraphBaseUrl: opts.sharePointGraphBaseUrl || undefined,
      cachePath: opts.cachePath,
      excludePaths: excludedLocalPaths,
      allowLoopback: opts.allowLoopback,
      maxFiles: opts.maxFiles,
    });

    let rendered;
    if (opts.format === "json") {
      rendered = formatJsonReport(report, { secretsToRedact: secrets });
    } else if (opts.format === "sarif") {
      rendered = formatSarifReport(report, { lang: opts.lang, secretsToRedact: secrets });
    } else if (opts.format === "csv") {
      rendered = formatCsvReport(report, { lang: opts.lang, secretsToRedact: secrets });
    } else {
      rendered = formatMarkdownReport(report, { lang: opts.lang, secretsToRedact: secrets });
    }

    if (opts.outPath) {
      writeReportSafe(opts.workspaceRoot, opts.outPath, rendered);
    }

    const failed = shouldFailOnSeverity(report.allFindings, opts.failOnSeverity);
    const hasIncompleteOrError =
      report.files.some((f) => f.status === "api_error" || f.status === "extraction_error") ||
      report.summary.skippedUnreadable > 0 ||
      report.summary.skippedOversized > 0 ||
      report.summary.skippedSymlinks > 0;
    return {
      exitCode: failed ? 2 : hasIncompleteOrError ? 1 : 0,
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
  process.exitCode = result.exitCode;
}

function isDirectMainExecution() {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href;
  } catch {
    return import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
  }
}

if (isDirectMainExecution()) {
  main();
}
