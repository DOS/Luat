#!/usr/bin/env node
/**
 * Zero-dependency CLI entrypoint for `examples/obsidian-legal-vault`.
 *
 * Usage:
 *   node src/cli.mjs --offline --vault sample-vault
 *   node src/cli.mjs --offline --vault sample-vault --json
 *   node src/cli.mjs --dry-run --vault /path/to/vault --as-of 2026-07-01
 *   node src/cli.mjs --vault /path/to/vault --write --report Legal-Audit-Report.md
 *
 * @license Apache-2.0
 */

import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { auditVault } from "./auditor.mjs";
import { DEFAULT_DOS_LAW_BASE_URL, redactSecrets } from "./security.mjs";

function printHelp() {
  console.log(`DOS Legal Research Vault Citation Auditor for Obsidian (v0.43.0)

Usage:
  node src/cli.mjs [options]

Options:
  --vault <dir>        Path to Obsidian vault directory (default: sample-vault)
  --path <rel>         Limit audit to a specific relative note or folder inside the vault (repeatable)
  --as-of <YYYY-MM-DD> Override point-in-time date (default: today in Asia/Ho_Chi_Minh)
  --offline            Offline dry-run (zero network requests; uses deterministic fixtures)
  --dry-run            Verify live against DOS Legal Core without modifying any vault files
  --write              Update audited notes in-place with safe YAML frontmatter & Obsidian callouts
  --report <rel-path>  Write a vault-wide Markdown dashboard report inside the vault
  --fail-on-issues     Exit with code 2 when superseded, expired, drift-alert, or invalid citations exist
  --json               Print full JSON report to stdout
  --help, -h           Show this help message

Environment variables:
  DOS_API_KEY          DOS.AI API key (required unless --offline)
  DOS_LAW_BASE_URL     Optional allowlisted DOS API URL (default: https://api.dos.ai/v1/law)
`);
}

export function parseCliArgs(argv) {
  const args = {
    vaultDir: "sample-vault",
    includePaths: [],
    asOfDate: null,
    offline: false,
    dryRun: false,
    writeNotes: false,
    writeReportPath: null,
    failOnIssues: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--offline") {
      args.offline = true;
    } else if (token === "--dry-run") {
      args.dryRun = true;
    } else if (token === "--write") {
      args.writeNotes = true;
    } else if (token === "--fail-on-issues") {
      args.failOnIssues = true;
    } else if (token === "--json") {
      args.json = true;
    } else if (token === "--vault") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--vault requires a directory path");
      }
      args.vaultDir = next;
      i += 1;
    } else if (token === "--path") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--path requires a relative note or folder path inside the vault");
      }
      args.includePaths.push(next);
      i += 1;
    } else if (token === "--as-of") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--as-of requires a YYYY-MM-DD date");
      }
      args.asOfDate = next;
      i += 1;
    } else if (token === "--report") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--report requires an in-vault Markdown output path");
      }
      args.writeReportPath = next;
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

    const vaultDir = resolve(process.cwd(), args.vaultDir);
    const report = await auditVault({
      vaultDir,
      includePaths: args.includePaths.length > 0 ? args.includePaths : null,
      asOfDate: args.asOfDate,
      offline: args.offline,
      dryRun: args.dryRun,
      writeNotes: args.writeNotes,
      writeReportPath: args.writeReportPath,
      dosApiKey,
      dosBaseUrl: process.env.DOS_LAW_BASE_URL || DEFAULT_DOS_LAW_BASE_URL,
      allowLoopback: false,
    });

    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(
        `[${report.mode}] as_of=${report.asOfDate} notes=${report.counts.notesScanned} ` +
          `citations=${report.counts.totalCitations} superseded=${report.counts.superseded} ` +
          `driftAlerts=${report.counts.driftAlerts} invalid=${report.counts.invalid} errors=${report.counts.errors}`
      );
      for (const note of report.notes) {
        const tag = note.status === "clean" ? "OK" : note.status.toUpperCase();
        console.log(
          `  - [${tag}] ${note.relPath} (citations=${note.summary.total}, superseded=${note.summary.superseded}, drift=${note.summary.driftAlerts}, invalid=${note.summary.invalid})`
        );
      }
      if (report.writtenReportRelPath) {
        console.log(`  > Wrote vault report: ${report.writtenReportRelPath}`);
      }
      for (const skipped of report.skippedOversized || []) {
        console.warn(
          `  ! skipped oversized note (${skipped.bytes} bytes > ${skipped.maxNoteBytes}): ${skipped.relPath}`
        );
      }
      for (const skipped of report.skippedInvalidEncoding || []) {
        console.warn(`  ! skipped non-UTF-8 note: ${skipped.relPath}`);
      }
      for (const skipped of report.skippedUnreadable || []) {
        console.warn(`  ! skipped unreadable path (${skipped.reason}): ${skipped.relPath}`);
      }
      for (const err of report.errors) {
        console.error(`  ! error (${err.relPath} / ${err.key}): ${err.message}`);
      }
      console.log(`\nDisclaimer (EN): ${report.disclaimer.en}`);
      console.log(`Miễn trừ (VI): ${report.disclaimer.vi}`);
    }

    if (report.counts.errors > 0) {
      process.exitCode = 1;
    } else if (
      args.failOnIssues &&
      (report.counts.superseded > 0 ||
        report.counts.expired > 0 ||
        report.counts.driftAlerts > 0 ||
        report.counts.invalid > 0 ||
        (report.counts.skippedOversized ?? 0) > 0 ||
        (report.counts.skippedInvalidEncoding ?? 0) > 0 ||
        (report.counts.skippedUnreadable ?? 0) > 0)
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
