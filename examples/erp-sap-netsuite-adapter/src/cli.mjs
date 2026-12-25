#!/usr/bin/env node
/**
 * CLI entrypoint for `examples/erp-sap-netsuite-adapter`.
 *
 * Usage:
 *   node src/cli.mjs --offline --input compliance-sample.example.json
 *   node src/cli.mjs --dry-run --input compliance-sample.example.json --as-of 2026-07-01
 *   node src/cli.mjs --serve --audit-only --host 127.0.0.1 --port 8787
 *
 * @license Apache-2.0
 */

import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  DEFAULT_API_BASE_URL,
  createSapNetSuiteHttpServer,
  redactSecrets,
  runCompliancePipeline,
} from "./adapter.mjs";

function printHelp() {
  console.log(`DOS Legal Core <-> SAP Business One & Oracle NetSuite Compliance Adapter (v0.50.0)

Usage:
  node src/cli.mjs [options]

Options:
  --input <path>       Path to compliance manifest JSON (default: compliance-sample.example.json)
  --as-of <YYYY-MM-DD> Override evaluation date (defaults to manifest as_of_date or Vietnam today)
  --offline            Offline dry-run (zero network requests; uses #545-aligned deterministic fixtures)
  --dry-run            Fetch live DOS Legal Core compliance results without mutating ERP records
  --serve              Start loopback-bound zero-dependency HTTP adapter & HMAC webhook server
  --audit-only         In --serve mode, emit verified Legal Watch ERP actions as JSONL audit lines
                       (for production ERP write-back, instantiate createSapNetSuiteHttpServer with onLegalWatchAction)
  --base-currency <ccy> Explicit ERP local/base currency (e.g. VND or USD; default: ERP_BASE_CURRENCY)
  --host <addr>        HTTP server bind host (default: ERP_ADAPTER_HOST or 127.0.0.1)
  --port <num>         HTTP server bind port (default: ERP_ADAPTER_PORT or 8787)
  --json               Print full JSON report to stdout
  --help               Show this help text

Environment variables:
  DOS_API_KEY                DOS.AI API key (required unless --offline)
  DOS_LAW_BASE_URL           Allowlisted DOS API URL (default: https://api.dos.ai/v1/law)
  ERP_BASE_CURRENCY          Optional explicit ERP local/base currency (e.g. VND or USD)
  DOS_LEGAL_WEBHOOK_SECRET   HMAC-SHA256 secret for X-DOS-Legal-Signature (>= 16 chars)
  SAP_B1_WEBHOOK_SECRET      HMAC-SHA256 secret for X-SAP-Signature (>= 16 chars)
  NETSUITE_WEBHOOK_SECRET    HMAC-SHA256 secret for X-NetSuite-Signature (>= 16 chars)
`);
}

function parsePortValue(raw, sourceLabel) {
  const str = String(raw ?? "").trim();
  if (!/^\d+$/.test(str)) {
    throw new Error(`${sourceLabel} must be an integer port number between 0 and 65535`);
  }
  const parsed = Number(str);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new Error(`${sourceLabel} must be between 0 and 65535`);
  }
  return parsed;
}

export function parseCliArgs(argv) {
  const args = {
    inputPath: "compliance-sample.example.json",
    asOfDate: null,
    offline: false,
    dryRun: false,
    serve: false,
    auditOnly: false,
    baseCurrency: null,
    host: null,
    port: null,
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
    } else if (token === "--serve") {
      args.serve = true;
    } else if (token === "--audit-only") {
      args.auditOnly = true;
    } else if (token === "--json") {
      args.json = true;
    } else if (token === "--input") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--input requires a file path");
      }
      args.inputPath = next;
      i += 1;
    } else if (token === "--as-of") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--as-of requires a YYYY-MM-DD date");
      }
      args.asOfDate = next;
      i += 1;
    } else if (token === "--base-currency") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--base-currency requires a 3-letter currency code (e.g. VND or USD)");
      }
      args.baseCurrency = next;
      i += 1;
    } else if (token === "--host") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--host requires a bind address");
      }
      args.host = next;
      i += 1;
    } else if (token === "--port") {
      const next = argv[i + 1];
      if (!next) {
        throw new Error("--port requires an integer port number");
      }
      args.port = parsePortValue(next, "--port");
      i += 1;
    } else {
      throw new Error(`Unknown CLI argument: ${token}`);
    }
  }

  return args;
}

async function main() {
  const apiKey = process.env.DOS_API_KEY || "";
  const dosLegalWebhookSecret = process.env.DOS_LEGAL_WEBHOOK_SECRET || null;
  const sapWebhookSecret = process.env.SAP_B1_WEBHOOK_SECRET || null;
  const netsuiteWebhookSecret = process.env.NETSUITE_WEBHOOK_SECRET || null;
  const secrets = [apiKey, dosLegalWebhookSecret, sapWebhookSecret, netsuiteWebhookSecret].filter(
    Boolean,
  );

  try {
    const args = parseCliArgs(process.argv.slice(2));
    if (args.help) {
      printHelp();
      process.exit(0);
    }

    if (args.serve) {
      const host = args.host || process.env.ERP_ADAPTER_HOST || "127.0.0.1";
      const port =
        args.port !== null
          ? args.port
          : parsePortValue(process.env.ERP_ADAPTER_PORT || "8787", "ERP_ADAPTER_PORT");

      const auditHandler =
        args.auditOnly || args.offline
          ? async (payload) => {
              console.log(
                JSON.stringify({
                  audit_sink: args.offline ? "offline_stdout" : "audit_only_stdout",
                  delivery_id: payload.deliveryId,
                  event_type: payload.event?.event_type ?? null,
                  erp_action: payload.erp_action,
                }),
              );
            }
          : null;

      const erpBaseCurrency = args.baseCurrency || process.env.ERP_BASE_CURRENCY || null;
      const server = createSapNetSuiteHttpServer({
        apiKey,
        baseUrl: process.env.DOS_LAW_BASE_URL || DEFAULT_API_BASE_URL,
        offline: args.offline,
        erpBaseCurrency,
        sapWebhookSecret,
        netsuiteWebhookSecret,
        dosLegalWebhookSecret,
        onLegalWatchAction: auditHandler,
        requireLegalWatchActionHandler: true,
      });
      server.listen(port, host, () => {
        const addr = server.address();
        const boundPort = typeof addr === "object" && addr ? addr.port : port;
        console.log(
          `[erp-sap-netsuite-adapter] listening on http://${host}:${boundPort} ` +
            `(offline=${args.offline}, legal_watch_sink=${auditHandler ? "stdout_audit" : "unconfigured_fail_closed"})`,
        );
      });
      return;
    }

    const fullPath = resolve(process.cwd(), args.inputPath);
    const manifest = JSON.parse(readFileSync(fullPath, "utf8"));
    const report = await runCompliancePipeline({
      manifest,
      asOfDate: args.asOfDate,
      offline: args.offline,
      apiKey,
      baseUrl: process.env.DOS_LAW_BASE_URL || DEFAULT_API_BASE_URL,
      allowLoopbackHttp: false,
      erpBaseCurrency: args.baseCurrency || process.env.ERP_BASE_CURRENCY || null,
    });

    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(
        `[${report.mode}] as_of=${report.as_of_date} sap_b1=${report.counts.sap_b1_checked} ` +
          `netsuite=${report.counts.netsuite_checked} allow=${report.counts.gates_allow} ` +
          `dossier=${report.counts.gates_allow_with_dossier} hold=${report.counts.gates_hold} ` +
          `hs_ok=${report.counts.hs_shipments_calculated} tthc_drift=${report.counts.tthc_drift_alerts}/${report.counts.tthc_checked} ` +
          `webhooks_ok=${report.counts.webhooks_verified}`,
      );
      for (const proc of report.tthc_results) {
        const status = proc.result.ok
          ? proc.result.data.has_drift_alert
            ? "DRIFT_ALERT"
            : "OK"
          : `ERROR:${proc.result.error?.code}`;
        console.log(`  - TTHC ${proc.code}: ${status}`);
      }
      console.log(`\nDisclaimer (EN): ${report.disclaimer.en}`);
      console.log(`Miễn trừ (VI): ${report.disclaimer.vi}`);
    }

    if (
      report.counts.gates_upstream_error > 0 ||
      report.counts.hs_shipments_failed > 0 ||
      report.counts.tthc_failed > 0 ||
      report.counts.webhooks_failed > 0
    ) {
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
