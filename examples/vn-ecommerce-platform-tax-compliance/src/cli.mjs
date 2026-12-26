#!/usr/bin/env node
/**
 * Zero-dependency CLI for `examples/vn-ecommerce-platform-tax-compliance`.
 *
 * Audits Vietnam e-commerce marketplace seller settlement batches (`.csv`, `.json`)
 * and platform/seller policies (`.md`, `.txt`) against platform withholding decrees
 * (`117/2025/NĐ-CP` through `2026-06-30` -> `252/2026/NĐ-CP` & Law `108/2025/QH15` from `2026-07-01`),
 * e-commerce governance (`52/2013/NĐ-CP` + `85/2021/NĐ-CP` -> E-Commerce Law `122/2025/QH15` &
 * Decree `248/2026/NĐ-CP` from `2026-07-01`, with Art. 53 legacy transition through `2027-06-30`),
 * Consumer Protection Law `19/2023/QH15`, VAT Law `48/2024/QH15`, E-Invoice Decrees
 * `123/2020/NĐ-CP` -> `70/2025/NĐ-CP` -> `254/2026/NĐ-CP`, Law `108/2025/QH15` Art. 52,
 * and Decree `168/2025/NĐ-CP`, or runs a hardened loopback HTTP compliance server.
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
  auditEcommerceTarget,
  auditPolicyDocument,
  auditSettlementBatch,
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
  PACKAGE_VERSION,
  redactSecrets,
  resolveSafeWorkspacePath,
  TOOL_NAME,
} from "./security.mjs";
import { createEcommerceTaxServer } from "./server.mjs";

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
    asOfDate: env.ECOMMERCE_TAX_AS_OF_DATE || null,
    offline: env.ECOMMERCE_TAX_OFFLINE === "true",
    serve: false,
    host: env.ECOMMERCE_TAX_HOST || "127.0.0.1",
    port: Number(env.ECOMMERCE_TAX_PORT || 8791),
    allowedHosts: (env.ECOMMERCE_TAX_ALLOWED_HOSTS || "")
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
    includeImpact: false,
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
    } else if (arg === "--serve") {
      opts.serve = true;
    } else if (arg === "--allow-loopback") {
      opts.allowLoopback = true;
    } else if (arg === "--include-impact") {
      opts.includeImpact = true;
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
    } else if (arg === "--allowed-host") {
      const vals = requireNonEmpty(nextValue(i, arg), arg)
        .split(",")
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean);
      opts.allowedHosts.push(...vals);
      i += 1;
    } else if (arg.startsWith("--allowed-host=")) {
      const vals = requireNonEmpty(arg.slice("--allowed-host=".length), "--allowed-host")
        .split(",")
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean);
      opts.allowedHosts.push(...vals);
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
  return opts;
}

export function getHelpText() {
  return [
    `${TOOL_NAME} v${PACKAGE_VERSION} — Zero-dependency Vietnam E-Commerce Platform & Household Seller Tax (Decree 117/2025/NĐ-CP -> 252/2026/NĐ-CP & Law 122/2025/QH15 / Decree 248/2026/NĐ-CP) Compliance Starter`,
    "",
    "Usage:",
    "  node src/cli.mjs <file.(csv|json|md|txt)> [options]  Audit a settlement batch or platform policy",
    "  node src/cli.mjs --offline [--as-of 2026-07-15]      Run deterministic offline demo (CSV + policy)",
    "  node src/cli.mjs --serve [--offline] [--host 127.0.0.1] [--port 8791]",
    "",
    "Options:",
    "  --offline                          Run deterministic offline fixtures (no network / no API key)",
    "  --format markdown|json|sarif|csv   Report output format (default: markdown)",
    "  --lang bilingual|en|vi             Output language (default: bilingual)",
    "  --as-of YYYY-MM-DD                 Point-in-time date (default: today in Asia/Ho_Chi_Minh)",
    "  --include-impact                   Include 2025-2026 e-commerce tax regulatory impact delta (117/2025 -> 252/2026 & 248/2026)",
    "  --fail-on-severity <level>         Exit 2 if findings >= critical|high|medium|low (default: none)",
    "  --workspace <dir>                  Allowed workspace root for input/output paths (default: cwd)",
    "  --base-url <url>                   DOS Legal API base URL (default: https://api.dos.ai/v1/law)",
    "  --allow-loopback                   Allow local loopback HTTP base URL (testing/dev only)",
    "  --out <path>                       Write report to a workspace-scoped file instead of stdout",
    "  --serve                            Start hardened loopback HTTP compliance server",
    "  --host <host>                      HTTP server bind host (default: 127.0.0.1)",
    "  --port <port>                      HTTP server bind port (default: 8791)",
    "  --allowed-host <host>              Additional allowed Host/Origin for gateway proxy (or ECOMMERCE_TAX_ALLOWED_HOSTS)",
    "  -h, --help                         Show help",
    "  -v, --version                      Show version",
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
    return formatCsvReport(report, { secretsToRedact: secrets });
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
      const allowedHostSet = new Set([...opts.allowedHosts, opts.host.toLowerCase()]);
      const server = createEcommerceTaxServer({
        offline: opts.offline,
        apiKey,
        baseUrl: opts.baseUrl,
        allowLoopback: opts.allowLoopback,
        defaultAsOfDate: opts.asOfDate,
        allowedHosts: allowedHostSet,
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

    if (!opts.filePath) {
      if (!opts.offline) {
        return {
          exitCode: 1,
          stdout: "",
          stderr: `Error: missing required target file (.csv, .json, .md, or .txt), or pass --offline / --serve.\n\n${getHelpText()}\n`,
        };
      }

      const demoDate = opts.asOfDate || "2026-07-15";
      const settlementReport = await auditSettlementBatch({
        filePath: join("samples", "shopee-tiktok-settlement-batch.csv"),
        workspaceRoot: STARTER_ROOT,
        asOfDate: demoDate,
        offline: true,
        includeImpact: true,
      });
      const policyReport = await auditPolicyDocument({
        filePath: join("samples", "platform-seller-policy-legacy.md"),
        workspaceRoot: STARTER_ROOT,
        asOfDate: demoDate,
        offline: true,
        includeImpact: true,
      });

      const combined = {
        mode: "offline_demo",
        version: PACKAGE_VERSION,
        as_of_date: demoDate,
        settlement_audit: settlementReport,
        policy_audit: policyReport,
        disclaimer: BILINGUAL_DISCLAIMER,
      };

      let renderedDemo;
      if (opts.format === "json") {
        renderedDemo = formatJsonReport(combined, { secretsToRedact: secrets });
      } else if (opts.format === "csv") {
        renderedDemo = formatCsvReport(settlementReport, { secretsToRedact: secrets });
      } else if (opts.format === "sarif") {
        const sSarif = buildSarifReport(settlementReport, { lang: opts.lang, secretsToRedact: secrets });
        const pSarif = buildSarifReport(policyReport, { lang: opts.lang, secretsToRedact: secrets });
        renderedDemo = `${JSON.stringify(
          {
            $schema: sSarif.$schema,
            version: sSarif.version,
            runs: [...sSarif.runs, ...pSarif.runs],
          },
          null,
          2
        )}\n`;
      } else {
        renderedDemo = [
          `[offline_demo] ${TOOL_NAME} v${PACKAGE_VERSION} (as_of=${demoDate})`,
          `- Sample Settlement CSV (${settlementReport.batch.relPath}): decision=${settlementReport.decision} | orders=${settlementReport.batch.orderCount} (HOLD=${settlementReport.batch.decisionCounts.hold}, WARN=${settlementReport.batch.decisionCounts.warn}, ALLOW=${settlementReport.batch.decisionCounts.allow}) | shortfall=${settlementReport.totals.total_shortfall_vnd.toLocaleString("en-US")} VND`,
          `- Sample Legacy Policy (${policyReport.document.relPath}): decision=${policyReport.decision} | findings=${policyReport.summary.totalFindings} (critical=${policyReport.summary.critical}, high=${policyReport.summary.high}, medium=${policyReport.summary.medium})`,
          `- E-Commerce Tax Impact Delta (${settlementReport.timeline.platform_withholding_statute}): level=${settlementReport.complianceImpact?.impact_level} | human_review_required=${settlementReport.complianceImpact?.human_review_required}`,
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

      const allDemoFindings = [...settlementReport.allFindings, ...policyReport.allFindings];
      const failed = shouldFailOnSeverity(allDemoFindings, opts.failOnSeverity);
      return {
        exitCode: failed ? 2 : 0,
        stdout: opts.outPath ? "" : renderedDemo,
        stderr: "",
        report: combined,
      };
    }

    const report = await auditEcommerceTarget({
      filePath: opts.filePath,
      workspaceRoot: opts.workspaceRoot,
      asOfDate: opts.asOfDate,
      offline: opts.offline,
      includeImpact: opts.includeImpact,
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
