#!/usr/bin/env node
/**
 * Zero-dependency CLI for `examples/vn-hr-labor-bhxh-compliance`.
 *
 * Audits Vietnam labor contracts / HR policies (`.md`, `.txt`) and JSON employee onboarding
 * batches against Labor Code `45/2019/QH14`, Decree `145/2020/NĐ-CP`, Social Insurance Law
 * transition `58/2014/QH13` -> `41/2024/QH15` (`2025-07-01`), and `#545` Decree `01/2021/NĐ-CP`
 * -> `168/2025/NĐ-CP`, or runs a hardened loopback HTTP compliance server.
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
  auditHrDocument,
  auditHrTarget,
  auditOnboardingBatch,
  MAX_SALARY_VND,
  SEVERITY_RANK,
} from "./auditor.mjs";
import {
  buildSarifReport,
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
import { createHrComplianceServer } from "./server.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STARTER_ROOT = resolve(__dirname, "..");

const VALID_FORMATS = new Set(["markdown", "json", "sarif"]);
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
    asOfDate: env.HR_COMPLIANCE_AS_OF_DATE || null,
    referenceLevelVnd: null,
    offline: env.HR_COMPLIANCE_OFFLINE === "true",
    serve: false,
    host: env.HR_COMPLIANCE_HOST || "127.0.0.1",
    port: Number(env.HR_COMPLIANCE_PORT || 8789),
    includeImpact: false,
    includeTemplates: false,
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
  const parsePositiveReferenceLevel = (val, flag) => {
    const trimmed = requireNonEmpty(val, flag).trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new Error(`Invalid ${flag} "${val}" (expected a positive integer 1..${MAX_SALARY_VND})`);
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > MAX_SALARY_VND) {
      throw new Error(`Invalid ${flag} "${val}" (expected a positive integer 1..${MAX_SALARY_VND})`);
    }
    return parsed;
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
    } else if (arg === "--include-templates") {
      opts.includeTemplates = true;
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
    } else if (arg === "--reference-level") {
      opts.referenceLevelVnd = parsePositiveReferenceLevel(nextValue(i, arg), arg);
      i += 1;
    } else if (arg.startsWith("--reference-level=")) {
      opts.referenceLevelVnd = parsePositiveReferenceLevel(
        arg.slice("--reference-level=".length),
        "--reference-level"
      );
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
    throw new Error(`Invalid --format "${opts.format}" (expected markdown|json|sarif)`);
  }
  if (!VALID_LANGS.has(opts.lang)) {
    throw new Error(`Invalid --lang "${opts.lang}" (expected en|vi|bilingual)`);
  }
  if (!VALID_FAIL_SEVERITIES.has(opts.failOnSeverity)) {
    throw new Error(
      `Invalid --fail-on-severity "${opts.failOnSeverity}" (expected critical|high|medium|low|none)`
    );
  }
  if (
    opts.referenceLevelVnd !== null &&
    (!Number.isSafeInteger(opts.referenceLevelVnd) ||
      opts.referenceLevelVnd <= 0 ||
      opts.referenceLevelVnd > MAX_SALARY_VND)
  ) {
    throw new Error(
      `Invalid --reference-level "${opts.referenceLevelVnd}" (expected a positive integer 1..${MAX_SALARY_VND})`
    );
  }
  if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) {
    throw new Error(`Invalid --port "${opts.port}" (expected 0..65535)`);
  }
  return opts;
}

export function getHelpText() {
  return [
    `${TOOL_NAME} v${PACKAGE_VERSION} — Zero-dependency Vietnam HR, Labor Contract & Social Insurance (BHXH 41/2024/QH15) Compliance Starter`,
    "",
    "Usage:",
    "  node src/cli.mjs <file.(md|txt|json)> [options]     Audit a labor contract/policy or onboarding batch",
    "  node src/cli.mjs --offline [--as-of 2026-07-01]     Run offline sample demo (contract + onboarding batch)",
    "  node src/cli.mjs --serve [--offline] [--host 127.0.0.1] [--port 8789]",
    "",
    "Options:",
    "  --offline                       Run deterministic offline fixtures (no network / no API key)",
    "  --format markdown|json|sarif    Report output format (default: markdown)",
    "  --lang bilingual|en|vi          Output language (default: bilingual)",
    "  --as-of YYYY-MM-DD              Point-in-time date (default: today in Asia/Ho_Chi_Minh)",
    "  --reference-level <vnd>         BHXH reference level in VND (default: by as-of date; 2340000 before 2026-07-01 [73/2024/NĐ-CP], 2530000 from 2026-07-01 [161/2026/NĐ-CP])",
    "  --include-impact                Include 58/2014/QH13 -> 41/2024/QH15 regulatory impact delta",
    "  --include-templates             Include official & curated HR legal templates",
    "  --fail-on-severity <level>      Exit 2 if findings >= critical|high|medium|low (default: none)",
    "  --workspace <dir>               Allowed workspace root for input/output paths (default: cwd)",
    "  --base-url <url>                DOS Legal API base URL (default: https://api.dos.ai/v1/law)",
    "  --allow-loopback                Allow local loopback HTTP base URL (testing/dev only)",
    "  --out <path>                    Write report to a workspace-scoped file instead of stdout",
    "  --serve                         Start hardened HTTP compliance server",
    "  --host <host>                   HTTP server bind host (default: 127.0.0.1)",
    "  --port <port>                   HTTP server bind port (default: 8789)",
    "  -h, --help                      Show help",
    "  -v, --version                   Show version",
    "",
    `Disclaimer (EN): ${BILINGUAL_DISCLAIMER.en}`,
    `Disclaimer (VI): ${BILINGUAL_DISCLAIMER.vi}`,
  ].join("\n");
}

function renderReport(report, { format, lang, secrets }) {
  if (format === "json") {
    return formatJsonReport(report, { secretsToRedact: secrets });
  }
  if (format === "sarif") {
    return formatSarifReport(report, { lang, secretsToRedact: secrets });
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
      const server = createHrComplianceServer({
        offline: opts.offline,
        apiKey,
        baseUrl: opts.baseUrl,
        allowLoopback: opts.allowLoopback,
        defaultAsOfDate: opts.asOfDate,
        defaultReferenceLevelVnd: opts.referenceLevelVnd,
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
          stderr: `Error: missing required target file (.md, .txt, or .json), or pass --offline / --serve.\n\n${getHelpText()}\n`,
        };
      }
      const demoDate = opts.asOfDate || "2026-07-01";
      const contractReport = await auditHrDocument({
        filePath: join("samples", "sample-labor-contract-legacy.md"),
        workspaceRoot: STARTER_ROOT,
        asOfDate: demoDate,
        offline: true,
        includeImpact: true,
        includeTemplates: true,
      });
      const batchReport = await auditOnboardingBatch({
        filePath: join("samples", "sample-onboarding-batch.json"),
        workspaceRoot: STARTER_ROOT,
        asOfDate: demoDate,
        referenceLevelVnd: opts.referenceLevelVnd,
        offline: true,
        includeImpact: true,
        includeTemplates: true,
      });

      const combined = {
        mode: "offline_demo",
        version: PACKAGE_VERSION,
        as_of_date: demoDate,
        contract_audit: contractReport,
        onboarding_audit: batchReport,
        disclaimer: BILINGUAL_DISCLAIMER,
      };

      let renderedDemo;
      if (opts.format === "json") {
        renderedDemo = formatJsonReport(combined, { secretsToRedact: secrets });
      } else if (opts.format === "sarif") {
        const contractSarif = buildSarifReport(contractReport, { lang: opts.lang, secretsToRedact: secrets });
        const batchSarif = buildSarifReport(batchReport, { lang: opts.lang, secretsToRedact: secrets });
        renderedDemo = `${JSON.stringify(
          {
            $schema: contractSarif.$schema,
            version: contractSarif.version,
            runs: [...contractSarif.runs, ...batchSarif.runs],
          },
          null,
          2
        )}\n`;
      } else {
        renderedDemo = [
          `[offline_demo] ${TOOL_NAME} v${PACKAGE_VERSION} (as_of=${demoDate})`,
          `- Sample Legacy Contract: decision=${contractReport.decision} | findings=${contractReport.summary.totalFindings} (critical=${contractReport.summary.critical}, high=${contractReport.summary.high}, medium=${contractReport.summary.medium})`,
          `- Sample Onboarding Batch (${batchReport.batch.batchId}): decision=${batchReport.decision} | employees=${batchReport.batch.employeeCount} (HOLD=${batchReport.batch.decisionCounts.hold}, WARN=${batchReport.batch.decisionCounts.warn}, ALLOW=${batchReport.batch.decisionCounts.allow})`,
          `- BHXH 41/2024/QH15 Impact Delta: level=${batchReport.complianceImpact?.impact_level} | human_review_required=${batchReport.complianceImpact?.human_review_required}`,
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

      const allDemoFindings = [...contractReport.allFindings, ...batchReport.allFindings];
      const failed = shouldFailOnSeverity(allDemoFindings, opts.failOnSeverity);
      return {
        exitCode: failed ? 2 : 0,
        stdout: opts.outPath ? "" : renderedDemo,
        stderr: "",
        report: combined,
      };
    }

    const report = await auditHrTarget({
      filePath: opts.filePath,
      workspaceRoot: opts.workspaceRoot,
      asOfDate: opts.asOfDate,
      referenceLevelVnd: opts.referenceLevelVnd,
      offline: opts.offline,
      includeImpact: opts.includeImpact,
      includeTemplates: opts.includeTemplates,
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
