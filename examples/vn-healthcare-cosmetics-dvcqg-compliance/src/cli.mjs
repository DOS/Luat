#!/usr/bin/env node
/**
 * Zero-dependency CLI for `examples/vn-healthcare-cosmetics-dvcqg-compliance`.
 *
 * Audits Vietnam cosmetics, functional foods/health supplements, ordinary foods,
 * medical devices (Class A/B vs C/D), and pharmacy product dossiers (`.csv`, `.json`)
 * and marketing/labeling copy (`.md`, `.txt`), or runs a hardened loopback HTTP server.
 *
 * Exit codes:
 * - 0: Audit completed without breaching `--fail-on-severity` / `--fail-on-hold`
 * - 2: Findings met or exceeded `--fail-on-severity` (or `decision === "HOLD"` with `--fail-on-hold`)
 * - 1: Usage, security, file-read, or runtime error (secret-redacted)
 *
 * @license Apache-2.0
 */

import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  SEVERITY_RANK,
  auditCopyDocument,
  auditHealthcareTarget,
  auditProductDossiers,
  createVnHealthcareDvcqgAuditor,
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
  DEFAULT_API_BASE_URL,
  LOOPBACK_HOSTS,
  PACKAGE_VERSION,
  TOOL_NAME,
  redactSecrets,
  resolveSafeWorkspacePath,
  validateIsoDate,
} from "./security.mjs";
import { createHealthcareComplianceServer } from "./server.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STARTER_ROOT = resolve(__dirname, "..");

const VALID_FORMATS = new Set(["summary", "markdown", "md", "json", "csv", "sarif"]);
const VALID_LANGS = new Set(["en", "vi", "bilingual"]);
const VALID_FAIL_SEVERITIES = new Set(["critical", "high", "medium", "low", "none"]);

export function shouldFailOnSeverity(findings, failOnSeverity = "none") {
  if (!failOnSeverity || failOnSeverity === "none") return false;
  const threshold = SEVERITY_RANK[failOnSeverity];
  if (!threshold) {
    throw new Error(
      `Invalid --fail-on-severity value "${failOnSeverity}" (expected critical|high|medium|low|none).`,
    );
  }
  return findings.some((f) => (SEVERITY_RANK[f.severity] || 0) >= threshold);
}

export function parseCliArgs(argv, env = process.env) {
  const opts = {
    filePath: null,
    workspaceRoot: process.cwd(),
    format: "summary",
    lang: "bilingual",
    asOfDate: null,
    fallbackAsOfDate: env.COMPLIANCE_AS_OF_DATE || null,
    category: null,
    advertising: false,
    offline: env.COMPLIANCE_OFFLINE === "true",
    serve: false,
    host: env.COMPLIANCE_HOST || "127.0.0.1",
    port: Number(env.COMPLIANCE_PORT || 8790),
    baseUrl: env.DOS_LAW_BASE_URL || DEFAULT_API_BASE_URL,
    allowLoopbackHttp: false,
    failOnSeverity: "none",
    failOnHold: false,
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
    if (arg === "-h" || arg === "--help") opts.help = true;
    else if (arg === "-v" || arg === "--version") opts.version = true;
    else if (arg === "--offline") opts.offline = true;
    else if (arg === "--serve") opts.serve = true;
    else if (arg === "--allow-loopback") opts.allowLoopbackHttp = true;
    else if (arg === "--advertising") opts.advertising = true;
    else if (arg === "--fail-on-hold") opts.failOnHold = true;
    else if (arg === "--json") opts.format = "json";
    else if (arg === "--markdown" || arg === "--md") opts.format = "markdown";
    else if (arg === "--csv") opts.format = "csv";
    else if (arg === "--sarif") opts.format = "sarif";
    else if (arg === "--format") {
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
    } else if (arg === "--category") {
      opts.category = requireNonEmpty(nextValue(i, arg), arg);
      i += 1;
    } else if (arg.startsWith("--category=")) {
      opts.category = requireNonEmpty(arg.slice("--category=".length), "--category");
    } else if (arg === "--input") {
      opts.filePath = requireNonEmpty(nextValue(i, arg), arg);
      i += 1;
    } else if (arg.startsWith("--input=")) {
      opts.filePath = requireNonEmpty(arg.slice("--input=".length), "--input");
    } else if (arg === "--fail-on-severity") {
      opts.failOnSeverity = requireNonEmpty(nextValue(i, arg), arg).toLowerCase();
      i += 1;
    } else if (arg.startsWith("--fail-on-severity=")) {
      opts.failOnSeverity = requireNonEmpty(
        arg.slice("--fail-on-severity=".length),
        "--fail-on-severity",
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
    throw new Error(`Invalid --format "${opts.format}" (expected summary|markdown|json|csv|sarif)`);
  }
  if (!VALID_LANGS.has(opts.lang)) {
    throw new Error(`Invalid --lang "${opts.lang}" (expected en|vi|bilingual)`);
  }
  if (!VALID_FAIL_SEVERITIES.has(opts.failOnSeverity)) {
    throw new Error(
      `Invalid --fail-on-severity "${opts.failOnSeverity}" (expected critical|high|medium|low|none)`,
    );
  }
  if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) {
    throw new Error(`Invalid --port "${opts.port}" (expected 0..65535)`);
  }

  return opts;
}

export function getHelpText() {
  return [
    `${TOOL_NAME} v${PACKAGE_VERSION} — Zero-dependency Vietnam Healthcare, Cosmetics, Supplements & Medical Device DVCQG Compliance Starter`,
    "",
    "Usage:",
    "  node src/cli.mjs <file.(csv|json|md|txt)> [options]   Audit product dossiers or ad/label copy",
    "  node src/cli.mjs --offline [--as-of 2026-07-01]       Run offline sample demo (CSV dossiers + ad copy)",
    "  node src/cli.mjs --serve [--offline] [--host 127.0.0.1] [--port 8790]",
    "",
    "Options:",
    "  --offline                                Run deterministic offline fixtures (no network / no API key)",
    "  --format summary|markdown|json|csv|sarif Report output format (default: summary)",
    "  --lang bilingual|en|vi                   Output language (default: bilingual)",
    "  --as-of YYYY-MM-DD                       Point-in-time date (default: today in Asia/Ho_Chi_Minh)",
    "  --category <category>                    Override category for .md/.txt copy audits",
    "  --advertising                            Enforce advertising confirmation (XNQC) / disclosure checks on .md/.txt copy",
    "  --fail-on-severity <level>               Exit 2 if findings >= critical|high|medium|low (default: none)",
    "  --fail-on-hold                           Exit 2 when gate decision is HOLD",
    "  --workspace <dir>                        Allowed workspace root for input/output paths (default: cwd)",
    "  --base-url <url>                         DOS Legal API base URL (default: https://api.dos.ai/v1/law)",
    "  --allow-loopback                         Allow local loopback HTTP base URL (testing/dev only)",
    "  --out <path>                             Write report to workspace-scoped file instead of stdout",
    "  --serve                                  Start hardened loopback HTTP compliance server",
    "  --host <host>                            HTTP server bind host (default: 127.0.0.1)",
    "  --port <port>                            HTTP server bind port (default: 8790)",
    "  -h, --help                               Show help",
    "  -v, --version                            Show version",
    "",
    `Disclaimer (EN): ${BILINGUAL_DISCLAIMER.en}`,
    `Miễn trừ (VI): ${BILINGUAL_DISCLAIMER.vi}`,
  ].join("\n");
}

function formatSummaryText(report) {
  const out = [];
  if (report.kind === "product_dossiers_batch") {
    out.push(
      `[${report.mode}_audit] ${TOOL_NAME} v${PACKAGE_VERSION} (decision=${report.decision} | as_of=${report.asOfDate} | products=${report.batch.productCount}: ALLOW=${report.batch.decisionCounts.allow}, WARN=${report.batch.decisionCounts.warn}, HOLD=${report.batch.decisionCounts.hold})`,
    );
    for (const p of report.products) {
      const codes = p.findings.map((f) => f.ruleId).join(",") || "OK";
      out.push(
        `- ${p.product_id} (${p.category || "invalid"}${p.device_class ? `/Class-${p.device_class}` : ""}): decision=${p.decision} | reg=${p.registration_number || "NONE"} | findings=${codes}`,
      );
    }
    for (const bf of (report.allFindings || []).filter((f) => !f.productId)) {
      out.push(`- [BATCH/${bf.severity.toUpperCase()}] ${bf.ruleId} — ${bf.title.en}`);
    }
  } else {
    out.push(
      `[${report.mode}_audit] ${TOOL_NAME} v${PACKAGE_VERSION} (decision=${report.decision} | as_of=${report.asOfDate} | document=${report.document?.relPath} | findings=${report.summary.totalFindings})`,
    );
    for (const f of report.allFindings) {
      out.push(`- [${f.severity.toUpperCase()}] Line ${f.line || 1}: ${f.ruleId} — ${f.title.en}`);
    }
  }
  out.push(`Disclaimer (EN): ${BILINGUAL_DISCLAIMER.en}`);
  out.push(`Miễn trừ (VI): ${BILINGUAL_DISCLAIMER.vi}`);
  return `${out.join("\n")}\n`;
}

function renderReport(report, { format, lang, secrets }) {
  if (format === "json") return formatJsonReport(report, { secretsToRedact: secrets });
  if (format === "csv") return formatCsvReport(report, { secretsToRedact: secrets });
  if (format === "sarif") return formatSarifReport(report, { lang, secretsToRedact: secrets });
  if (format === "markdown" || format === "md") {
    return formatMarkdownReport(report, { lang, secretsToRedact: secrets });
  }
  return redactSecrets(formatSummaryText(report), secrets);
}

export async function runCli(argv = process.argv.slice(2), env = process.env) {
  const apiKey = typeof env.DOS_API_KEY === "string" ? env.DOS_API_KEY.trim() : "";
  const webhookSecret =
    typeof env.COMPLIANCE_WEBHOOK_SECRET === "string" ? env.COMPLIANCE_WEBHOOK_SECRET.trim() : "";
  const secrets = [apiKey, webhookSecret].filter(Boolean);

  try {
    const opts = parseCliArgs(argv, env);
    if (opts.help) {
      return { exitCode: 0, stdout: `${getHelpText()}\n`, stderr: "" };
    }
    if (opts.version) {
      return { exitCode: 0, stdout: `${TOOL_NAME} ${PACKAGE_VERSION}\n`, stderr: "" };
    }

    if (opts.serve) {
      if (!opts.offline && !LOOPBACK_HOSTS.has(opts.host.toLowerCase()) && !webhookSecret) {
        throw new Error(
          `Refusing to bind non-loopback host "${opts.host}" in live mode without COMPLIANCE_WEBHOOK_SECRET configured.`,
        );
      }
      const auditor = createVnHealthcareDvcqgAuditor({
        offline: opts.offline,
        apiKey,
        baseUrl: opts.baseUrl,
        allowLoopbackHttp: opts.allowLoopbackHttp,
        webhookSecret,
      });
      const resolvedServerDefaultDate = opts.asOfDate ?? opts.fallbackAsOfDate;
      if (resolvedServerDefaultDate) {
        validateIsoDate(resolvedServerDefaultDate, "as_of_date");
      }
      const server = createHealthcareComplianceServer(auditor, {
        requireWebhookSignature: Boolean(webhookSecret),
        defaultAsOfDate: resolvedServerDefaultDate,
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

    // Bundled offline demo when no target file is specified with --offline
    if (!opts.filePath) {
      if (!opts.offline) {
        return {
          exitCode: 1,
          stdout: "",
          stderr: `Error: Pass --offline to run the sample demo, or specify a target file (.csv|.json|.md|.txt) / --serve.\n\n${getHelpText()}\n`,
        };
      }
      const demoDate = opts.asOfDate || opts.fallbackAsOfDate || "2026-07-01";
      const dossiersReport = await auditProductDossiers({
        filePath: join("samples", "product-dossiers-batch.csv"),
        workspaceRoot: STARTER_ROOT,
        asOfDate: demoDate,
        offline: true,
      });
      const copyReport = await auditCopyDocument({
        filePath: join("samples", "ad-copy-violations.md"),
        workspaceRoot: STARTER_ROOT,
        asOfDate: demoDate,
        offline: true,
      });
      const combined = {
        mode: "offline_demo",
        version: PACKAGE_VERSION,
        as_of_date: demoDate,
        decision:
          dossiersReport.decision === "HOLD" || copyReport.decision === "HOLD"
            ? "HOLD"
            : dossiersReport.decision === "WARN" || copyReport.decision === "WARN"
              ? "WARN"
              : "ALLOW",
        dossiers_audit: dossiersReport,
        copy_audit: copyReport,
        disclaimer: BILINGUAL_DISCLAIMER,
      };

      let renderedDemo;
      if (opts.format === "json") {
        renderedDemo = formatJsonReport(combined, { secretsToRedact: secrets });
      } else if (opts.format === "csv") {
        renderedDemo = formatCsvReport(dossiersReport, { secretsToRedact: secrets });
      } else if (opts.format === "sarif") {
        const s1 = buildSarifReport(dossiersReport, {
          lang: opts.lang,
          secretsToRedact: secrets,
          automationId: `${TOOL_NAME}/demo-dossiers`,
        });
        const s2 = buildSarifReport(copyReport, {
          lang: opts.lang,
          secretsToRedact: secrets,
          automationId: `${TOOL_NAME}/demo-copy`,
        });
        renderedDemo = `${JSON.stringify(
          { $schema: s1.$schema, version: s1.version, runs: [...s1.runs, ...s2.runs] },
          null,
          2,
        )}\n`;
      } else if (opts.format === "markdown" || opts.format === "md") {
        renderedDemo = `${formatMarkdownReport(dossiersReport, { lang: opts.lang, secretsToRedact: secrets })}\n---\n\n${formatMarkdownReport(copyReport, { lang: opts.lang, secretsToRedact: secrets })}`;
      } else {
        renderedDemo = [
          `[offline_demo] ${TOOL_NAME} v${PACKAGE_VERSION} (as_of=${demoDate} | decision=${combined.decision})`,
          `- Product Dossiers CSV: decision=${dossiersReport.decision} | products=${dossiersReport.batch.productCount} (ALLOW=${dossiersReport.batch.decisionCounts.allow}, WARN=${dossiersReport.batch.decisionCounts.warn}, HOLD=${dossiersReport.batch.decisionCounts.hold}) | findings=${dossiersReport.summary.totalFindings}`,
          `- Ad/Label Copy Markdown: decision=${copyReport.decision} | findings=${copyReport.summary.totalFindings} (critical=${copyReport.summary.critical}, high=${copyReport.summary.high}, medium=${copyReport.summary.medium})`,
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

      const allDemoFindings = [...dossiersReport.allFindings, ...copyReport.allFindings];
      const breached =
        shouldFailOnSeverity(allDemoFindings, opts.failOnSeverity) ||
        (opts.failOnHold && combined.decision === "HOLD");
      return {
        exitCode: breached ? 2 : 0,
        stdout: opts.outPath ? "" : renderedDemo,
        stderr: "",
        report: combined,
      };
    }

    const report = await auditHealthcareTarget({
      filePath: opts.filePath,
      workspaceRoot: opts.workspaceRoot,
      category: opts.category,
      hasAdvertising: opts.advertising,
      asOfDate: opts.asOfDate,
      fallbackAsOfDate: opts.fallbackAsOfDate,
      offline: opts.offline,
      apiKey,
      baseUrl: opts.baseUrl,
      allowLoopbackHttp: opts.allowLoopbackHttp,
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

    const breached =
      shouldFailOnSeverity(report.allFindings, opts.failOnSeverity) ||
      (opts.failOnHold && report.decision === "HOLD");

    return {
      exitCode: breached ? 2 : 0,
      stdout: opts.outPath ? "" : rendered,
      stderr: "",
      report,
    };
  } catch (err) {
    return {
      exitCode: 1,
      stdout: "",
      stderr: `Error: ${redactSecrets(err instanceof Error ? err.message : String(err), secrets)}\n`,
    };
  }
}

const isDirectEntry =
  process.argv[1] &&
  pathToFileURL(realpathSync(resolve(process.argv[1]))).href === import.meta.url;

if (isDirectEntry) {
  runCli().then((res) => {
    if (res.stdout) process.stdout.write(res.stdout);
    if (res.stderr) process.stderr.write(res.stderr);
    if (!res.server) {
      process.exitCode = res.exitCode;
    }
  });
}
