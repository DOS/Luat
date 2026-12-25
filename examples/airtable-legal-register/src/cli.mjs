#!/usr/bin/env node
/**
 * CLI entrypoint for `examples/airtable-legal-register`.
 *
 * Usage:
 *   node src/cli.mjs --offline --watchlist watchlist.example.json
 *   node src/cli.mjs --dry-run --watchlist watchlist.example.json
 *   node src/cli.mjs --watchlist watchlist.example.json --as-of 2026-07-01
 *
 * @license Apache-2.0
 */

import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  DEFAULT_AIRTABLE_API_BASE_URL,
  DEFAULT_DOS_LAW_BASE_URL,
  redactSecrets,
} from "./security.mjs";
import { syncWatchlistToAirtable } from "./sync.mjs";

function printHelp() {
  console.log(`DOS Legal Core -> Airtable Legal Register Sync (v0.51.0)

Usage:
  node src/cli.mjs [options]

Options:
  --watchlist <path>   Path to watchlist JSON (default: watchlist.example.json)
  --as-of <YYYY-MM-DD> Override point-in-time evaluation date (defaults to Asia/Ho_Chi_Minh today)
  --table <nameOrId>   Override Airtable table name or ID (default: AIRTABLE_TABLE_NAME or "Legal Register")
  --offline            Offline dry-run (zero network requests; uses #545-aligned sample fixtures)
  --dry-run            Fetch live DOS Legal Core data, preview Airtable batch payloads without writing
  --json               Print full JSON report to stdout
  --help               Show this help text

Environment variables:
  DOS_API_KEY            DOS.AI API key (required unless --offline)
  AIRTABLE_PAT           Airtable Personal Access Token (required for live sync)
  AIRTABLE_BASE_ID       Target Airtable Base ID ("app...", required for live sync)
  AIRTABLE_TABLE_NAME    Target Airtable Table ID ("tbl...") or name (default: "Legal Register")
  DOS_LAW_BASE_URL       Optional allowlisted DOS API URL (default: https://api.dos.ai/v1/law)
  AIRTABLE_API_BASE_URL  Optional allowlisted Airtable API URL (default: https://api.airtable.com/v0)
`);
}

export function parseCliArgs(argv) {
  const args = {
    watchlistPath: "watchlist.example.json",
    asOfDate: null,
    tableName: null,
    dryRun: false,
    offline: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--offline") {
      args.offline = true;
      args.dryRun = true;
    } else if (token === "--dry-run") {
      args.dryRun = true;
    } else if (token === "--json") {
      args.json = true;
    } else if (token === "--watchlist") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--watchlist requires a file path");
      }
      args.watchlistPath = next;
      i += 1;
    } else if (token === "--as-of") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--as-of requires a YYYY-MM-DD date");
      }
      args.asOfDate = next;
      i += 1;
    } else if (token === "--table") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--table requires an Airtable table name or ID");
      }
      args.tableName = next;
      i += 1;
    } else {
      throw new Error(`Unknown CLI argument: ${token}`);
    }
  }

  return args;
}

async function main() {
  const dosApiKey = process.env.DOS_API_KEY || "";
  const airtablePat = process.env.AIRTABLE_PAT || "";
  const secrets = [dosApiKey, airtablePat].filter(Boolean);

  try {
    const args = parseCliArgs(process.argv.slice(2));
    if (args.help) {
      printHelp();
      process.exit(0);
    }

    const fullPath = resolve(process.cwd(), args.watchlistPath);
    const raw = readFileSync(fullPath, "utf8");
    const watchlist = JSON.parse(raw);

    const envBaseId = (process.env.AIRTABLE_BASE_ID || "").trim();
    if (!args.dryRun && !args.offline && !envBaseId) {
      throw new Error("AIRTABLE_BASE_ID environment variable is required for live sync");
    }

    const tableName = (args.tableName || process.env.AIRTABLE_TABLE_NAME || "Legal Register").trim();

    const report = await syncWatchlistToAirtable({
      watchlist,
      asOfDate: args.asOfDate,
      dryRun: args.dryRun,
      offline: args.offline,
      dosApiKey,
      dosBaseUrl: process.env.DOS_LAW_BASE_URL || DEFAULT_DOS_LAW_BASE_URL,
      airtablePat,
      airtableBaseId: envBaseId || "app00000000000000",
      airtableTableName: tableName,
      airtableBaseUrl: process.env.AIRTABLE_API_BASE_URL || DEFAULT_AIRTABLE_API_BASE_URL,
      allowLoopback: false,
    });

    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(
        `[${report.mode}] as_of=${report.asOfDate} base=${report.baseId} table="${report.tableName}" ` +
          `total=${report.counts.total} created=${report.counts.created} updated=${report.counts.updated} ` +
          `unchanged=${report.counts.unchanged} dryRun=${report.counts.dryRun} ` +
          `driftAlerts=${report.counts.driftAlerts} errors=${report.counts.errors}`
      );
      for (const item of report.results) {
        const alertTag = item.hasDriftAlert ? " [DRIFT ALERT]" : "";
        console.log(`  - ${item.action}: ${item.externalKey} (${item.itemType})${alertTag}`);
      }
      for (const err of report.errors) {
        console.error(`  ! error (${err.externalKey}): ${err.message}`);
      }
      console.log(`\nDisclaimer (EN): ${report.disclaimer.en}`);
      console.log(`Miễn trừ (VI): ${report.disclaimer.vi}`);
    }

    if (report.counts.errors > 0) {
      process.exitCode = 1;
    }
  } catch (err) {
    console.error(redactSecrets(`Fatal error: ${err?.message || String(err)}`, secrets));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main();
}
