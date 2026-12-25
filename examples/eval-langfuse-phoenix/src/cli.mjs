#!/usr/bin/env node
/**
 * Zero-dependency CLI runner for the DOS.AI Vietnamese Legal Citation Eval
 * adapter (Langfuse & Arize Phoenix OpenInference OTLP/HTTP JSON).
 *
 * Usage:
 *   node src/cli.mjs --offline [--dataset <path>] [--exporter none|langfuse|phoenix|both]
 *                    [--fail-below <score>] [--as-of YYYY-MM-DD] [--json] [--allow-loopback]
 *
 * Exit codes:
 *   0 — Evaluation completed and met `--fail-below` / `EVAL_FAIL_BELOW` threshold (if set)
 *   1 — Overall dataset score fell below `--fail-below` / `EVAL_FAIL_BELOW` quality gate
 *   2 — Invalid CLI arguments, dataset error, security guard violation, or infrastructure/export error
 *
 * @license Apache-2.0
 */

import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { evaluateDataset } from "./evaluator.mjs";
import {
  DEFAULT_PHOENIX_PROJECT_NAME,
  LangfuseExporter,
  PhoenixOtlpExporter,
} from "./exporters.mjs";
import {
  DEFAULT_DOS_API_BASE_URL,
  DEFAULT_LANGFUSE_BASE_URL,
  DEFAULT_PHOENIX_ENDPOINT,
  PACKAGE_VERSION,
  isValidIsoDate,
  redactSecrets,
} from "./security.mjs";

const DEFAULT_DATASET_PATH = resolve(
  fileURLToPath(new URL("../samples/eval-dataset.json", import.meta.url))
);
const ALLOWED_EXPORTERS = new Set(["none", "langfuse", "phoenix", "both"]);

export function parseFailBelow(raw, label = "--fail-below") {
  const str = String(raw ?? "").trim();
  if (!str || !/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(str)) {
    throw new Error(`Invalid ${label} value "${str}": expected number between 0 and 1.`);
  }
  const num = Number(str);
  if (!Number.isFinite(num) || num < 0 || num > 1) {
    throw new Error(`Invalid ${label} value "${str}": expected number between 0 and 1.`);
  }
  return num;
}

/**
 * Parses CLI arguments strictly (rejects unknown flags, invalid values, and
 * `=value` assignments on boolean flags).
 *
 * @param {string[]=} argv
 * @return {object}
 */
export function parseCliArgs(argv = process.argv.slice(2)) {
  const args = {
    offline: false,
    dataset: DEFAULT_DATASET_PATH,
    exporter: "none",
    failBelow: null,
    asOfDate: null,
    json: false,
    allowLoopback: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const rawToken = argv[i];
    const eqIdx = rawToken.indexOf("=");
    const flag = eqIdx >= 0 ? rawToken.slice(0, eqIdx) : rawToken;
    const inlineValue = eqIdx >= 0 ? rawToken.slice(eqIdx + 1) : undefined;

    const assertBooleanFlag = (name) => {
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

    if (flag === "--offline") {
      assertBooleanFlag("--offline");
      args.offline = true;
    } else if (flag === "--json") {
      assertBooleanFlag("--json");
      args.json = true;
    } else if (flag === "--allow-loopback") {
      assertBooleanFlag("--allow-loopback");
      args.allowLoopback = true;
    } else if (flag === "--help" || flag === "-h") {
      assertBooleanFlag(flag);
      args.help = true;
    } else if (flag === "--dataset") {
      const val = String(takeValue("--dataset")).trim();
      if (!val) throw new Error("Missing path for --dataset.");
      args.dataset = resolve(val);
    } else if (flag === "--exporter") {
      const val = String(takeValue("--exporter")).trim().toLowerCase();
      if (!ALLOWED_EXPORTERS.has(val)) {
        throw new Error(
          `Invalid --exporter "${val}": expected one of none, langfuse, phoenix, both.`
        );
      }
      args.exporter = val;
    } else if (flag === "--fail-below") {
      args.failBelow = parseFailBelow(takeValue("--fail-below"), "--fail-below");
    } else if (flag === "--as-of") {
      const val = String(takeValue("--as-of")).trim();
      if (!isValidIsoDate(val)) {
        throw new Error(`Invalid --as-of "${val}": expected calendar YYYY-MM-DD.`);
      }
      args.asOfDate = val;
    } else {
      throw new Error(`Unknown CLI argument: ${rawToken}`);
    }
  }

  return args;
}

function printHelp() {
  process.stdout.write(
    [
      `DOS.AI Vietnamese Legal Citation Eval Adapter (Langfuse & Arize Phoenix) v${PACKAGE_VERSION}`,
      "",
      "Usage:",
      "  node src/cli.mjs --offline [options]",
      "  node src/cli.mjs --dataset samples/eval-dataset.json --exporter both --fail-below 0.80",
      "",
      "Options:",
      "  --offline                        Evaluate against deterministic offline legal corpus (no DOS API calls)",
      "  --dataset <path>                 Path to JSON eval dataset (default: samples/eval-dataset.json)",
      "  --exporter <none|langfuse|phoenix|both>",
      "                                   Export eval traces/scores (default: none)",
      "  --fail-below <score>             Exit code 1 if overall dataset score < score (0..1; also reads EVAL_FAIL_BELOW)",
      "  --as-of <YYYY-MM-DD>             Override evaluation date (default: today in Asia/Ho_Chi_Minh)",
      "  --json                           Emit machine-readable JSON output",
      "  --allow-loopback                 Permit local loopback HTTP URLs (127.0.0.1/localhost/[::1])",
      "  -h, --help                       Show this help text",
      "",
    ].join("\n")
  );
}

function formatTextReport(report, exportsOut) {
  const lines = [];
  lines.push(
    `DOS.AI Vietnamese Legal Citation Eval v${report.version} [${report.mode.toUpperCase()}]`
  );
  lines.push(
    `Dataset: ${report.dataset_name} | as_of_date: ${report.as_of_date} (${report.timezone})`
  );
  lines.push(
    `Summary: overall=${report.summary.overall_score.toFixed(4)} | PASS=${report.summary.pass_count} WARN=${report.summary.warn_count} FAIL=${report.summary.fail_count} / ${report.summary.total_cases}`
  );
  lines.push(
    `Axis Averages: grounding=${report.summary.axis_averages.citation_grounding.toFixed(2)} superseded=${report.summary.axis_averages.superseded_decree.toFixed(2)} vbhn=${report.summary.axis_averages.vbhn_primary_source.toFixed(2)} tthc=${report.summary.axis_averages.tthc_drift.toFixed(2)} disclaimer=${report.summary.axis_averages.disclaimer_presence.toFixed(2)}`
  );
  lines.push("");

  for (const r of report.results) {
    lines.push(
      `[${r.verdict}] ${r.case_id} — score=${r.overall_score.toFixed(4)} (grounding=${r.axes.citation_grounding.score}, superseded=${r.axes.superseded_decree.score}, vbhn=${r.axes.vbhn_primary_source.score}, tthc=${r.axes.tthc_drift.score}, disclaimer=${r.axes.disclaimer_presence.score})`
    );
    for (const f of r.findings) {
      lines.push(`   - (${f.severity.toUpperCase()}) ${f.code}: ${f.message}`);
    }
  }

  if (exportsOut.length > 0) {
    lines.push("");
    for (const exp of exportsOut) {
      lines.push(`Exported -> ${exp.exporter}: HTTP ${exp.status} (${JSON.stringify(exp)})`);
    }
  }

  if (report.summary.fail_below > 0) {
    lines.push("");
    lines.push(
      `Quality Gate (--fail-below ${report.summary.fail_below}): ${
        report.summary.threshold_passed ? "PASSED" : "FAILED"
      }`
    );
  }

  lines.push("");
  lines.push(report.disclaimer.en);
  lines.push(report.disclaimer.vi);
  return `${lines.join("\n")}\n`;
}

/**
 * Executes the CLI flow programmatically (for both CLI entrypoint and tests).
 *
 * @param {string[]=} argv
 * @param {Record<string, string | undefined>=} env
 * @return {Promise<{ exitCode: number, report?: object, exports?: Array<object>, output?: string }>}
 */
export async function runCli(argv = process.argv.slice(2), env = process.env) {
  const args = parseCliArgs(argv);
  if (args.help) {
    printHelp();
    return { exitCode: 0 };
  }

  const rawDataset = readFileSync(args.dataset, "utf8");
  let dataset;
  try {
    dataset = JSON.parse(rawDataset);
  } catch (err) {
    throw new Error(`Failed to parse dataset JSON (${args.dataset}): ${err.message}`);
  }

  const dosApiKey = String(env.DOS_API_KEY || "").trim();
  const dosBaseUrl = String(env.DOS_LAW_BASE_URL || DEFAULT_DOS_API_BASE_URL).trim();
  if (!args.offline && !dosApiKey) {
    throw new Error(
      "Live evaluation mode requires DOS_API_KEY (or pass --offline for deterministic offline evaluation)."
    );
  }

  const failBelow =
    args.failBelow !== null
      ? args.failBelow
      : env.EVAL_FAIL_BELOW && String(env.EVAL_FAIL_BELOW).trim() !== ""
        ? parseFailBelow(env.EVAL_FAIL_BELOW, "EVAL_FAIL_BELOW")
        : 0;

  const explicitAsOfDate =
    args.asOfDate ||
    (env.EVAL_AS_OF_DATE && String(env.EVAL_AS_OF_DATE).trim() !== ""
      ? String(env.EVAL_AS_OF_DATE).trim()
      : undefined);

  const allSecrets = [
    dosApiKey,
    String(env.LANGFUSE_SECRET_KEY || "").trim(),
    String(env.PHOENIX_API_KEY || "").trim(),
  ].filter(Boolean);

  const report = await evaluateDataset(dataset, {
    offline: args.offline,
    asOfDate: explicitAsOfDate,
    failBelow,
    dosBaseUrl,
    dosApiKey,
    allowLoopbackHttp: args.allowLoopback,
  });

  const exportsOut = [];
  if (args.exporter === "langfuse" || args.exporter === "both") {
    const lf = new LangfuseExporter({
      baseUrl: env.LANGFUSE_BASE_URL || DEFAULT_LANGFUSE_BASE_URL,
      publicKey: env.LANGFUSE_PUBLIC_KEY || "",
      secretKey: env.LANGFUSE_SECRET_KEY || "",
      extraSecrets: allSecrets,
      allowLoopbackHttp: args.allowLoopback,
    });
    exportsOut.push(await lf.exportReport(report));
  }

  if (args.exporter === "phoenix" || args.exporter === "both") {
    const phx = new PhoenixOtlpExporter({
      endpoint: env.PHOENIX_COLLECTOR_ENDPOINT || DEFAULT_PHOENIX_ENDPOINT,
      apiKey: env.PHOENIX_API_KEY || "",
      projectName: env.PHOENIX_PROJECT_NAME || DEFAULT_PHOENIX_PROJECT_NAME,
      extraSecrets: allSecrets,
      allowLoopbackHttp: args.allowLoopback,
    });
    exportsOut.push(await phx.exportReport(report));
  }

  const redactedPayload = redactSecrets({ ...report, exports: exportsOut }, allSecrets);
  const output = args.json
    ? `${JSON.stringify(redactedPayload, null, 2)}\n`
    : String(redactSecrets(formatTextReport(redactedPayload, exportsOut), allSecrets));
  process.stdout.write(output);

  const exitCode = report.summary.threshold_passed ? 0 : 1;
  return { exitCode, report: redactedPayload, exports: exportsOut, output };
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
        process.env.LANGFUSE_SECRET_KEY,
        process.env.PHOENIX_API_KEY,
      ].filter(Boolean);
      process.stderr.write(`Error: ${redactSecrets(err, secrets)}\n`);
      process.exitCode = 2;
    });
}
