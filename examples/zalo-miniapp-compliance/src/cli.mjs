#!/usr/bin/env node
/**
 * Zero-dependency CLI for the Zalo Mini App & Vietnam E-Commerce Seller Compliance starter.
 *
 * Modes:
 * - `--offline` (default preview): Runs deterministic offline compliance preview
 *   covering HS/21-FTA import duty calculation, DVCQG TTHC #545 Decree 01/2021/NĐ-CP ->
 *   168/2025/NĐ-CP drift checks (`1.001193`, `1.004602`, `2.002043`), and Law 48/2024/QH15
 *   5,000,000 VND cashless e-invoice & supplier MST risk checks.
 * - `--json`: Prints structured JSON output in preview mode.
 * - `--serve`: Starts the hardened Node.js BFF server (add `--offline` for fixture mode).
 *
 * @license Apache-2.0
 */

import { pathToFileURL } from "node:url";

import {
  createBffServer,
  evaluateSellerInvoiceGate,
  extractProcedureDriftAlerts,
} from "./bff-server.mjs";
import {
  calculateOfflineHsTariff,
  getOfflineInvoiceRisk,
  getOfflineProcedure,
} from "./fixtures.mjs";
import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_DOS_LAW_BASE_URL,
  formatVietnamIsoDate,
  PACKAGE_VERSION,
  redactSecretsInString,
  sanitizeDvcqgUrl,
  validateIsoDate,
} from "./security.mjs";

function parsePortStrict(rawPort, label) {
  const str = String(rawPort ?? "").trim();
  if (!/^\d+$/.test(str)) {
    throw new Error(`${label} must be an integer between 0 and 65535`);
  }
  const port = Number(str);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`${label} must be an integer between 0 and 65535`);
  }
  return port;
}

export function parseCliArgs(argv = process.argv.slice(2)) {
  const args = {
    serve: false,
    offline: false,
    json: false,
    help: false,
    asOfDate: null,
    host: process.env.BFF_HOST || "127.0.0.1",
    port: process.env.BFF_PORT ? parsePortStrict(process.env.BFF_PORT, "BFF_PORT") : 8787,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--serve") {
      args.serve = true;
    } else if (token === "--offline") {
      args.offline = true;
    } else if (token === "--json") {
      args.json = true;
    } else if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--as-of") {
      args.asOfDate = validateIsoDate(argv[i + 1], "--as-of");
      i += 1;
    } else if (token === "--host") {
      args.host = String(argv[i + 1] || "").trim() || "127.0.0.1";
      i += 1;
    } else if (token === "--port") {
      args.port = parsePortStrict(argv[i + 1], "--port");
      i += 1;
    } else {
      throw new Error(`Unknown CLI argument: ${token}`);
    }
  }

  return args;
}

/**
 * Runs a deterministic offline compliance preview across all 3 Vietnam e-commerce seller workflows.
 */
export function runOfflinePreview({ asOfDate = null, now = new Date() } = {}) {
  const effectiveDate = asOfDate ? validateIsoDate(asOfDate, "as_of_date") : formatVietnamIsoDate(now);

  const hsCoffeeEvfta = calculateOfflineHsTariff(
    {
      hs_code: "09012110",
      cif_value: 2500,
      currency: "USD",
      exchange_rate_vnd: 25400,
      regime: "EVFTA",
      as_of: effectiveDate,
    },
    effectiveDate
  );

  const hsCosmeticsAkfta = calculateOfflineHsTariff(
    {
      hs_code: "33049930",
      cif_value: 45_000_000,
      currency: "VND",
      regime: "AKFTA",
      as_of: effectiveDate,
    },
    effectiveDate
  );

  const procedures = ["1.001193", "1.004602", "2.002043"].map((code) => {
    const raw = getOfflineProcedure(code, effectiveDate);
    const driftAlerts = extractProcedureDriftAlerts(raw);
    return {
      procedure_code: raw.procedure_code,
      name: raw.name,
      source_url: sanitizeDvcqgUrl(raw.source_url),
      has_drift_alert: Boolean(raw.has_drift_alert || driftAlerts.length > 0),
      drift_alerts: driftAlerts,
    };
  });

  const invoiceChecks = [
    {
      label: "Active supplier >= 5,000,000 VND (Law 48/2024/QH15 mandatory cashless proof)",
      input: {
        tax_code: "0101234567",
        invoice_date: effectiveDate,
        invoice_amount_vnd: 6_500_000,
        same_day_total_vnd: 6_500_000,
        invoice_type: "vat_einvoice",
      },
    },
    {
      label: "Adverse notice supplier (0312345678 — fail-closed HOLD)",
      input: {
        tax_code: "0312345678",
        invoice_date: effectiveDate,
        invoice_amount_vnd: 12_000_000,
        same_day_total_vnd: 12_000_000,
        invoice_type: "vat_einvoice",
      },
    },
    {
      label: "Unknown supplier MST (0109999999 — fail-closed REFUSE)",
      input: {
        tax_code: "0109999999",
        invoice_date: effectiveDate,
        invoice_amount_vnd: 5_000_000,
        invoice_type: "vat_einvoice",
      },
    },
  ].map(({ label, input }) => {
    const raw = getOfflineInvoiceRisk(input);
    const gate = evaluateSellerInvoiceGate(raw, {
      invoiceDate: input.invoice_date,
      invoiceAmountVnd: input.invoice_amount_vnd,
      sameDayTotalVnd: input.same_day_total_vnd,
    });
    return {
      label,
      tax_code: raw.tax_code,
      invoice_date: raw.invoice_date,
      temporal_verdict: raw.temporal_verdict,
      decision: gate.decision,
      cashless_gate: gate.cashless_gate,
    };
  });

  return {
    ok: true,
    mode: "offline_preview",
    version: PACKAGE_VERSION,
    as_of_date: effectiveDate,
    timezone: "Asia/Ho_Chi_Minh",
    hs_tariff_samples: [hsCoffeeEvfta, hsCosmeticsAkfta],
    tthc_procedures: procedures,
    invoice_risk_samples: invoiceChecks,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}

function printHelp() {
  process.stdout.write(
    [
      `Zalo Mini App & Vietnam E-Commerce Seller Compliance Starter v${PACKAGE_VERSION}`,
      "",
      "Usage:",
      "  node src/cli.mjs --offline [--json] [--as-of YYYY-MM-DD]",
      "  node src/cli.mjs --serve [--offline] [--host 127.0.0.1] [--port 8787]",
      "",
      "Options:",
      "  --offline             Run deterministic offline fixtures (zero network calls)",
      "  --json                Output machine-readable JSON in preview mode",
      "  --serve               Start the hardened Node.js BFF + static Mini App UI server",
      "  --as-of YYYY-MM-DD    Override Asia/Ho_Chi_Minh default reference date",
      "  --host <host>         Bind host for --serve (default: 127.0.0.1)",
      "  --port <port>         Bind port for --serve (default: 8787)",
      "  -h, --help            Show this help",
      "",
    ].join("\n")
  );
}

function formatTextPreview(report) {
  const lines = [
    `=== Zalo Mini App Seller Compliance Offline Preview (v${report.version}) ===`,
    `Reference Date (${report.timezone}): ${report.as_of_date}`,
    "",
    "1) HS Code & 21-FTA Landed Cost:",
    ...report.hs_tariff_samples.map(
      (s) =>
        `  - ${s.code_formatted} [${s.regime} ${s.import_duty_rate_text}, C/O: ${s.co_form || "N/A"}] | CIF: ${s.cif_value_vnd.toLocaleString("en-US")} VND | Total Tax: ${s.total_tax_vnd.toLocaleString("en-US")} VND | Landed: ${s.landed_cost_vnd.toLocaleString("en-US")} VND`
    ),
    "",
    "2) DVCQG TTHC Sub-Licenses & #545 Legal-Basis Drift (Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP):",
    ...report.tthc_procedures.map(
      (p) =>
        `  - ${p.procedure_code}: ${p.name} | Drift: ${p.has_drift_alert ? `ALERT (${p.drift_alerts.map((a) => a.drift_message).join("; ")})` : "OK"} | ${p.source_url}`
    ),
    "",
    "3) Supplier MST & Law 48/2024/QH15 5,000,000 VND Cashless E-Invoice Gate:",
    ...report.invoice_risk_samples.map(
      (inv) =>
        `  - MST ${inv.tax_code} (${inv.invoice_date}): ${inv.decision} | verdict=${inv.temporal_verdict} | threshold=${inv.cashless_gate.threshold_vnd} VND | cashless=${inv.cashless_gate.cashless_proof_required}`
    ),
    "",
    `Disclaimer (EN): ${report.disclaimer.en}`,
    `Disclaimer (VI): ${report.disclaimer.vi}`,
  ];
  return `${lines.join("\n")}\n`;
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseCliArgs(argv);
  if (args.help) {
    printHelp();
    return 0;
  }

  if (args.serve) {
    const offlineMode = args.offline || process.env.BFF_OFFLINE === "true";
    const allowedOrigins = String(process.env.BFF_ALLOWED_ORIGINS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const server = createBffServer({
      apiKey: process.env.DOS_API_KEY || "",
      zaloAppSecret: process.env.ZALO_APP_SECRET || "",
      dosLawBaseUrl: process.env.DOS_LAW_BASE_URL || DEFAULT_DOS_LAW_BASE_URL,
      bffSessionToken: process.env.BFF_SESSION_TOKEN || "",
      allowedOrigins,
      offline: offlineMode,
    });

    await new Promise((resolveListen, rejectListen) => {
      server.once("error", rejectListen);
      server.listen(args.port, args.host, resolveListen);
    });

    const address = server.address();
    const formattedHost = args.host.includes(":") && !args.host.startsWith("[") ? `[${args.host}]` : args.host;
    process.stdout.write(
      `Zalo Mini App Compliance BFF listening on http://${formattedHost}:${address.port} (mode=${offlineMode ? "offline" : "live"})\n`
    );

    const shutdown = () => {
      server.close(() => process.exit(0));
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    return 0;
  }

  // Default to offline preview when --offline is passed (or no --serve)
  const report = runOfflinePreview({ asOfDate: args.asOfDate });
  if (args.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(formatTextPreview(report));
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    const safeMsg = redactSecretsInString(err instanceof Error ? err.message : String(err), [
      process.env.DOS_API_KEY || "",
      process.env.ZALO_APP_SECRET || "",
      process.env.BFF_SESSION_TOKEN || "",
    ]);
    process.stderr.write(`Error: ${safeMsg}\n`);
    process.exit(1);
  });
}
