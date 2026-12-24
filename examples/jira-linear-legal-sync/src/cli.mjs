#!/usr/bin/env node
/**
 * Zero-dependency CLI for `examples/jira-linear-legal-sync`.
 *
 * Modes:
 *   --offline --dry-run [--provider jira|linear|both] [--events <path>] [--as-of-date YYYY-MM-DD] [--json]
 *   --serve [--provider jira|linear|both] [--host 127.0.0.1] [--port 8787] [--path /webhooks/dos-legal] [--dry-run]
 *
 * @license Apache-2.0
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  DEFAULT_LINEAR_API_URL,
  assertStrongSecret,
  redactSecrets,
} from "./security.mjs";
import { syncEventsBatch, validateProvider } from "./sync.mjs";
import { createWebhookServer } from "./server.mjs";

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_EVENTS_PATH = resolve(MODULE_DIR, "..", "events.example.json");

export function parseCliArgs(argv) {
  const opts = {
    offline: false,
    dryRun: false,
    serve: false,
    json: false,
    help: false,
    provider: process.env.SYNC_PROVIDER || "both",
    eventsPath: null,
    asOfDate: null,
    host: process.env.WEBHOOK_HOST || "127.0.0.1",
    port: Number.parseInt(process.env.WEBHOOK_PORT || "8787", 10),
    webhookPath: process.env.WEBHOOK_PATH || "/webhooks/dos-legal",
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--offline") {
      opts.offline = true;
    } else if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--serve") {
      opts.serve = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--provider" && argv[i + 1]) {
      opts.provider = argv[++i];
    } else if (arg.startsWith("--provider=")) {
      opts.provider = arg.slice("--provider=".length);
    } else if (arg === "--events" && argv[i + 1]) {
      opts.eventsPath = argv[++i];
    } else if (arg.startsWith("--events=")) {
      opts.eventsPath = arg.slice("--events=".length);
    } else if (arg === "--as-of-date" && argv[i + 1]) {
      opts.asOfDate = argv[++i];
    } else if (arg.startsWith("--as-of-date=")) {
      opts.asOfDate = arg.slice("--as-of-date=".length);
    } else if (arg === "--host" && argv[i + 1]) {
      opts.host = argv[++i];
    } else if (arg.startsWith("--host=")) {
      opts.host = arg.slice("--host=".length);
    } else if (arg === "--port" && argv[i + 1]) {
      opts.port = Number.parseInt(argv[++i], 10);
    } else if (arg.startsWith("--port=")) {
      opts.port = Number.parseInt(arg.slice("--port=".length), 10);
    } else if (arg === "--path" && argv[i + 1]) {
      opts.webhookPath = argv[++i];
    } else if (arg.startsWith("--path=")) {
      opts.webhookPath = arg.slice("--path=".length);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  opts.provider = validateProvider(opts.provider);
  if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) {
    throw new Error(`Invalid port "${opts.port}". Expected an integer between 0 and 65535.`);
  }
  return opts;
}

function printUsage() {
  process.stdout.write(
    [
      "Usage: jira-linear-legal-sync [options]",
      "",
      "Options:",
      "  --offline               Use local events.example.json fixtures (implies --dry-run)",
      "  --dry-run               Build Jira ADF / Linear GraphQL payloads without HTTP calls",
      "  --provider <target>     Target tracker: jira | linear | both (default: both)",
      "  --events <path>         Path to JSON file containing WebhookEvent object or array",
      "  --as-of-date YYYY-MM-DD Override Asia/Ho_Chi_Minh statutory query date",
      "  --serve                 Start the signed DOS Legal Watch HMAC webhook HTTP server",
      "  --host <host>           Webhook listen host (default: 127.0.0.1)",
      "  --port <port>           Webhook listen port (default: 8787)",
      "  --path <path>           Webhook route path (default: /webhooks/dos-legal)",
      "  --json                  Emit structured JSON output",
      "  -h, --help              Show this help message",
      "",
    ].join("\n"),
  );
}

function formatHumanReport(report) {
  const lines = [
    `[${report.mode}] DOS Legal Watch -> Jira Cloud & Linear Sync`,
    `Provider: ${report.provider} | As-of Date (Asia/Ho_Chi_Minh): ${report.asOfDate}`,
    `Events: ${report.counts.total} | Created: ${report.counts.created} | Updated: ${report.counts.updated} | Unchanged: ${report.counts.unchanged} | Dry-run: ${report.counts.dry_run}`,
    "",
  ];

  for (const item of report.results) {
    const providerSummary = item.providers
      .map((p) => `${p.provider}:${p.action}${p.issueKey ? `(${p.issueKey})` : p.identifier ? `(${p.identifier})` : ""}`)
      .join(", ");
    lines.push(
      `- [${item.eventType}] ${item.externalKey} | label=${item.externalLabel} | deadline=${item.statutoryDeadline ?? "n/a"} | hash=${item.syncHash.slice(0, 12)} | ${providerSummary}`,
    );
  }

  lines.push(
    "",
    `Disclaimer (EN): ${report.disclaimer.en}`,
    `Miễn trừ (VI): ${report.disclaimer.vi}`,
    "",
  );
  return lines.join("\n");
}

function buildProviderEnvConfig(env = process.env) {
  return {
    jira: {
      baseUrl: env.JIRA_BASE_URL,
      email: env.JIRA_EMAIL,
      apiToken: env.JIRA_API_TOKEN,
      projectKey: env.JIRA_PROJECT_KEY || "LEGAL",
      issueType: env.JIRA_ISSUE_TYPE || "Task",
    },
    linear: {
      apiUrl: env.LINEAR_API_URL || DEFAULT_LINEAR_API_URL,
      apiKey: env.LINEAR_API_KEY,
      teamId: env.LINEAR_TEAM_ID || "00000000-0000-4000-8000-000000000000",
    },
  };
}

export async function runCli(argv = process.argv.slice(2), env = process.env) {
  const activeSecrets = [
    env.DOS_LEGAL_WEBHOOK_SECRET,
    env.JIRA_API_TOKEN,
    env.LINEAR_API_KEY,
  ].filter(Boolean);

  try {
    const opts = parseCliArgs(argv);
    if (opts.help) {
      printUsage();
      return 0;
    }

    const providerConfig = buildProviderEnvConfig(env);

    if (opts.serve) {
      const secret = assertStrongSecret(env.DOS_LEGAL_WEBHOOK_SECRET, "DOS_LEGAL_WEBHOOK_SECRET");
      const server = createWebhookServer({
        secret,
        webhookPath: opts.webhookPath,
        syncOptions: {
          provider: opts.provider,
          dryRun: opts.dryRun || opts.offline,
          jira: providerConfig.jira,
          linear: providerConfig.linear,
        },
        secretsToRedact: activeSecrets,
      });

      await new Promise((resolveListen, rejectListen) => {
        server.once("error", rejectListen);
        server.listen(opts.port, opts.host, () => resolveListen());
      });

      const addr = server.address();
      const listenPort = typeof addr === "object" && addr ? addr.port : opts.port;
      const summary = {
        status: "listening",
        url: `http://${opts.host}:${listenPort}${opts.webhookPath}`,
        healthz: `http://${opts.host}:${listenPort}/healthz`,
        provider: opts.provider,
        dryRun: opts.dryRun || opts.offline,
      };
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
      } else {
        process.stdout.write(
          `DOS Legal Watch webhook server listening on ${summary.url} (provider=${summary.provider}, dryRun=${summary.dryRun})\n`,
        );
      }
      return 0;
    }

    const eventsFile = opts.eventsPath ? resolve(opts.eventsPath) : DEFAULT_EVENTS_PATH;
    const events = JSON.parse(readFileSync(eventsFile, "utf8"));
    const report = await syncEventsBatch(events, {
      provider: opts.provider,
      offline: opts.offline,
      dryRun: opts.dryRun,
      asOfDate: opts.asOfDate,
      jira: providerConfig.jira,
      linear: providerConfig.linear,
    });

    const sanitizedReport = redactSecrets(report, activeSecrets);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(sanitizedReport, null, 2)}\n`);
    } else {
      process.stdout.write(formatHumanReport(sanitizedReport));
    }
    return 0;
  } catch (err) {
    const safeMsg = redactSecrets(err instanceof Error ? err.message : String(err), activeSecrets);
    process.stderr.write(`Error: ${safeMsg}\n`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const code = await runCli(process.argv.slice(2), process.env);
  if (code !== 0) {
    process.exit(code);
  }
}
