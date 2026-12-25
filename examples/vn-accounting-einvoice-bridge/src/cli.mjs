#!/usr/bin/env node
/**
 * Zero-dependency CLI for `examples/vn-accounting-einvoice-bridge`.
 *
 * Usage:
 *   node src/cli.mjs --offline
 *   node src/cli.mjs --offline --json
 *   node src/cli.mjs --offline --platform misa_amis --input samples/misa-amis-voucher.json
 *   node src/cli.mjs --serve --offline --audit-only --host 127.0.0.1 --port 8788
 *
 * @license Apache-2.0
 */

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createVnAccountingBridge } from "./bridge.mjs";
import { createBridgeHttpServer } from "./server.mjs";
import { BILINGUAL_DISCLAIMER, DEFAULT_API_BASE_URL, PACKAGE_VERSION } from "./security.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SAMPLES_DIR = resolve(__dirname, "..", "samples");

function parseArgs(argv) {
  const opts = {
    offline: false,
    json: false,
    serve: false,
    auditOnly: false,
    help: false,
    platform: null,
    input: null,
    host: process.env.BRIDGE_HOST || "127.0.0.1",
    port: Number(process.env.BRIDGE_PORT || 8788),
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--offline") opts.offline = true;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--serve") opts.serve = true;
    else if (arg === "--audit-only") opts.auditOnly = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--platform" && argv[i + 1]) opts.platform = argv[++i];
    else if (arg === "--input" && argv[i + 1]) opts.input = argv[++i];
    else if (arg === "--host" && argv[i + 1]) opts.host = argv[++i];
    else if (arg === "--port" && argv[i + 1]) opts.port = Number(argv[++i]);
  }
  return opts;
}

function printHelp() {
  console.log(`vn-accounting-einvoice-bridge v${PACKAGE_VERSION}
Zero-dependency MISA AMIS, Fast Accounting & Base.vn E-Invoice/MST Compliance Bridge

Usage:
  node src/cli.mjs --offline                          Run offline demo across MISA AMIS, Fast & Base.vn fixtures
  node src/cli.mjs --offline --json                   Output offline batch demo as JSON
  node src/cli.mjs --offline --platform <p> --input <file>
                                                      Evaluate one JSON fixture (p: misa_amis|fast_accounting|base_vn)
  node src/cli.mjs --serve [--offline] [--audit-only] [--host 127.0.0.1] [--port 8788]
                                                      Start HTTP webhook & compliance bridge server
`);
}

async function runOfflineDemo(bridge, { json = false } = {}) {
  const nowMs = Date.parse("2026-07-15T09:00:00+07:00");
  const misaPayload = JSON.parse(readFileSync(join(SAMPLES_DIR, "misa-amis-voucher.json"), "utf8"));
  const fastPayload = JSON.parse(
    readFileSync(join(SAMPLES_DIR, "fast-accounting-batch.json"), "utf8"),
  );
  const basePayload = JSON.parse(
    readFileSync(join(SAMPLES_DIR, "base-vn-approval-request.json"), "utf8"),
  );

  const misaResult = await bridge.handlePlatformEvent("misa_amis", misaPayload, { nowMs });
  const fastResult = await bridge.handlePlatformEvent("fast_accounting", fastPayload, { nowMs });
  const baseResult = await bridge.handlePlatformEvent("base_vn", basePayload, { nowMs });
  const tthcClean = await bridge.getProcedure("1.001193", { asOfDate: "2026-07-15", nowMs });
  const tthcDrift = await bridge.getProcedure("2.002043", { asOfDate: "2026-07-15", nowMs });
  const vbhnCheck = await bridge.verifyCitation({
    cited_doc_number: "08/VBHN-BTC",
    claim_text: "Hợp nhất quy định về hóa đơn điện tử",
    as_of_date: "2026-07-15",
  });

  const report = {
    mode: "offline_demo",
    version: PACKAGE_VERSION,
    as_of_date: "2026-07-15",
    platforms: {
      misa_amis: misaResult,
      fast_accounting: fastResult,
      base_vn: baseResult,
    },
    reference_checks: {
      tthc_1_001193_drift: tthcClean.data?.has_drift_alert ?? null,
      tthc_2_002043_drift: tthcDrift.data?.has_drift_alert ?? null,
      vbhn_08_btc_non_operative: vbhnCheck.data?.vbhn?.is_vbhn ?? null,
    },
    disclaimer: BILINGUAL_DISCLAIMER,
  };

  if (json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`[offline_demo] vn-accounting-einvoice-bridge v${PACKAGE_VERSION} (as_of=2026-07-15)`);
  console.log(
    `- MISA AMIS (${misaResult.invoice_ref.invoice_series} ${misaResult.invoice_ref.invoice_number}): decision=${misaResult.decision} | status=${misaResult.voucher_status} | cashless=${misaResult.cashless_gate?.code}`,
  );
  console.log(
    `- Fast Accounting Batch (${fastResult.batch_id}): decision=${fastResult.decision} | counts=ALLOW:${fastResult.counts.allow},WARN:${fastResult.counts.warn},HOLD:${fastResult.counts.hold}`,
  );
  console.log(
    `- Base.vn Request (${baseResult.request_id}): decision=${baseResult.decision} | badge=${baseResult.badge.label_en}`,
  );
  console.log(
    `- DVCQG TTHC #545 Check: 1.001193 drift=${report.reference_checks.tthc_1_001193_drift} | 2.002043 drift=${report.reference_checks.tthc_2_002043_drift} | VBHN warning=${report.reference_checks.vbhn_08_btc_non_operative}`,
  );
  console.log(`Disclaimer (EN): ${BILINGUAL_DISCLAIMER.en}`);
  console.log(`Miễn trừ (VI): ${BILINGUAL_DISCLAIMER.vi}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const offline = opts.offline || process.env.BRIDGE_OFFLINE === "true";
  const bridge = createVnAccountingBridge({
    offline,
    baseUrl: process.env.DOS_LAW_BASE_URL || DEFAULT_API_BASE_URL,
    apiKey: process.env.DOS_API_KEY || "",
    dosLegalWebhookSecret: process.env.DOS_LEGAL_WEBHOOK_SECRET || "",
    misaWebhookSecret: process.env.MISA_WEBHOOK_SECRET || "",
    fastWebhookSecret: process.env.FAST_WEBHOOK_SECRET || "",
    baseVnWebhookSecret: process.env.BASE_VN_WEBHOOK_SECRET || "",
    auditOnly: opts.auditOnly,
  });

  if (opts.serve) {
    const server = createBridgeHttpServer(bridge, { auditOnly: opts.auditOnly });
    await new Promise((resolveListen, rejectListen) => {
      server.once("error", rejectListen);
      server.listen(opts.port, opts.host, resolveListen);
    });
    const addr = server.address();
    console.log(
      `[vn-accounting-einvoice-bridge] Listening on http://${opts.host}:${addr.port} (offline=${offline}, auditOnly=${opts.auditOnly})`,
    );
    return;
  }

  if (opts.input) {
    if (!opts.platform) {
      console.error("Error: --platform <misa_amis|fast_accounting|base_vn> is required with --input.");
      process.exitCode = 1;
      return;
    }
    const payload = JSON.parse(readFileSync(resolve(opts.input), "utf8"));
    const result = await bridge.handlePlatformEvent(opts.platform, payload);
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (!offline) {
    console.error("Error: Pass --offline to run the offline sample demo, or use --serve / --input.");
    printHelp();
    process.exitCode = 1;
    return;
  }

  await runOfflineDemo(bridge, { json: opts.json });
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
