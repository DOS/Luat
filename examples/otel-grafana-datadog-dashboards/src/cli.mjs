#!/usr/bin/env node
/**
 * Zero-dependency CLI for the DOS Legal MCP Gateway Observability Pack
 * (OpenTelemetry GenAI SemConv + OTel Collector + Grafana/Prometheus + Datadog).
 *
 * Subcommands:
 *   validate [--dir <path>] [--mcp-tools <path>] [--json]
 *   emit     [--offline] [--endpoint <url>] [--as-of YYYY-MM-DD]
 *            [--service-name <name>] [--env <name>] [--traceparent <00-...>]
 *            [--allow-loopback] [--allow-cluster-http] [--json]
 *   all      [--offline] [--json] ... (runs validate + emit)
 *
 * Exit codes:
 *   0 — Success
 *   1 — Validation failed
 *   2 — Invalid CLI arguments, security/SSRF guard violation, or export error
 *
 * @license Apache-2.0
 */

import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { emitSyntheticTelemetry, parseTraceparent } from "./otlp-emitter.mjs";
import {
  DEFAULT_DEPLOYMENT_ENV,
  DEFAULT_SERVICE_NAME,
  PACKAGE_VERSION,
  isDatadogIngestHost,
  isValidIsoDate,
  redactSecrets,
} from "./security.mjs";
import { DEFAULT_PACK_DIR, validateObservabilityPack } from "./validator.mjs";

const ALLOWED_COMMANDS = new Set(["validate", "emit", "all"]);

/**
 * Strictly parses CLI arguments (rejects unknown flags, invalid dates/traceparents,
 * and `=value` assignments on boolean flags).
 *
 * @param {string[]=} argv
 */
export function parseCliArgs(argv = process.argv.slice(2)) {
  const args = {
    command: "validate",
    packDir: DEFAULT_PACK_DIR,
    mcpToolsPath: undefined,
    offline: false,
    endpoint: undefined,
    asOfDate: undefined,
    serviceName: undefined,
    environment: undefined,
    traceparent: undefined,
    allowLoopback: false,
    allowClusterHttp: false,
    json: false,
    help: false,
  };

  let idx = 0;
  if (argv.length > 0 && !argv[0].startsWith("-")) {
    const cmd = argv[0].trim().toLowerCase();
    if (!ALLOWED_COMMANDS.has(cmd)) {
      throw new Error(
        `Unknown subcommand "${argv[0]}": expected one of validate, emit, all.`
      );
    }
    args.command = cmd;
    idx = 1;
  }

  for (let i = idx; i < argv.length; i += 1) {
    const rawToken = argv[i];
    const eqIdx = rawToken.indexOf("=");
    const flag = eqIdx >= 0 ? rawToken.slice(0, eqIdx) : rawToken;
    const inlineValue = eqIdx >= 0 ? rawToken.slice(eqIdx + 1) : undefined;

    const assertBoolean = (name) => {
      if (inlineValue !== undefined) {
        throw new Error(`Boolean flag ${name} does not accept an inline value ("${rawToken}").`);
      }
    };

    const takeValue = (name) => {
      if (inlineValue !== undefined) return inlineValue;
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for ${name}.`);
      }
      i += 1;
      return argv[i];
    };

    if (flag === "--help" || flag === "-h") {
      assertBoolean(flag);
      args.help = true;
    } else if (flag === "--offline") {
      assertBoolean("--offline");
      args.offline = true;
    } else if (flag === "--json") {
      assertBoolean("--json");
      args.json = true;
    } else if (flag === "--allow-loopback") {
      assertBoolean("--allow-loopback");
      args.allowLoopback = true;
    } else if (flag === "--allow-cluster-http") {
      assertBoolean("--allow-cluster-http");
      args.allowClusterHttp = true;
    } else if (flag === "--dir") {
      const val = String(takeValue("--dir")).trim();
      if (!val) throw new Error("Missing path for --dir.");
      args.packDir = resolve(val);
    } else if (flag === "--mcp-tools") {
      const val = String(takeValue("--mcp-tools")).trim();
      if (!val) throw new Error("Missing path for --mcp-tools.");
      args.mcpToolsPath = resolve(val);
    } else if (flag === "--endpoint") {
      const val = String(takeValue("--endpoint")).trim();
      if (!val) throw new Error("Missing URL for --endpoint.");
      args.endpoint = val;
    } else if (flag === "--as-of") {
      const val = String(takeValue("--as-of")).trim();
      if (!isValidIsoDate(val)) {
        throw new Error(`Invalid --as-of "${val}": expected calendar YYYY-MM-DD.`);
      }
      args.asOfDate = val;
    } else if (flag === "--service-name") {
      const val = String(takeValue("--service-name")).trim();
      if (!val) throw new Error("Missing value for --service-name.");
      args.serviceName = val;
    } else if (flag === "--env") {
      const val = String(takeValue("--env")).trim();
      if (!val) throw new Error("Missing value for --env.");
      args.environment = val;
    } else if (flag === "--traceparent") {
      const val = String(takeValue("--traceparent")).trim();
      if (!parseTraceparent(val)) {
        throw new Error(
          `Invalid --traceparent "${val}": expected W3C format 00-<32hex>-<16hex>-<2hex>.`
        );
      }
      args.traceparent = val;
    } else {
      throw new Error(`Unknown CLI argument: ${rawToken}`);
    }
  }

  return args;
}

function getHelpText() {
  return [
    `DOS Legal MCP Gateway Observability Pack CLI v${PACKAGE_VERSION}`,
    "",
    "Usage:",
    "  node src/cli.mjs validate [--dir <path>] [--mcp-tools <path>] [--json]",
    "  node src/cli.mjs emit --offline [--as-of YYYY-MM-DD] [--json]",
    "  node src/cli.mjs emit --endpoint https://otel.example.com [--json]",
    "  node src/cli.mjs all --offline [--json]",
    "",
    "Options:",
    "  --dir <path>             Observability pack directory (default: package root)",
    "  --mcp-tools <path>       Path to mcp/tools.json (falls back to built-in 22-tool catalog)",
    "  --offline                Run synthetic OTLP emitter against ephemeral 127.0.0.1 receiver",
    "  --endpoint <url>         Live OTLP/HTTP collector base URL (or OTEL_EXPORTER_OTLP_ENDPOINT)",
    "  --as-of <YYYY-MM-DD>     Point-in-time date (default: today in Asia/Ho_Chi_Minh)",
    "  --service-name <name>    OTel service.name (default: dos-law-mcp-gateway)",
    "  --env <name>             deployment.environment.name (default: production)",
    "  --traceparent <value>    Optional parent W3C traceparent header",
    "  --allow-loopback         Permit local loopback OTLP URLs in live mode",
    "  --allow-cluster-http     Permit http://*.svc.cluster.local OTLP URLs in live mode",
    "  --json                   Emit machine-readable JSON output",
    "  -h, --help               Show this help text",
    "",
  ].join("\n");
}

function formatValidationText(report) {
  const lines = [
    `DOS Legal MCP Observability Pack Validator v${report.version}`,
    `Status: ${report.ok ? "PASS" : "FAIL"} (${report.summary.assets_passed}/${report.summary.assets_checked} assets passed)`,
    `22-Tool Parity (${report.tool_parity.source}): total=${report.tool_parity.total_tools} (free=${report.tool_parity.free_tools}, paid=${report.tool_parity.paid_tools}) | MCP ${report.tool_parity.protocol_version}`,
    `Hygiene Scan: ${report.hygiene.files_scanned} files scanned (${report.hygiene.ok ? "CLEAN" : "VIOLATIONS"})`,
  ];

  for (const [assetName, res] of Object.entries(report.assets)) {
    lines.push(`  - [${res.ok ? "PASS" : "FAIL"}] ${assetName}`);
  }
  for (const err of report.errors) {
    lines.push(`  ! ERROR: ${err}`);
  }
  for (const warn of report.warnings) {
    lines.push(`  * WARN: ${warn}`);
  }
  lines.push("");
  lines.push(report.disclaimer.en);
  lines.push(report.disclaimer.vi);
  return `${lines.join("\n")}\n`;
}

function formatEmitText(report) {
  const lines = [
    `DOS Legal MCP OTLP GenAI Synthetic Emitter v${report.version} [${report.mode.toUpperCase()}]`,
    `Service: ${report.service_name} (${report.environment}) | as_of_date=${report.as_of_date} | MCP ${report.mcp_protocol_version}`,
    `W3C traceparent: ${report.traceparent}`,
    `Traces:  HTTP ${report.traces.status} -> ${report.traces.spans_sent} spans (redaction_verified=${report.traces.redaction_verified})`,
    `Metrics: HTTP ${report.metrics.status} -> ${report.metrics.metrics_sent} metrics / ${report.metrics.datapoints_sent} data points (redaction_verified=${report.metrics.redaction_verified})`,
  ];
  if (report.loopback_verified) {
    lines.push(
      `Loopback Receiver Verified: traces=${report.loopback_verified.trace_batches_received}, metrics=${report.loopback_verified.metric_batches_received}, traceparent_matched=${report.loopback_verified.traceparent_matched}`
    );
  }
  lines.push("");
  lines.push(report.disclaimer.en);
  lines.push(report.disclaimer.vi);
  return `${lines.join("\n")}\n`;
}

/**
 * Selects only destination-appropriate credentials from `env` so `DD_API_KEY` is never
 * leaked to non-Datadog endpoints and `OTEL_BACKEND_TOKEN` is never sent to Datadog
 * or plaintext `http://` sidecar endpoints.
 *
 * @param {string | undefined} rawEndpoint
 * @param {Record<string, string | undefined>} env
 * @return {{ bearerToken?: string, datadogApiKey?: string }}
 */
export function selectCredentialsForEndpoint(rawEndpoint, env) {
  if (!rawEndpoint || !String(rawEndpoint).trim()) return {};
  let parsed;
  try {
    parsed = new URL(String(rawEndpoint).trim());
  } catch {
    return {};
  }
  if (parsed.protocol !== "https:") {
    return {};
  }
  if (isDatadogIngestHost(parsed.hostname)) {
    return {
      datadogApiKey: env.DD_API_KEY ? String(env.DD_API_KEY).trim() : undefined,
    };
  }
  return {
    bearerToken: env.OTEL_BACKEND_TOKEN ? String(env.OTEL_BACKEND_TOKEN).trim() : undefined,
  };
}

/**
 * Executes the CLI flow programmatically (for both CLI entrypoint and unit tests).
 *
 * @param {string[]=} argv
 * @param {Record<string, string | undefined>=} env
 */
export async function runCli(argv = process.argv.slice(2), env = process.env) {
  const args = parseCliArgs(argv);
  if (args.help) {
    const help = getHelpText();
    process.stdout.write(help);
    return { exitCode: 0, output: help };
  }

  const allSecrets = [
    String(env.DOS_API_KEY || "").trim(),
    String(env.OTEL_BACKEND_TOKEN || "").trim(),
    String(env.DD_API_KEY || "").trim(),
  ].filter(Boolean);

  const asOfDate =
    args.asOfDate ||
    (env.OBS_AS_OF_DATE && String(env.OBS_AS_OF_DATE).trim()
      ? String(env.OBS_AS_OF_DATE).trim()
      : undefined);

  const serviceName = args.serviceName || env.OTEL_SERVICE_NAME || DEFAULT_SERVICE_NAME;
  const environment = args.environment || env.OTEL_DEPLOYMENT_ENVIRONMENT || DEFAULT_DEPLOYMENT_ENV;
  const allowClusterHttp =
    args.allowClusterHttp ||
    String(env.OTEL_ALLOW_INSECURE_CLUSTER_HTTP || "").toLowerCase() === "true";

  if (args.command === "validate") {
    const rawReport = validateObservabilityPack({
      packDir: args.packDir,
      mcpToolsPath: args.mcpToolsPath,
    });
    const report = redactSecrets(rawReport, allSecrets);
    const output = args.json
      ? `${JSON.stringify(report, null, 2)}\n`
      : String(redactSecrets(formatValidationText(report), allSecrets));
    process.stdout.write(output);
    return { exitCode: report.ok ? 0 : 1, report, output };
  }

  if (args.command === "emit") {
    const resolvedEndpoint = args.endpoint ?? env.OTEL_EXPORTER_OTLP_ENDPOINT;
    const creds = args.offline ? {} : selectCredentialsForEndpoint(resolvedEndpoint, env);
    const rawReport = await emitSyntheticTelemetry({
      offline: args.offline,
      endpoint: resolvedEndpoint,
      bearerToken: creds.bearerToken,
      datadogApiKey: creds.datadogApiKey,
      serviceName,
      environment,
      asOfDate,
      parentTraceparent: args.traceparent,
      extraSecrets: allSecrets,
      allowLoopbackHttp: args.allowLoopback,
      allowClusterLocalHttp: allowClusterHttp,
    });
    const report = redactSecrets(rawReport, allSecrets);
    const output = args.json
      ? `${JSON.stringify(report, null, 2)}\n`
      : String(redactSecrets(formatEmitText(report), allSecrets));
    process.stdout.write(output);
    return { exitCode: 0, report, output };
  }

  // `all` runs validate + emit
  const valReport = validateObservabilityPack({
    packDir: args.packDir,
    mcpToolsPath: args.mcpToolsPath,
  });
  const resolvedEndpoint = args.endpoint ?? env.OTEL_EXPORTER_OTLP_ENDPOINT;
  const creds = args.offline ? {} : selectCredentialsForEndpoint(resolvedEndpoint, env);
  const emitReport = await emitSyntheticTelemetry({
    offline: args.offline,
    endpoint: resolvedEndpoint,
    bearerToken: creds.bearerToken,
    datadogApiKey: creds.datadogApiKey,
    serviceName,
    environment,
    asOfDate,
    parentTraceparent: args.traceparent,
    extraSecrets: allSecrets,
    allowLoopbackHttp: args.allowLoopback,
    allowClusterLocalHttp: allowClusterHttp,
  });

  const combined = redactSecrets(
    {
      ok: Boolean(valReport.ok && emitReport.ok),
      version: PACKAGE_VERSION,
      validation: valReport,
      emission: emitReport,
    },
    allSecrets
  );
  const output = args.json
    ? `${JSON.stringify(combined, null, 2)}\n`
    : String(
        redactSecrets(
          `${formatValidationText(valReport)}\n${formatEmitText(emitReport)}`,
          allSecrets
        )
      );
  process.stdout.write(output);
  return { exitCode: combined.ok ? 0 : 1, report: combined, output };
}

function isDirectCliInvocation() {
  if (!process.argv[1]) return false;
  try {
    return (
      realpathSync(fileURLToPath(import.meta.url)) ===
      realpathSync(resolve(process.argv[1]))
    );
  } catch {
    return false;
  }
}

if (isDirectCliInvocation()) {
  runCli()
    .then(({ exitCode }) => {
      process.exitCode = exitCode;
    })
    .catch((err) => {
      const secrets = [
        process.env.DOS_API_KEY,
        process.env.OTEL_BACKEND_TOKEN,
        process.env.DD_API_KEY,
      ].filter(Boolean);
      process.stderr.write(`Error: ${redactSecrets(err, secrets)}\n`);
      process.exitCode = 2;
    });
}
