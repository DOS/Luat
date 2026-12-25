#!/usr/bin/env node
/**
 * CLI entrypoint for `examples/confluence-legal-sync`.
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
import { DEFAULT_CONFLUENCE_PAGE_TITLE } from "./confluence-client.mjs";
import { DEFAULT_DOS_LAW_BASE_URL, redactSecrets } from "./security.mjs";
import { syncWatchlistToConfluence } from "./sync.mjs";

function printHelp() {
  console.log(`DOS Legal Core -> Confluence Cloud Legal Knowledge Base Sync (v0.49.0)

Usage:
  node src/cli.mjs [options]

Options:
  --watchlist <path>     Path to watchlist JSON (default: watchlist.example.json)
  --as-of <YYYY-MM-DD>   Override point-in-time evaluation date (defaults to Asia/Ho_Chi_Minh today)
  --space-id <id>        Override numeric Confluence Space ID (default: CONFLUENCE_SPACE_ID)
  --page-id <id>         Override numeric Confluence Page ID (default: CONFLUENCE_PAGE_ID)
  --title <title>        Override Confluence Page Title (default: CONFLUENCE_PAGE_TITLE)
  --offline              Offline dry-run (zero network requests; uses #545-aligned sample fixtures)
  --dry-run              Fetch live DOS Legal Core data, render XHTML preview without writing to Confluence
  --json                 Print full JSON report (including rendered Storage Format XHTML) to stdout
  --help                 Show this help text

Environment variables:
  DOS_API_KEY            DOS.AI API key (required unless --offline)
  CONFLUENCE_BASE_URL    Allowlisted Confluence Cloud v2 URL: https://<site>.atlassian.net/wiki/api/v2
  CONFLUENCE_EMAIL       Atlassian account email for Basic auth (required for live sync)
  CONFLUENCE_API_TOKEN   Atlassian API token for Basic auth (required for live sync)
  CONFLUENCE_SPACE_ID    Numeric Confluence Space ID (required for space+title lookup or creation)
  CONFLUENCE_PAGE_ID     Optional numeric Confluence Page ID (direct update target)
  CONFLUENCE_PARENT_ID   Optional numeric parent page ID when creating a new page
  CONFLUENCE_PAGE_TITLE  Optional Confluence page title
  DOS_LAW_BASE_URL       Optional allowlisted DOS API URL (default: https://api.dos.ai/v1/law)
`);
}

export function parseCliArgs(argv) {
  const args = {
    watchlistPath: "watchlist.example.json",
    asOfDate: null,
    spaceId: null,
    pageId: null,
    title: null,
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
    } else if (token === "--space-id") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--space-id requires a numeric Confluence Space ID");
      }
      args.spaceId = next;
      i += 1;
    } else if (token === "--page-id") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--page-id requires a numeric Confluence Page ID");
      }
      args.pageId = next;
      i += 1;
    } else if (token === "--title") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--title requires a page title");
      }
      args.title = next;
      i += 1;
    } else {
      throw new Error(`Unknown CLI argument: ${token}`);
    }
  }

  return args;
}

async function main() {
  const dosApiKey = process.env.DOS_API_KEY || "";
  const confluenceEmail = process.env.CONFLUENCE_EMAIL || "";
  const confluenceApiToken = process.env.CONFLUENCE_API_TOKEN || "";
  const basicAuthValue =
    confluenceEmail && confluenceApiToken
      ? Buffer.from(`${confluenceEmail.trim()}:${confluenceApiToken.trim()}`, "utf8").toString("base64")
      : "";
  const secrets = [dosApiKey, confluenceApiToken, basicAuthValue].filter(Boolean);

  try {
    const args = parseCliArgs(process.argv.slice(2));
    if (args.help) {
      printHelp();
      process.exit(0);
    }

    const fullPath = resolve(process.cwd(), args.watchlistPath);
    const raw = readFileSync(fullPath, "utf8");
    const watchlist = JSON.parse(raw);

    const confluenceBaseUrl = (process.env.CONFLUENCE_BASE_URL || "").trim();
    const spaceId = (args.spaceId || process.env.CONFLUENCE_SPACE_ID || "").trim() || null;
    const pageId = (args.pageId || process.env.CONFLUENCE_PAGE_ID || "").trim() || null;
    const parentId = (process.env.CONFLUENCE_PARENT_ID || "").trim() || null;
    const pageTitle =
      (args.title || process.env.CONFLUENCE_PAGE_TITLE || DEFAULT_CONFLUENCE_PAGE_TITLE).trim();

    if (!args.dryRun && !args.offline) {
      if (!confluenceBaseUrl) {
        throw new Error(
          "CONFLUENCE_BASE_URL environment variable (https://<site>.atlassian.net/wiki/api/v2) is required for live sync"
        );
      }
      if (!confluenceEmail.trim()) {
        throw new Error("CONFLUENCE_EMAIL environment variable is required for live sync");
      }
      if (!confluenceApiToken.trim()) {
        throw new Error("CONFLUENCE_API_TOKEN environment variable is required for live sync");
      }
      if (!pageId && !spaceId) {
        throw new Error(
          "CONFLUENCE_PAGE_ID or CONFLUENCE_SPACE_ID environment variable (or --page-id / --space-id) is required for live sync"
        );
      }
    }

    const report = await syncWatchlistToConfluence({
      watchlist,
      asOfDate: args.asOfDate,
      dryRun: args.dryRun,
      offline: args.offline,
      dosApiKey,
      dosBaseUrl: process.env.DOS_LAW_BASE_URL || DEFAULT_DOS_LAW_BASE_URL,
      confluenceBaseUrl,
      confluenceEmail,
      confluenceApiToken,
      confluenceSpaceId: spaceId,
      confluencePageId: pageId,
      confluenceParentId: parentId,
      pageTitle,
      allowLoopback: false,
    });

    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      const versionTag =
        report.page.versionNumber !== null ? ` v${report.page.versionNumber}` : "";
      console.log(
        `[${report.mode}] as_of=${report.asOfDate} action=${report.page.action}${versionTag} ` +
          `title="${report.page.title}" total=${report.counts.total} ` +
          `driftAlerts=${report.counts.driftAlerts} errors=${report.counts.errors} ` +
          `syncHash=${report.syncHash.slice(0, 12)}...`
      );
      for (const item of report.records) {
        const alertTag = item.hasDriftAlert ? " [DRIFT ALERT]" : "";
        console.log(`  - ${item.externalKey} (${item.itemType}): ${item.effectivenessStatus}${alertTag}`);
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
