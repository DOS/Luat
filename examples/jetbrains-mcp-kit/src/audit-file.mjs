#!/usr/bin/env node
/**
 * Zero-dependency JetBrains External Tool & CLI Citation/HS/TTHC File Auditor
 * for `examples/jetbrains-mcp-kit`.
 *
 * Usage:
 *   node src/audit-file.mjs --offline --file samples/compliance-notes.md
 *   node src/audit-file.mjs --workspace /path/to/project --file /path/to/project/docs/spec.md
 *   node src/audit-file.mjs --offline --file samples/compliance-notes.md --json
 *   node src/audit-file.mjs --offline --file samples/compliance-notes.md --fail-on-issues
 *   node src/audit-file.mjs --check-config
 *
 * @license Apache-2.0
 */

import { readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { BILINGUAL_DISCLAIMER, DosLawClient, evaluateCitationOffline } from "./dos-client.mjs";
import {
  CANONICAL_MCP_TOOLS,
  validateJetBrainsExternalToolsXml,
  validateJetBrainsLiveTemplatesXml,
  validateJetBrainsMcpConfig,
} from "./mcp-config.mjs";
import { parseFileCitations } from "./parser.mjs";
import {
  DEFAULT_DOS_LAW_BASE_URL,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  formatVietnamIsoDate,
  MAX_FILE_BYTES,
  redactSecrets,
  resolveSafeWorkspaceFile,
  validateIsoDate,
} from "./security.mjs";

const KIT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function summarizeCitations(citations, errorsCount = 0) {
  let valid = 0;
  let unverified = 0;
  let superseded = 0;
  let expired = 0;
  let amended = 0;
  let driftAlerts = 0;
  let invalid = 0;
  let consolidatedVbhn = 0;

  for (const item of citations) {
    if (item.isConsolidatedVbhn) {
      consolidatedVbhn += 1;
    }
    if (item.invalid) {
      invalid += 1;
    } else if (item.superseded) {
      superseded += 1;
    } else if (item.status === "EXPIRED") {
      expired += 1;
    } else if (item.status === "AMENDED") {
      amended += 1;
    } else if (item.verified) {
      valid += 1;
    } else if (item.status !== "ERROR") {
      unverified += 1;
    }
    if (item.hasDriftAlert) {
      driftAlerts += 1;
    }
  }

  return {
    total: citations.length,
    valid,
    unverified,
    superseded,
    expired,
    amended,
    driftAlerts,
    invalid,
    consolidatedVbhn,
    errors: errorsCount,
  };
}

export function computeAuditStatus(summary) {
  if (summary.errors > 0) return "error";
  if (summary.superseded > 0 || summary.expired > 0 || summary.invalid > 0) {
    return "action_required";
  }
  if (summary.driftAlerts > 0 || summary.amended > 0) {
    return "review";
  }
  return "clean";
}

function getFindingSeverity(item) {
  if (item.status === "ERROR" || item.invalid || item.superseded || item.status === "EXPIRED") {
    return "ERROR";
  }
  if (
    item.hasDriftAlert ||
    item.status === "AMENDED" ||
    item.status === "NOT_YET_EFFECTIVE" ||
    item.status === "DRIFT_ALERT"
  ) {
    return "WARN";
  }
  return "INFO";
}

function describeFinding(item) {
  const parts = [];
  if (item.kind === "canonical_uri") {
    parts.push(`URI ${item.canonicalUri}`);
    if (item.docNumber) parts.push(`(${item.docNumber})`);
    if (item.replacementDocNumber) {
      parts.push(`-> replace with ${item.replacementDocNumber} (${item.replacementUri})`);
    }
  } else if (item.kind === "procedure_code") {
    parts.push(`TTHC ${item.procedureCode}`);
    if (item.procedureName) parts.push(`(${item.procedureName})`);
  } else if (item.kind === "hs_code") {
    parts.push(`HS ${item.codeFormatted || item.hsCode}`);
    if (item.tariffSummary) parts.push(`[${item.tariffSummary}]`);
  } else {
    parts.push(item.matchedText || item.key);
  }

  if (item.error) {
    parts.push(`— ${item.error}`);
  } else if (Array.isArray(item.warnings) && item.warnings.length > 0) {
    parts.push(`— ${item.warnings.join(" | ")}`);
  }

  if (item.resolvedUrl) {
    parts.push(`(${item.resolvedUrl})`);
  }
  return parts.join(" ");
}

function redactDeep(value, secretsToRedact = []) {
  if (typeof value === "string") {
    return redactSecrets(value, secretsToRedact);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactDeep(item, secretsToRedact));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = redactDeep(v, secretsToRedact);
    }
    return out;
  }
  return value;
}

/**
 * Audits raw text content (Markdown, TypeScript, Java, Python, Go, YAML, etc.)
 * in offline or live mode.
 */
export async function auditText({
  content = "",
  filePath = "Untitled.md",
  relPath = null,
  asOfDate = null,
  offline = true,
  dosClient = null,
  secretsToRedact = [],
  now = new Date(),
} = {}) {
  const effectiveDate = validateIsoDate(asOfDate || formatVietnamIsoDate(now), "as_of_date");
  if (!offline && !dosClient) {
    throw new Error("Live mode requires a configured DosLawClient (set DOS_API_KEY or pass --offline)");
  }

  const parsed = parseFileCitations(content, { filePath: relPath || filePath });
  const audited = [];
  const errors = [];

  for (const item of parsed.citations) {
    if (item.invalid) {
      audited.push(
        redactDeep(
          {
            ...item,
            mode: offline ? "offline" : "live",
            asOfDate: effectiveDate,
            hasDriftAlert: true,
            superseded: false,
            verified: false,
          },
          secretsToRedact
        )
      );
      continue;
    }

    if (offline) {
      audited.push(redactDeep(evaluateCitationOffline(item, effectiveDate), secretsToRedact));
      continue;
    }

    try {
      if (item.kind === "canonical_uri") {
        audited.push(
          redactDeep(await dosClient.verifyCanonicalUri(item, effectiveDate), secretsToRedact)
        );
      } else if (item.kind === "procedure_code") {
        audited.push(
          redactDeep(await dosClient.verifyProcedureCode(item, effectiveDate), secretsToRedact)
        );
      } else if (item.kind === "hs_code") {
        audited.push(redactDeep(await dosClient.verifyHsCode(item, effectiveDate), secretsToRedact));
      } else {
        audited.push(redactDeep(evaluateCitationOffline(item, effectiveDate), secretsToRedact));
      }
    } catch (err) {
      const safeMsg = redactSecrets(err?.message || String(err), secretsToRedact);
      errors.push({
        filePath: relPath || filePath,
        key: redactSecrets(item.key, secretsToRedact),
        message: safeMsg,
      });
      audited.push(
        redactDeep(
          {
            ...item,
            mode: "live",
            asOfDate: effectiveDate,
            status: "ERROR",
            invalid: false,
            verified: false,
            hasDriftAlert: false,
            superseded: false,
            error: safeMsg,
          },
          secretsToRedact
        )
      );
    }
  }

  const summary = summarizeCitations(audited, errors.length);
  const status = computeAuditStatus(summary);

  return {
    mode: offline ? "offline_dry_run" : "live",
    filePath: redactSecrets(filePath, secretsToRedact),
    relPath: redactSecrets(relPath || filePath, secretsToRedact),
    asOfDate: effectiveDate,
    status,
    summary,
    citations: audited,
    errors,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}

/**
 * Safely reads a single workspace-contained file (blocking path traversal, symlink escapes,
 * oversized files, and non-UTF-8 binaries) and runs citation/HS/TTHC auditing.
 */
export async function auditFile({
  filePath,
  workspaceDir = process.cwd(),
  asOfDate = null,
  offline = false,
  dosApiKey = "",
  dosBaseUrl = DEFAULT_DOS_LAW_BASE_URL,
  allowLoopback = false,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
  maxFileBytes = MAX_FILE_BYTES,
  now = new Date(),
} = {}) {
  const safe = resolveSafeWorkspaceFile(workspaceDir, filePath, { maxFileBytes });
  const rawBuffer = readFileSync(safe.absPath);
  let content;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(rawBuffer);
  } catch {
    throw new Error(`Target file is not valid UTF-8 text: "${safe.relPath}"`);
  }

  const secretsToRedact = [dosApiKey].filter(Boolean);
  const dosClient = offline
    ? null
    : new DosLawClient({
        apiKey: dosApiKey,
        baseUrl: dosBaseUrl,
        allowLoopback,
        fetchImpl,
        timeoutMs,
        maxResponseBytes,
      });

  return auditText({
    content,
    filePath: safe.absPath,
    relPath: safe.relPath,
    asOfDate,
    offline,
    dosClient,
    secretsToRedact,
    now,
  });
}

/**
 * Formats an audit report for JetBrains Run console output using clickable
 * `<filePath>:<line>:<column>` links matching `DOS_Law_Tools.xml`'s `$FILE_PATH$:$LINE$:$COLUMN$` filter.
 */
export function formatJetBrainsOutput(report, { useAbsolutePath = true, secretsToRedact = [] } = {}) {
  const displayPath = useAbsolutePath ? report.filePath : report.relPath;
  const lines = [
    `[DOS Law JetBrains Auditor] mode=${report.mode} as_of=${report.asOfDate} status=${report.status.toUpperCase()}`,
    `File: ${displayPath}`,
    `Summary: total=${report.summary.total} valid=${report.summary.valid} superseded=${report.summary.superseded} expired=${report.summary.expired} amended=${report.summary.amended} drift=${report.summary.driftAlerts} invalid=${report.summary.invalid} unverified=${report.summary.unverified} errors=${report.summary.errors}`,
  ];

  if (report.citations.length === 0) {
    lines.push("No Vietnamese legal URIs, DVCQG TTHC codes, or HS tariff codes detected.");
  } else {
    lines.push("");
    const entries = [];
    for (const item of report.citations) {
      const severity = getFindingSeverity(item);
      const description = describeFinding(item);
      const occurrences =
        Array.isArray(item.occurrences) && item.occurrences.length > 0
          ? item.occurrences
          : [{ line: item.line ?? 1, column: item.column ?? 1 }];
      for (const occ of occurrences) {
        entries.push({
          line: occ.line ?? item.line ?? 1,
          column: occ.column ?? item.column ?? 1,
          text: `${displayPath}:${occ.line ?? item.line ?? 1}:${occ.column ?? item.column ?? 1} [${severity}] [${item.status}] ${description}`,
        });
      }
    }
    entries.sort((a, b) => a.line - b.line || a.column - b.column);
    for (const entry of entries) {
      lines.push(entry.text);
    }
  }

  lines.push(
    "",
    `Disclaimer (EN): ${report.disclaimer.en}`,
    `Miễn trừ (VI): ${report.disclaimer.vi}`
  );
  return redactSecrets(lines.join("\n"), secretsToRedact);
}

/**
 * Validates bundled JetBrains MCP JSON, External Tools XML, and Live Templates XML offline.
 */
export function validateBundledJetBrainsAssets(kitRoot = KIT_ROOT) {
  const mcpPath = join(kitRoot, "jetbrains", "mcp.json");
  const toolsPath = join(kitRoot, "jetbrains", "external-tools", "DOS_Law_Tools.xml");
  const templatesPath = join(kitRoot, "jetbrains", "live-templates", "DOS_Law_Vietnamese_ELI.xml");

  const mcpJson = JSON.parse(readFileSync(mcpPath, "utf8"));
  const toolsXml = readFileSync(toolsPath, "utf8");
  const templatesXml = readFileSync(templatesPath, "utf8");

  const mcpResult = validateJetBrainsMcpConfig(mcpJson);
  const toolsResult = validateJetBrainsExternalToolsXml(toolsXml);
  const templatesResult = validateJetBrainsLiveTemplatesXml(templatesXml);

  const errors = [
    ...mcpResult.errors.map((e) => `jetbrains/mcp.json: ${e}`),
    ...toolsResult.errors.map((e) => `jetbrains/external-tools/DOS_Law_Tools.xml: ${e}`),
    ...templatesResult.errors.map((e) => `jetbrains/live-templates/DOS_Law_Vietnamese_ELI.xml: ${e}`),
  ];

  return {
    valid: errors.length === 0,
    mcpToolCount: CANONICAL_MCP_TOOLS.length,
    errors,
  };
}

function printHelp() {
  console.log(`DOS.AI Vietnamese Law — JetBrains IDEs External Tool & Citation Auditor (v0.43.0)

Usage:
  node src/audit-file.mjs --file <path> [options]
  node src/audit-file.mjs --check-config

Options:
  --file <path>                 Target file inside workspace to audit (JetBrains: $FilePath$)
  --workspace <dir>             Workspace root directory for path-traversal confinement (default: cwd)
  --as-of <YYYY-MM-DD>          Point-in-time date (default: today in Asia/Ho_Chi_Minh)
  --offline                     Offline dry-run (zero network requests; deterministic #545 fixtures)
  --format <jetbrains|text|json> Output format (default: jetbrains)
  --json                        Shorthand for --format json
  --fail-on-issues              Exit with code 2 when superseded, expired, drift-alert, or invalid citations exist
  --check-config                Validate bundled JetBrains MCP JSON, External Tools XML, and Live Templates XML
  --help, -h                    Show this help message

Environment variables:
  DOS_API_KEY                   DOS.AI API key (required unless --offline or --check-config)
  DOS_LAW_BASE_URL              Optional allowlisted DOS API URL (default: https://api.dos.ai/v1/law)
`);
}

export function parseCliArgs(argv) {
  const args = {
    filePath: null,
    workspaceDir: process.cwd(),
    asOfDate: null,
    offline: false,
    format: "jetbrains",
    failOnIssues: false,
    checkConfig: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--offline") {
      args.offline = true;
    } else if (token === "--json") {
      args.format = "json";
    } else if (token === "--fail-on-issues") {
      args.failOnIssues = true;
    } else if (token === "--check-config") {
      args.checkConfig = true;
    } else if (token === "--file") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--file requires a file path");
      }
      args.filePath = next;
      i += 1;
    } else if (token === "--workspace") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--workspace requires a directory path");
      }
      args.workspaceDir = next;
      i += 1;
    } else if (token === "--as-of") {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        throw new Error("--as-of requires a YYYY-MM-DD date");
      }
      // Allow empty string (e.g. JetBrains $Prompt$ submitted blank) to default to today in Asia/Ho_Chi_Minh.
      args.asOfDate = next.trim() === "" ? null : next.trim();
      i += 1;
    } else if (token === "--format") {
      const next = argv[i + 1];
      if (!next || !["jetbrains", "text", "json"].includes(next)) {
        throw new Error("--format must be one of: jetbrains, text, json");
      }
      args.format = next;
      i += 1;
    } else {
      throw new Error(`Unknown CLI argument: ${token}`);
    }
  }

  return args;
}

async function main() {
  const dosApiKey = process.env.DOS_API_KEY || "";
  const secrets = [dosApiKey].filter(Boolean);

  try {
    const args = parseCliArgs(process.argv.slice(2));
    if (args.help) {
      printHelp();
      process.exit(0);
    }

    if (args.checkConfig) {
      const check = validateBundledJetBrainsAssets();
      if (args.format === "json") {
        console.log(JSON.stringify(check, null, 2));
      } else if (check.valid) {
        console.log(
          `[OK] JetBrains MCP JSON, External Tools XML, and Live Templates XML validated (${check.mcpToolCount} canonical MCP tools).`
        );
      } else {
        console.error("[FAIL] JetBrains asset validation failed:");
        for (const err of check.errors) {
          console.error(`  - ${err}`);
        }
      }
      process.exitCode = check.valid ? 0 : 1;
      return;
    }

    if (!args.filePath) {
      throw new Error("Missing required --file <path> argument (run with --help for usage)");
    }

    const report = await auditFile({
      filePath: args.filePath,
      workspaceDir: args.workspaceDir,
      asOfDate: args.asOfDate,
      offline: args.offline,
      dosApiKey,
      dosBaseUrl: process.env.DOS_LAW_BASE_URL || DEFAULT_DOS_LAW_BASE_URL,
      allowLoopback: false,
    });

    if (args.format === "json") {
      console.log(JSON.stringify(redactDeep(report, secrets), null, 2));
    } else {
      console.log(
        formatJetBrainsOutput(report, {
          useAbsolutePath: args.format === "jetbrains",
          secretsToRedact: secrets,
        })
      );
    }

    if (report.summary.errors > 0) {
      process.exitCode = 1;
    } else if (
      args.failOnIssues &&
      (report.summary.superseded > 0 ||
        report.summary.expired > 0 ||
        report.summary.driftAlerts > 0 ||
        report.summary.invalid > 0)
    ) {
      process.exitCode = 2;
    }
  } catch (err) {
    console.error(redactSecrets(`Fatal error: ${err?.message || String(err)}`, secrets));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main();
}
