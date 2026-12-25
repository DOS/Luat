#!/usr/bin/env node
/**
 * CLI entrypoint for `examples/lark-base-legal-sync`.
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
  DEFAULT_DOS_LAW_BASE_URL,
  DEFAULT_LARK_API_BASE_URL,
  redactSecrets,
} from "./security.mjs";
import { syncWatchlistToLarkBase } from "./sync.mjs";

function printHelp() {
  console.log(`DOS Legal Core -> Lark Base (Bitable) Legal Register Sync (v0.50.0)

Usage:
  node src/cli.mjs [options]

Options:
  --watchlist <path>     Path to watchlist JSON (default: watchlist.example.json)
  --as-of <YYYY-MM-DD>   Override point-in-time evaluation date (defaults to Asia/Ho_Chi_Minh today)
  --app-token <token>    Override Lark Bitable app_token (default: LARK_BITABLE_APP_TOKEN)
  --table-id <tbl...>    Override Lark Bitable table_id (default: LARK_BITABLE_TABLE_ID)
  --offline              Offline dry-run (zero network requests; uses #545-aligned sample fixtures)
  --dry-run              Fetch live DOS Legal Core data, preview Lark Bitable batch payloads without writing
  --json                 Print full JSON report to stdout
  --help                 Show this help text

Environment variables:
  DOS_API_KEY              DOS.AI API key (required unless --offline)
  LARK_APP_ID              Lark App ID ("cli_...", required for live sync)
  LARK_APP_SECRET          Lark App Secret (required for live sync)
  LARK_BITABLE_APP_TOKEN   Target Lark Bitable app_token (required for live sync)
  LARK_BITABLE_TABLE_ID    Target Lark Bitable table_id ("tbl...", required for live sync)
  DOS_LAW_BASE_URL         Optional allowlisted DOS API URL (default: https://api.dos.ai/v1/law)
  LARK_API_BASE_URL        Optional allowlisted Lark OpenAPI URL (default: https://open.larksuite.com/open-apis)
`);
}

export function parseCliArgs(argv) {
  const args = {
    watchlistPath: "watchlist.example.json",
    asOfDate: null,
    appToken: null,
    tableId: null,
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
    } else if (token === "--app-token") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--app-token requires a Lark Bitable app_token");
      }
      args.appToken = next;
      i += 1;
    } else if (token === "--table-id") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--table-id requires a Lark Bitable table_id");
      }
      args.tableId = next;
      i += 1;
    } else {
      throw new Error(`Unknown CLI argument: ${token}`);
    }
  }

  return args;
}

async function main() {
  const dosApiKey = process.env.DOS_API_KEY || "";
  const larkAppId = process.env.LARK_APP_ID || "";
  const larkAppSecret = process.env.LARK_APP_SECRET || "";
  const secrets = [dosApiKey, larkAppId, larkAppSecret].filter(Boolean);

  try {
    const args = parseCliArgs(process.argv.slice(2));
    if (args.help) {
      printHelp();
      process.exit(0);
    }

    const fullPath = resolve(process.cwd(), args.watchlistPath);
    const raw = readFileSync(fullPath, "utf8");
    const watchlist = JSON.parse(raw);

    const appToken = (args.appToken || process.env.LARK_BITABLE_APP_TOKEN || "").trim();
    const tableId = (args.tableId || process.env.LARK_BITABLE_TABLE_ID || "").trim();

    if (!args.dryRun && !args.offline) {
      if (!appToken) {
        throw new Error("LARK_BITABLE_APP_TOKEN environment variable (or --app-token) is required for live sync");
      }
      if (!tableId) {
        throw new Error("LARK_BITABLE_TABLE_ID environment variable (or --table-id) is required for live sync");
      }
    }

    const report = await syncWatchlistToLarkBase({
      watchlist,
      asOfDate: args.asOfDate,
      dryRun: args.dryRun,
      offline: args.offline,
      dosApiKey,
      dosBaseUrl: process.env.DOS_LAW_BASE_URL || DEFAULT_DOS_LAW_BASE_URL,
      larkAppId,
      larkAppSecret,
      larkAppToken: appToken || "bascn00000000000000",
      larkTableId: tableId || "tbl00000000000000",
      larkBaseUrl: process.env.LARK_API_BASE_URL || DEFAULT_LARK_API_BASE_URL,
      allowLoopback: false,
    });

    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(
        `[${report.mode}] as_of=${report.asOfDate} appToken=${report.appToken} tableId=${report.tableId} ` +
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
