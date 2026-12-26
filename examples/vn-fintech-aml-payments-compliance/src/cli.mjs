#!/usr/bin/env node
/**
 * Zero-dependency CLI for `examples/vn-fintech-aml-payments-compliance`.
 *
 * Audits Vietnam FinTech, payment intermediary, and enterprise disbursement batches
 * (`.csv`, `.json`) and compliance policies (`.md`, `.txt`) against:
 * - AML Law `14/2022/QH15` & Decision `11/2023/QĐ-TTg` (400M VND LVR + split-structuring)
 * - Cashless Payments Decree `52/2024/NĐ-CP` (replacing `101/2012/NĐ-CP`)
 * - SBV Biometric Auth (`2345/QĐ-NHNN` & Circular `17/2024/TT-NHNN`: >10M/tx, >20M/day)
 * - VAT Law `48/2024/QH15` (5M VND cashless threshold effective `2025-07-01`)
 * - PDPA (`13/2023/NĐ-CP` -> Law `91/2025/QH15` effective `2026-01-01`) & VBHN separation
 *
 * Exit codes:
 * - 0: Audit completed without breaching `--fail-on-severity`
 * - 2: One or more findings met or exceeded `--fail-on-severity`
 * - 1: Usage, security, file-read, or runtime error (secret-redacted)
 *
 * @license Apache-2.0
 */

import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  auditComplianceDocument,
  auditFintechTarget,
  auditPaymentBatch,
  SEVERITY_RANK,
} from "./auditor.mjs";
import {
  buildSarifReport,
  formatCsvReport,
  formatJsonReport,
  formatMarkdownReport,
  formatSarifReport,
} from "./reporters.mjs";
import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_DOS_LAW_BASE_URL,
  isLoopbackHost,
  PACKAGE_VERSION,
  redactSecrets,
  resolveSafeWorkspacePath,
  TOOL_NAME,
  validateIsoDate,
} from "./security.mjs";
import { createFintechComplianceServer } from "./server.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STARTER_ROOT = resolve(__dirname, "..");

const VALID_FORMATS = new Set(["markdown", "json", "sarif", "csv"]);
const VALID_LANGS = new Set(["en", "vi", "bilingual"]);
const VALID_FAIL_SEVERITIES = new Set(["critical", "high", "medium", "low", "none"]);

export function shouldFailOnSeverity(findings, failOnSeverity = "none") {
  if (!failOnSeverity || failOnSeverity === "none") return false;
  const threshold = SEVERITY_RANK[failOnSeverity];
  if (!threshold) {
    throw new Error(
      `Invalid --fail-on-severity value "${failOnSeverity}" (expected critical|high|medium|low|none)`
    );
  }
  return findings.some((f) => (SEVERITY_RANK[f.severity] || 0) >= threshold);
}

export function parseCliArgs(argv, env = process.env) {
  const opts = {
    filePath: null,
    workspaceRoot: process.cwd(),
    format: "markdown",
    lang: "bilingual",
    asOfDate: env.FINTECH_COMPLIANCE_AS_OF_DATE || null,
    offline: env.FINTECH_COMPLIANCE_OFFLINE === "true",
    skipRiskLookup: false,
    serve: false,
    host: env.FINTECH_COMPLIANCE_HOST || "127.0.0.1",
    port: Number(env.FINTECH_COMPLIANCE_PORT || 8790),
    baseUrl: env.DOS_LAW_BASE_URL || DEFAULT_DOS_LAW_BASE_URL,
    allowLoopback: false,
    failOnSeverity: "none",
    outPath: null,
    help: false,
    version: false,
  };

  const nextValue = (idx, flag) => {
    if (idx + 1 >= argv.length) {
      throw new Error(`Missing value for ${flag}`);
    }
    return argv[idx + 1];
  };
  const requireNonEmpty = (val, flag) => {
    if (typeof val !== "string" || val.trim().length === 0) {
      throw new Error(`Empty value not allowed for ${flag}`);
    }
    return val;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "-v" || arg === "--version") {
      opts.version = true;
    } else if (arg === "--offline") {
      opts.offline = true;
    } else if (arg === "--skip-risk-lookup") {
      opts.skipRiskLookup = true;
    } else if (arg === "--serve") {
      opts.serve = true;
    } else if (arg === "--allow-loopback") {
      opts.allowLoopback = true;
    } else if (arg === "--format") {
      opts.format = requireNonEmpty(nextValue(i, arg), arg).toLowerCase();
      i += 1;
    } else if (arg.startsWith("--format=")) {
      opts.format = requireNonEmpty(arg.slice("--format=".length), "--format").toLowerCase();
    } else if (arg === "--lang") {
      opts.lang = requireNonEmpty(nextValue(i, arg), arg).toLowerCase();
      i += 1;
    } else if (arg.startsWith("--lang=")) {
      opts.lang = requireNonEmpty(arg.slice("--lang=".length), "--lang").toLowerCase();
    } else if (arg === "--as-of") {
      opts.asOfDate = requireNonEmpty(nextValue(i, arg), arg);
      i += 1;
    } else if (arg.startsWith("--as-of=")) {
      opts.asOfDate = requireNonEmpty(arg.slice("--as-of=".length), "--as-of");
    } else if (arg === "--fail-on-severity") {
      opts.failOnSeverity = requireNonEmpty(nextValue(i, arg), arg).toLowerCase();
      i += 1;
    } else if (arg.startsWith("--fail-on-severity=")) {
      opts.failOnSeverity = requireNonEmpty(
        arg.slice("--fail-on-severity=".length),
        "--fail-on-severity"
      ).toLowerCase();
    } else if (arg === "--workspace") {
      opts.workspaceRoot = requireNonEmpty(nextValue(i, arg), arg);
      i += 1;
    } else if (arg.startsWith("--workspace=")) {
      opts.workspaceRoot = requireNonEmpty(arg.slice("--workspace=".length), "--workspace");
    } else if (arg === "--base-url") {
      opts.baseUrl = requireNonEmpty(nextValue(i, arg), arg);
      i += 1;
    } else if (arg.startsWith("--base-url=")) {
      opts.baseUrl = requireNonEmpty(arg.slice("--base-url=".length), "--base-url");
    } else if (arg === "--host") {
      opts.host = requireNonEmpty(nextValue(i, arg), arg);
      i += 1;
    } else if (arg.startsWith("--host=")) {
      opts.host = requireNonEmpty(arg.slice("--host=".length), "--host");
    } else if (arg === "--port") {
      opts.port = Number(requireNonEmpty(nextValue(i, arg), arg));
      i += 1;
    } else if (arg.startsWith("--port=")) {
      opts.port = Number(requireNonEmpty(arg.slice("--port=".length), "--port"));
    } else if (arg === "--out") {
      opts.outPath = requireNonEmpty(nextValue(i, arg), arg);
      i += 1;
    } else if (arg.startsWith("--out=")) {
      opts.outPath = requireNonEmpty(arg.slice("--out=".length), "--out");
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown CLI option: ${arg}`);
    } else if (!opts.filePath) {
      opts.filePath = arg;
    } else {
      throw new Error(`Unexpected extra positional argument: ${arg}`);
    }
  }

  if (!VALID_FORMATS.has(opts.format)) {
    throw new Error(`Invalid --format "${opts.format}" (expected markdown|json|sarif|csv)`);
  }
  if (!VALID_LANGS.has(opts.lang)) {
    throw new Error(`Invalid --lang "${opts.lang}" (expected en|vi|bilingual)`);
  }
  if (!VALID_FAIL_SEVERITIES.has(opts.failOnSeverity)) {
    throw new Error(
      `Invalid --fail-on-severity "${opts.failOnSeverity}" (expected critical|high|medium|low|none)`
    );
  }
  if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) {
    throw new Error(`Invalid --port "${opts.port}" (expected 0..65535)`);
  }
  if (opts.asOfDate !== null && opts.asOfDate !== undefined) {
    opts.asOfDate = validateIsoDate(opts.asOfDate, "--as-of");
  }
  if (opts.serve && !isLoopbackHost(opts.host)) {
    throw new Error(
      `Refusing to bind unauthenticated compliance server to non-loopback host "${opts.host}" (use 127.0.0.1, localhost, or ::1)`
    );
  }
  return opts;
}

export function getHelpText() {
  return [
    `${TOOL_NAME} v${PACKAGE_VERSION} — Zero-dependency Vietnam FinTech, Cashless Payments (52/2024/NĐ-CP) & AML (14/2022/QH15) Compliance Starter`,
    "",
    "Usage:",
    "  node src/cli.mjs <file.(csv|json|md|txt)> [options]  Audit a payment batch or compliance policy",
    "  node src/cli.mjs --offline [--as-of 2026-07-01]      Run offline sample demo (policy + payment batch)",
    "  node src/cli.mjs --serve [--offline] [--host 127.0.0.1] [--port 8790]",
    "",
    "Options:",
    "  --offline                           Run deterministic offline fixtures (no network / no API key)",
    "  --format markdown|json|sarif|csv    Report output format (default: markdown)",
    "  --lang bilingual|en|vi              Output language (default: bilingual)",
    "  --as-of YYYY-MM-DD                  Point-in-time date (default: today in Asia/Ho_Chi_Minh)",
    "  --skip-risk-lookup                  Skip counterparty tax_code risk lookup",
    "  --fail-on-severity <level>          Exit 2 if findings >= critical|high|medium|low (default: none)",
    "  --workspace <dir>                   Allowed workspace root for input/output paths (default: cwd)",
    "  --base-url <url>                    DOS Legal API base URL (default: https://api.dos.ai/v1/law)",
    "  --allow-loopback                    Allow local loopback HTTP base URL (testing/dev only)",
    "  --out <path>                        Write report to a workspace-scoped file instead of stdout",
    "  --serve                             Start hardened HTTP compliance server",
    "  --host <host>                       HTTP server bind host (default: 127.0.0.1)",
    "  --port <port>                       HTTP server bind port (default: 8790)",
    "  -h, --help                          Show help",
    "  -v, --version                       Show version",
    "",
    `Disclaimer (EN): ${BILINGUAL_DISCLAIMER.en}`,
    `Miễn trừ (VI): ${BILINGUAL_DISCLAIMER.vi}`,
  ].join("\n");
}

function renderReport(report, { format, lang, secrets }) {
  if (format === "json") {
    return formatJsonReport(report, { secretsToRedact: secrets });
  }
  if (format === "sarif") {
    return formatSarifReport(report, { lang, secretsToRedact: secrets });
  }
  if (format === "csv") {
    return formatCsvReport(report, { lang, secretsToRedact: secrets });
  }
  return formatMarkdownReport(report, { lang, secretsToRedact: secrets });
}

export async function runCli(argv = process.argv.slice(2), env = process.env) {
  const apiKey = typeof env.DOS_API_KEY === "string" ? env.DOS_API_KEY.trim() : "";
  const secrets = apiKey ? [apiKey] : [];

  try {
    const opts = parseCliArgs(argv, env);
    if (opts.help) {
      return { exitCode: 0, stdout: `${getHelpText()}\n`, stderr: "" };
    }
    if (opts.version) {
      return { exitCode: 0, stdout: `${TOOL_NAME} ${PACKAGE_VERSION}\n`, stderr: "" };
    }

    if (opts.serve) {
      const server = createFintechComplianceServer({
        offline: opts.offline,
        apiKey,
        baseUrl: opts.baseUrl,
        allowLoopback: opts.allowLoopback,
        defaultAsOfDate: opts.asOfDate,
      });
      await new Promise((resolveListen, rejectListen) => {
        server.once("error", rejectListen);
        server.listen(opts.port, opts.host, resolveListen);
      });
      const addr = server.address();
      return {
        exitCode: 0,
        stdout: `[${TOOL_NAME}] Listening on http://${opts.host}:${addr.port} (offline=${opts.offline})\n`,
        stderr: "",
        server,
      };
    }

    // Offline demo when no filePath is passed with --offline
    if (!opts.filePath) {
      if (!opts.offline) {
        return {
          exitCode: 1,
          stdout: "",
          stderr: `Error: missing required target file (.csv, .json, .md, or .txt), or pass --offline / --serve.\n\n${getHelpText()}\n`,
        };
      }
      const demoDate = opts.asOfDate || "2026-07-01";
      const policyReport = await auditComplianceDocument({
        filePath: join("samples", "sample-fintech-policy-legacy.md"),
        workspaceRoot: STARTER_ROOT,
        asOfDate: demoDate,
        offline: true,
      });
      const batchReport = await auditPaymentBatch({
        filePath: join("samples", "sample-payment-batch.csv"),
        workspaceRoot: STARTER_ROOT,
        asOfDate: demoDate,
        checkCounterpartyRisk: !opts.skipRiskLookup,
        offline: true,
      });

      const combined = {
        mode: "offline_demo",
        version: PACKAGE_VERSION,
        as_of_date: demoDate,
        policy_audit: policyReport,
        payment_batch_audit: batchReport,
        disclaimer: BILINGUAL_DISCLAIMER,
      };

      let renderedDemo;
      if (opts.format === "json") {
        renderedDemo = formatJsonReport(combined, { secretsToRedact: secrets });
      } else if (opts.format === "csv") {
        renderedDemo = formatCsvReport(batchReport, { lang: opts.lang, secretsToRedact: secrets });
      } else if (opts.format === "sarif") {
        const policySarif = buildSarifReport(policyReport, { lang: opts.lang, secretsToRedact: secrets });
        const batchSarif = buildSarifReport(batchReport, { lang: opts.lang, secretsToRedact: secrets });
        renderedDemo = `${JSON.stringify(
          {
            $schema: policySarif.$schema,
            version: policySarif.version,
            runs: [...policySarif.runs, ...batchSarif.runs],
          },
          null,
          2
        )}\n`;
      } else {
        renderedDemo = [
          `[offline_demo] ${TOOL_NAME} v${PACKAGE_VERSION} (as_of=${demoDate})`,
          `- Sample Legacy Policy: decision=${policyReport.decision} | findings=${policyReport.summary.totalFindings} (critical=${policyReport.summary.critical}, high=${policyReport.summary.high}, medium=${policyReport.summary.medium})`,
          `- Sample Payment Batch: decision=${batchReport.decision} | transactions=${batchReport.batch.transactionCount} (HOLD=${batchReport.batch.decisionCounts.hold}, WARN=${batchReport.batch.decisionCounts.warn}, ALLOW=${batchReport.batch.decisionCounts.allow}) | structuring_clusters=${batchReport.structuringClusters.length}`,
          `Disclaimer (EN): ${BILINGUAL_DISCLAIMER.en}`,
          `Miễn trừ (VI): ${BILINGUAL_DISCLAIMER.vi}`,
          "",
        ].join("\n");
      }

      if (opts.outPath) {
        const safeOut = resolveSafeWorkspacePath(opts.workspaceRoot, opts.outPath, {
          mustExist: false,
        });
        mkdirSync(dirname(safeOut.absPath), { recursive: true });
        writeFileSync(safeOut.absPath, renderedDemo, "utf8");
      }

      const allDemoFindings = [...policyReport.allFindings, ...batchReport.allFindings];
      const failed = shouldFailOnSeverity(allDemoFindings, opts.failOnSeverity);
      return {
        exitCode: failed ? 2 : 0,
        stdout: opts.outPath ? "" : renderedDemo,
        stderr: "",
        report: combined,
      };
    }

    const report = await auditFintechTarget({
      filePath: opts.filePath,
      workspaceRoot: opts.workspaceRoot,
      asOfDate: opts.asOfDate,
      checkCounterpartyRisk: !opts.skipRiskLookup,
      offline: opts.offline,
      apiKey,
      baseUrl: opts.baseUrl,
      allowLoopback: opts.allowLoopback,
    });

    const rendered = renderReport(report, {
      format: opts.format,
      lang: opts.lang,
      secrets,
    });

    if (opts.outPath) {
      const safeOut = resolveSafeWorkspacePath(opts.workspaceRoot, opts.outPath, {
        mustExist: false,
      });
      mkdirSync(dirname(safeOut.absPath), { recursive: true });
      writeFileSync(safeOut.absPath, rendered, "utf8");
    }

    const failed = shouldFailOnSeverity(report.allFindings, opts.failOnSeverity);
    return {
      exitCode: failed ? 2 : 0,
      stdout: opts.outPath ? "" : rendered,
      stderr: "",
      report,
    };
  } catch (err) {
    const safeMsg = redactSecrets(err?.message || String(err), secrets);
    return {
      exitCode: 1,
      stdout: "",
      stderr: `Error: ${safeMsg}\n`,
    };
  }
}

async function main() {
  const result = await runCli(process.argv.slice(2), process.env);
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (!result.server) {
    process.exitCode = result.exitCode;
  }
}

function isDirectMainExecution() {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href;
  } catch {
    return import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
  }
}

if (isDirectMainExecution()) {
  main();
}
