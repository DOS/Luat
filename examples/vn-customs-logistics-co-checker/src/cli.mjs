#!/usr/bin/env node
/**
 * Zero-dependency CLI for `examples/vn-customs-logistics-co-checker`.
 *
 * Usage:
 *   node src/cli.mjs --offline
 *   node src/cli.mjs --offline --format json
 *   node src/cli.mjs --offline --format markdown
 *   node src/cli.mjs --offline --format csv
 *   node src/cli.mjs --offline --input samples/commercial-invoice-batch.json --format markdown
 *   node src/cli.mjs --serve --offline --host 127.0.0.1 --port 8789
 *
 * @license Apache-2.0
 */

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createVnCustomsCoChecker } from "./checker.mjs";
import { formatCsvReport, formatJsonReport, formatMarkdownReport } from "./reporters.mjs";
import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_API_BASE_URL,
  PACKAGE_VERSION,
  redactSecrets,
} from "./security.mjs";
import { createCustomsCheckerHttpServer } from "./server.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SAMPLES_DIR = resolve(__dirname, "..", "samples");

function parseArgs(argv) {
  const opts = {
    offline: false,
    format: "summary",
    serve: false,
    failOnHold: false,
    verifyCitations: false,
    help: false,
    input: null,
    out: null,
    host: process.env.CHECKER_HOST || "127.0.0.1",
    port: Number(process.env.CHECKER_PORT || 8789),
  };

  const requireValue = (flag, nextVal) => {
    if (!nextVal || nextVal.startsWith("-")) {
      throw new Error(`Missing value for flag "${flag}".`);
    }
    return nextVal;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--offline") opts.offline = true;
    else if (arg === "--json") opts.format = "json";
    else if (arg === "--markdown" || arg === "--md") opts.format = "markdown";
    else if (arg === "--csv") opts.format = "csv";
    else if (arg === "--format") opts.format = String(requireValue(arg, argv[++i])).toLowerCase();
    else if (arg === "--serve") opts.serve = true;
    else if (arg === "--fail-on-hold") opts.failOnHold = true;
    else if (arg === "--verify-citations") opts.verifyCitations = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--input") opts.input = requireValue(arg, argv[++i]);
    else if (arg === "--out") opts.out = requireValue(arg, argv[++i]);
    else if (arg === "--host") opts.host = requireValue(arg, argv[++i]);
    else if (arg === "--port") {
      const p = Number(requireValue(arg, argv[++i]));
      if (!Number.isInteger(p) || p < 0 || p > 65535) {
        throw new Error(`Invalid port value: ${argv[i]}`);
      }
      opts.port = p;
    } else {
      throw new Error(`Unknown CLI argument: "${arg}". Run with --help for usage.`);
    }
  }
  return opts;
}

function printHelp() {
  console.log(`vn-customs-logistics-co-checker v${PACKAGE_VERSION}
Zero-dependency Vietnam Customs, Logistics HS & 21-FTA C/O Batch Compliance Checker

Usage:
  node src/cli.mjs --offline                          Run offline demo against samples/vnaccs-shipment-batch.csv
  node src/cli.mjs --offline --format <json|markdown|csv>
                                                      Render offline demo in JSON, Markdown, or formula-safe CSV
  node src/cli.mjs --input <file.csv|file.json> [--offline] [--format json|markdown|csv] [--out <file>] [--fail-on-hold]
                                                      Check a VNACCS CSV or commercial invoice JSON batch
  node src/cli.mjs --serve [--offline] [--host 127.0.0.1] [--port 8789]
                                                      Start local HTTP compliance checker server
`);
}

function formatSummaryText(report) {
  const out = [];
  out.push(
    `[${report.mode}_demo] vn-customs-logistics-co-checker v${PACKAGE_VERSION} (decision=${report.decision} | lines=${report.counts.total}: ALLOW=${report.counts.allow}, WARN=${report.counts.warn}, HOLD=${report.counts.hold})`,
  );
  out.push(
    `Totals (VND): CIF=${report.totals.total_cif_vnd.toLocaleString("en-US")} | MFN_TAX=${report.totals.total_mfn_tax_vnd.toLocaleString("en-US")} | CLAIMED_TAX=${report.totals.total_claimed_tax_vnd.toLocaleString("en-US")} | ELIGIBLE_SAVINGS=${report.totals.total_mfn_vs_claimed_savings_vnd.toLocaleString("en-US")} | HELD_SAVINGS=${(report.totals.total_held_ineligible_savings_vnd ?? 0).toLocaleString("en-US")} | EXTRA_FTA_SAVINGS=${report.totals.total_additional_potential_savings_vnd.toLocaleString("en-US")}`,
  );
  for (const item of report.lines) {
    const codes = item.findings.map((f) => f.code).join(",") || "OK";
    const savStr =
      item.savings_eligible === false && (item.mfn_vs_claimed_savings_vnd ?? 0) > 0
        ? `0 VND (held: ${item.mfn_vs_claimed_savings_vnd.toLocaleString("en-US")} VND)`
        : `${(item.mfn_vs_claimed_savings_vnd ?? 0).toLocaleString("en-US")} VND`;
    out.push(
      `- ${item.line_id} (${item.hs_code_formatted}, ${item.origin_country ?? "?"}): decision=${item.decision} | fta=${item.fta_claimed} | co=${item.co_form ?? "NONE"} | savings=${savStr} | findings=${codes}`,
    );
  }
  out.push(`Disclaimer (EN): ${BILINGUAL_DISCLAIMER.en}`);
  out.push(`Miễn trừ (VI): ${BILINGUAL_DISCLAIMER.vi}`);
  return out.join("\n");
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const offline = opts.offline || process.env.CHECKER_OFFLINE === "true";
  const envFx = process.env.CHECKER_DEFAULT_FX_RATE_VND
    ? Number(process.env.CHECKER_DEFAULT_FX_RATE_VND)
    : undefined;

  const checker = createVnCustomsCoChecker({
    offline,
    baseUrl: process.env.DOS_LAW_BASE_URL || DEFAULT_API_BASE_URL,
    apiKey: process.env.DOS_API_KEY || "",
    webhookSecret: process.env.CHECKER_WEBHOOK_SECRET || "",
    defaultFxRateVnd: Number.isFinite(envFx) && envFx > 0 ? envFx : undefined,
  });

  if (opts.serve) {
    const loopbackHosts = new Set(["127.0.0.1", "localhost", "::1"]);
    if (!offline && !loopbackHosts.has(opts.host.toLowerCase()) && !checker.webhookSecret) {
      throw new Error(
        `Refusing to bind non-loopback host "${opts.host}" in live mode without CHECKER_WEBHOOK_SECRET configured.`,
      );
    }
    const server = createCustomsCheckerHttpServer(checker, {
      requireWebhookSignature: Boolean(checker.webhookSecret),
    });
    await new Promise((resolveListen, rejectListen) => {
      server.once("error", rejectListen);
      server.listen(opts.port, opts.host, resolveListen);
    });
    const addr = server.address();
    console.log(
      `[vn-customs-logistics-co-checker] Listening on http://${opts.host}:${addr.port} (offline=${offline})`,
    );
    return;
  }

  const inputPath = opts.input
    ? resolve(opts.input)
    : offline
      ? join(SAMPLES_DIR, "vnaccs-shipment-batch.csv")
      : null;

  if (!inputPath) {
    console.error("Error: Pass --offline to run the offline sample batch, or specify --input <file> / --serve.");
    printHelp();
    process.exitCode = 1;
    return;
  }

  const rawContent = readFileSync(inputPath, "utf8");
  const isBundledDemo = !opts.input && offline;
  const nowMs = isBundledDemo ? Date.parse("2026-07-15T09:00:00+07:00") : Date.now();
  const report = await checker.checkBatch(rawContent, {
    verifyStatutoryCitations: opts.verifyCitations,
    nowMs,
  });

  const VALID_FORMATS = new Set(["summary", "json", "markdown", "md", "csv"]);
  if (!VALID_FORMATS.has(opts.format)) {
    console.error(`Error: Unsupported --format "${opts.format}". Expected summary, json, markdown, or csv.`);
    process.exitCode = 1;
    return;
  }

  const secrets = checker.getSecretsToRedact();
  let rendered;
  if (opts.format === "json") {
    rendered = formatJsonReport(report, secrets);
  } else if (opts.format === "markdown" || opts.format === "md") {
    rendered = formatMarkdownReport(report, secrets);
  } else if (opts.format === "csv") {
    rendered = formatCsvReport(report, secrets);
  } else {
    rendered = redactSecrets(formatSummaryText(report), secrets);
  }

  if (opts.out) {
    writeFileSync(resolve(opts.out), rendered, "utf8");
  } else {
    console.log(rendered);
  }

  if (opts.failOnHold && report.decision === "HOLD") {
    process.exitCode = 2;
  }
}

main().catch((err) => {
  console.error(redactSecrets(err instanceof Error ? err.message : String(err)));
  process.exitCode = 1;
});
