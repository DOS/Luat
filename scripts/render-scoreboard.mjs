#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const DEFAULT_SCHEMA_PATH = join(
  REPO_ROOT,
  "specs/benchmark-report.schema.json"
);
export const DEFAULT_REPORTS_DIR = join(
  REPO_ROOT,
  "benchmarks/scoreboards/reports"
);
export const DEFAULT_README_PATH = join(REPO_ROOT, "benchmarks/README.md");

export const SCOREBOARD_BEGIN_MARKER = "<!-- BEGIN:PUBLISHED_SCOREBOARD -->";
export const SCOREBOARD_END_MARKER = "<!-- END:PUBLISHED_SCOREBOARD -->";

const TABLE_HEADER_LINES = [
  "| Run Date | Suite Version | Parse Integrity | Search p95 | Citation Existence | Point-in-Time Validity | Fabricated Abstention | Report |",
  "|---|---|---:|---:|---:|---:|---:|---|",
];
const PENDING_ROW =
  "| *Pending Wave 1 Stream 4* | `v0.1.0` | TBD | TBD | TBD | TBD | TBD | [`scoreboards/`](./scoreboards/README.md) |";

const SECRET_KEY_RE = /dos_sk_[A-Za-z0-9]{20,}/;
const ISO_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}(?:T.+)?$/;

const NULLABLE_RATE_METRICS = new Set([
  "recall_at_10",
  "mrr",
  "ndcg_at_10",
  "multi_hop_accuracy",
  "citation_existence_accuracy",
  "temporal_validity_accuracy_2025_2026",
  "abstention_rate",
  "false_abstention_rate",
]);

const REQUIRED_NUMBER_METRICS = new Set([
  "mean_latency_ms",
  "p95_latency_ms",
  "total_token_cost_usd",
  "mean_token_cost_usd",
]);

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkObjectKeys(obj, requiredKeys, allowedKeys, pathLabel, errors) {
  for (const key of requiredKeys) {
    if (!(key in obj)) {
      errors.push(`${pathLabel}: missing required field "${key}"`);
    }
  }
  const allowed = new Set(allowedKeys);
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      errors.push(`${pathLabel}: unexpected additional property "${key}"`);
    }
  }
}

function checkNonNegativeInt(value, pathLabel, errors) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    errors.push(`${pathLabel}: expected integer >= 0`);
  }
}

function checkFiniteNumber(value, pathLabel, errors) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    errors.push(`${pathLabel}: expected finite number`);
  }
}

function checkNonEmptyString(value, pathLabel, errors) {
  if (typeof value !== "string" || value.length === 0) {
    errors.push(`${pathLabel}: expected non-empty string`);
  }
}

export function loadBenchmarkSchema(schemaPath = DEFAULT_SCHEMA_PATH) {
  return JSON.parse(readFileSync(schemaPath, "utf8"));
}

/**
 * Validates a parsed PublicBenchmarkReport object (and optional raw JSON text)
 * against specs/benchmark-report.schema.json rules.
 *
 * @returns {string[]} List of validation errors (empty when valid).
 */
export function validateBenchmarkReport(
  report,
  { schema = loadBenchmarkSchema(), rawText = null, sourceName = "report" } = {}
) {
  const errors = [];

  if (typeof rawText === "string" && SECRET_KEY_RE.test(rawText)) {
    errors.push(`${sourceName}: appears to contain a real dos_sk_ API key`);
  }

  if (!isPlainObject(report)) {
    errors.push(`${sourceName}: root JSON value must be an object`);
    return errors;
  }

  const rootRequired = schema.required ?? [];
  const rootAllowed = Object.keys(schema.properties ?? {});
  checkObjectKeys(report, rootRequired, rootAllowed, sourceName, errors);

  const expectedSchemaVersion = schema.properties?.schema_version?.const;
  if (report.schema_version !== expectedSchemaVersion) {
    errors.push(
      `${sourceName}.schema_version: expected "${expectedSchemaVersion}", got ${JSON.stringify(report.schema_version)}`
    );
  }

  if (
    typeof report.generated_at !== "string" ||
    report.generated_at.length === 0 ||
    !ISO_DATE_PREFIX_RE.test(report.generated_at) ||
    Number.isNaN(Date.parse(report.generated_at))
  ) {
    errors.push(
      `${sourceName}.generated_at: expected valid ISO date/datetime string`
    );
  }

  const expectedSanitized =
    schema.properties?.sanitized_for_public_release?.const;
  if (report.sanitized_for_public_release !== expectedSanitized) {
    errors.push(
      `${sourceName}.sanitized_for_public_release: must be ${String(expectedSanitized)}`
    );
  }

  if (typeof report.overall_gate_passed !== "boolean") {
    errors.push(`${sourceName}.overall_gate_passed: expected boolean`);
  }

  // Validate dataset
  const datasetSchema = schema.properties?.dataset;
  if (!isPlainObject(report.dataset)) {
    errors.push(`${sourceName}.dataset: expected object`);
  } else {
    checkObjectKeys(
      report.dataset,
      datasetSchema.required ?? [],
      Object.keys(datasetSchema.properties ?? {}),
      `${sourceName}.dataset`,
      errors
    );
    checkNonEmptyString(
      report.dataset.dataset_id,
      `${sourceName}.dataset.dataset_id`,
      errors
    );
    checkNonEmptyString(
      report.dataset.version,
      `${sourceName}.dataset.version`,
      errors
    );
    checkNonEmptyString(
      report.dataset.description,
      `${sourceName}.dataset.description`,
      errors
    );
    checkNonNegativeInt(
      report.dataset.total_cases,
      `${sourceName}.dataset.total_cases`,
      errors
    );
    for (const mapField of ["by_suite", "by_category", "by_domain"]) {
      const mapVal = report.dataset[mapField];
      if (!isPlainObject(mapVal)) {
        errors.push(`${sourceName}.dataset.${mapField}: expected object`);
      } else {
        for (const [k, v] of Object.entries(mapVal)) {
          checkNonNegativeInt(
            v,
            `${sourceName}.dataset.${mapField}.${k}`,
            errors
          );
        }
      }
    }
  }

  // Validate axes (must cover all 8 BenchmarkAxis enum entries)
  const expectedAxes = schema.$defs?.BenchmarkAxis?.enum ?? [];
  const axisSchema = schema.$defs?.PublicAxisReport;
  const candidateSchema = schema.$defs?.PublicCandidateReport;
  const metricsSchema = candidateSchema?.properties?.metrics;

  if (!Array.isArray(report.axes)) {
    errors.push(`${sourceName}.axes: expected array`);
    return errors;
  }

  const seenAxes = new Set();
  for (let i = 0; i < report.axes.length; i++) {
    const axisObj = report.axes[i];
    const axisPath = `${sourceName}.axes[${i}]`;
    if (!isPlainObject(axisObj)) {
      errors.push(`${axisPath}: expected object`);
      continue;
    }

    checkObjectKeys(
      axisObj,
      axisSchema.required ?? [],
      Object.keys(axisSchema.properties ?? {}),
      axisPath,
      errors
    );

    if (!expectedAxes.includes(axisObj.axis)) {
      errors.push(
        `${axisPath}.axis: invalid axis ${JSON.stringify(axisObj.axis)}`
      );
    } else if (seenAxes.has(axisObj.axis)) {
      errors.push(`${axisPath}.axis: duplicate axis "${axisObj.axis}"`);
    } else {
      seenAxes.add(axisObj.axis);
    }

    checkNonEmptyString(axisObj.label, `${axisPath}.label`, errors);
    checkNonEmptyString(
      axisObj.candidates_scope,
      `${axisPath}.candidates_scope`,
      errors
    );
    if (
      !Array.isArray(axisObj.primary_metrics) ||
      !axisObj.primary_metrics.every((m) => typeof m === "string")
    ) {
      errors.push(`${axisPath}.primary_metrics: expected string[]`);
    }
    checkNonNegativeInt(axisObj.case_count, `${axisPath}.case_count`, errors);
    if (
      axisObj.winner_candidate_id !== null &&
      typeof axisObj.winner_candidate_id !== "string"
    ) {
      errors.push(
        `${axisPath}.winner_candidate_id: expected string or null`
      );
    }

    if (!Array.isArray(axisObj.candidates)) {
      errors.push(`${axisPath}.candidates: expected array`);
      continue;
    }

    for (let j = 0; j < axisObj.candidates.length; j++) {
      const cand = axisObj.candidates[j];
      const candPath = `${axisPath}.candidates[${j}]`;
      if (!isPlainObject(cand)) {
        errors.push(`${candPath}: expected object`);
        continue;
      }

      checkObjectKeys(
        cand,
        candidateSchema.required ?? [],
        Object.keys(candidateSchema.properties ?? {}),
        candPath,
        errors
      );

      if (
        typeof cand.rank !== "number" ||
        !Number.isInteger(cand.rank) ||
        cand.rank < 1
      ) {
        errors.push(`${candPath}.rank: expected integer >= 1`);
      }
      checkNonEmptyString(
        cand.candidate_id,
        `${candPath}.candidate_id`,
        errors
      );
      checkNonEmptyString(
        cand.candidate_name,
        `${candPath}.candidate_name`,
        errors
      );
      if (typeof cand.description !== "string") {
        errors.push(`${candPath}.description: expected string`);
      }
      if (!isPlainObject(cand.config_summary)) {
        errors.push(`${candPath}.config_summary: expected object`);
      }
      checkFiniteNumber(
        cand.composite_score,
        `${candPath}.composite_score`,
        errors
      );
      if (typeof cand.gate_passed !== "boolean") {
        errors.push(`${candPath}.gate_passed: expected boolean`);
      }
      if (
        !Array.isArray(cand.gate_failures) ||
        !cand.gate_failures.every((f) => typeof f === "string")
      ) {
        errors.push(`${candPath}.gate_failures: expected string[]`);
      }

      const metrics = cand.metrics;
      const metricsPath = `${candPath}.metrics`;
      if (!isPlainObject(metrics)) {
        errors.push(`${metricsPath}: expected object`);
        continue;
      }
      checkObjectKeys(
        metrics,
        metricsSchema.required ?? [],
        Object.keys(metricsSchema.properties ?? {}),
        metricsPath,
        errors
      );
      checkNonNegativeInt(
        metrics.total_cases,
        `${metricsPath}.total_cases`,
        errors
      );
      for (const field of NULLABLE_RATE_METRICS) {
        const val = metrics[field];
        if (val !== null && (typeof val !== "number" || !Number.isFinite(val))) {
          errors.push(`${metricsPath}.${field}: expected finite number or null`);
        }
      }
      for (const field of REQUIRED_NUMBER_METRICS) {
        checkFiniteNumber(metrics[field], `${metricsPath}.${field}`, errors);
      }
      if (!isPlainObject(metrics.axis_metrics)) {
        errors.push(`${metricsPath}.axis_metrics: expected object`);
      } else {
        for (const [k, v] of Object.entries(metrics.axis_metrics)) {
          checkFiniteNumber(
            v,
            `${metricsPath}.axis_metrics.${k}`,
            errors
          );
        }
      }
    }
  }

  for (const expectedAxis of expectedAxes) {
    if (!seenAxes.has(expectedAxis)) {
      errors.push(
        `${sourceName}.axes: missing required BenchmarkAxis "${expectedAxis}"`
      );
    }
  }

  return errors;
}

function escapeMarkdownCell(value) {
  return String(value).replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ").trim();
}

function toPosixRelative(fromDir, targetPath) {
  const rel = relative(fromDir, targetPath).replace(/\\/g, "/");
  return rel.startsWith(".") ? rel : `./${rel}`;
}

function pickWinnerCandidate(axisReport) {
  if (
    !axisReport ||
    !Array.isArray(axisReport.candidates) ||
    axisReport.candidates.length === 0
  ) {
    return null;
  }
  if (axisReport.winner_candidate_id !== null) {
    const byId = axisReport.candidates.find(
      (c) => c.candidate_id === axisReport.winner_candidate_id
    );
    if (byId) return byId;
  }
  return [...axisReport.candidates].sort((a, b) => a.rank - b.rank)[0];
}

function pickMetricValue(
  axesByName,
  preferredAxes,
  extractor,
  { allowAnyFallback = false } = {}
) {
  for (const axisName of preferredAxes) {
    const winner = pickWinnerCandidate(axesByName.get(axisName));
    if (!winner) continue;
    const val = extractor(winner.metrics);
    if (typeof val === "number" && Number.isFinite(val)) {
      return val;
    }
  }
  if (allowAnyFallback) {
    for (const axisReport of axesByName.values()) {
      const winner = pickWinnerCandidate(axisReport);
      if (!winner) continue;
      const val = extractor(winner.metrics);
      if (typeof val === "number" && Number.isFinite(val)) {
        return val;
      }
    }
  }
  return null;
}

function formatPercent(value) {
  if (value === null) return "N/A";
  const pct = value <= 1 ? value * 100 : value;
  return `${pct.toFixed(1)}%`;
}

function formatLatencyMs(value) {
  if (value === null) return "N/A";
  return Number.isInteger(value)
    ? `${value}ms`
    : `${Number(value.toFixed(1))}ms`;
}

function formatSuiteVersion(version) {
  const trimmed = escapeMarkdownCell(version);
  if (trimmed.startsWith("v")) return `\`${trimmed}\``;
  return /^\d/.test(trimmed) ? `\`v${trimmed}\`` : `\`${trimmed}\``;
}

function formatReportLink(reportFilePath, readmeDir) {
  const fileName = escapeMarkdownCell(basename(reportFilePath));
  const jsonHref = toPosixRelative(readmeDir, reportFilePath);
  const siblingMd = reportFilePath.replace(/\.json$/i, ".md");
  const parentMd = join(
    dirname(dirname(reportFilePath)),
    basename(siblingMd)
  );
  const mdPath = existsSync(siblingMd)
    ? siblingMd
    : existsSync(parentMd)
      ? parentMd
      : null;

  if (mdPath) {
    const mdHref = toPosixRelative(readmeDir, mdPath);
    return `[\`${fileName}\`](${jsonHref}) · [Summary](${mdHref})`;
  }
  return `[\`${fileName}\`](${jsonHref})`;
}

export function extractScoreboardRow(
  report,
  reportFilePath,
  readmeDir = dirname(DEFAULT_README_PATH)
) {
  const axesByName = new Map(report.axes.map((a) => [a.axis, a]));

  const runDate = escapeMarkdownCell(report.generated_at.slice(0, 10));
  const suiteVersion = formatSuiteVersion(report.dataset.version);

  const parseIntegrity = pickMetricValue(
    axesByName,
    ["document_parsing"],
    (m) =>
      m.axis_metrics.parse_integrity ??
      m.axis_metrics.parse_integrity_rate ??
      m.axis_metrics.clause_boundary_f1 ??
      null
  );

  const searchP95 = pickMetricValue(
    axesByName,
    ["retrieval", "full_text_search"],
    (m) => m.p95_latency_ms,
    { allowAnyFallback: true }
  );

  const citationExistence = pickMetricValue(
    axesByName,
    ["ai_reasoning", "retrieval"],
    (m) => m.citation_existence_accuracy,
    { allowAnyFallback: true }
  );

  const pointInTimeValidity = pickMetricValue(
    axesByName,
    ["ai_reasoning", "retrieval"],
    (m) => m.temporal_validity_accuracy_2025_2026,
    { allowAnyFallback: true }
  );

  const fabricatedAbstention = pickMetricValue(
    axesByName,
    ["ai_reasoning", "retrieval"],
    (m) => m.abstention_rate,
    { allowAnyFallback: true }
  );

  const reportLink = formatReportLink(reportFilePath, readmeDir);

  return `| ${runDate} | ${suiteVersion} | ${formatPercent(parseIntegrity)} | ${formatLatencyMs(searchP95)} | ${formatPercent(citationExistence)} | ${formatPercent(pointInTimeValidity)} | ${formatPercent(fabricatedAbstention)} | ${reportLink} |`;
}

export function renderScoreboardTable(
  entries,
  readmeDir = dirname(DEFAULT_README_PATH)
) {
  if (entries.length === 0) {
    return [...TABLE_HEADER_LINES, PENDING_ROW].join("\n");
  }

  const sorted = [...entries].sort((a, b) => {
    const timeDiff =
      Date.parse(b.report.generated_at) - Date.parse(a.report.generated_at);
    if (timeDiff !== 0) return timeDiff;
    return basename(b.filePath).localeCompare(basename(a.filePath));
  });

  const rows = sorted.map(({ report, filePath }) =>
    extractScoreboardRow(report, filePath, readmeDir)
  );
  return [...TABLE_HEADER_LINES, ...rows].join("\n");
}

export function updateReadmeWithTable(readmeContent, tableMarkdown) {
  const beginIndex = readmeContent.indexOf(SCOREBOARD_BEGIN_MARKER);
  const endIndex = readmeContent.indexOf(SCOREBOARD_END_MARKER);

  if (beginIndex === -1 || endIndex === -1) {
    throw new Error(
      `Missing scoreboard markers (${SCOREBOARD_BEGIN_MARKER} / ${SCOREBOARD_END_MARKER})`
    );
  }
  if (
    readmeContent.indexOf(SCOREBOARD_BEGIN_MARKER, beginIndex + 1) !== -1 ||
    readmeContent.indexOf(SCOREBOARD_END_MARKER, endIndex + 1) !== -1
  ) {
    throw new Error("Duplicate scoreboard markers found in README");
  }
  if (beginIndex >= endIndex) {
    throw new Error("Scoreboard BEGIN marker must appear before END marker");
  }

  const before = readmeContent.slice(0, beginIndex + SCOREBOARD_BEGIN_MARKER.length);
  const after = readmeContent.slice(endIndex);
  return `${before}\n${tableMarkdown}\n${after}`;
}

export function loadAndValidateReports(
  reportsDir = DEFAULT_REPORTS_DIR,
  { schemaPath = DEFAULT_SCHEMA_PATH, requireReportsDir = false } = {}
) {
  if (!existsSync(reportsDir)) {
    if (requireReportsDir) {
      throw new Error(`Reports directory does not exist: ${reportsDir}`);
    }
    return [];
  }

  const schema = loadBenchmarkSchema(schemaPath);
  const jsonFiles = readdirSync(reportsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => entry.name)
    .sort();

  const allErrors = [];
  const entries = [];

  for (const fileName of jsonFiles) {
    const filePath = join(reportsDir, fileName);
    const rawText = readFileSync(filePath, "utf8");
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      allErrors.push(`${fileName}: invalid JSON (${err.message})`);
      continue;
    }

    const fileErrors = validateBenchmarkReport(parsed, {
      schema,
      rawText,
      sourceName: fileName,
    });
    if (fileErrors.length > 0) {
      allErrors.push(...fileErrors);
      continue;
    }

    entries.push({ filePath, report: parsed });
  }

  if (allErrors.length > 0) {
    throw new Error(
      `Benchmark report validation failed:\n  - ${allErrors.join("\n  - ")}`
    );
  }

  return entries;
}

export function runRenderScoreboard({
  check = false,
  reportsDir = DEFAULT_REPORTS_DIR,
  readmePath = DEFAULT_README_PATH,
  schemaPath = DEFAULT_SCHEMA_PATH,
  requireReportsDir = false,
} = {}) {
  const entries = loadAndValidateReports(reportsDir, {
    schemaPath,
    requireReportsDir,
  });
  const tableMarkdown = renderScoreboardTable(entries, dirname(readmePath));
  const currentReadme = readFileSync(readmePath, "utf8");
  const updatedReadme = updateReadmeWithTable(currentReadme, tableMarkdown);
  const changed = currentReadme !== updatedReadme;

  if (check) {
    if (changed) {
      throw new Error(
        `Scoreboard table in ${relative(REPO_ROOT, readmePath) || readmePath} is out of date. Run: node scripts/render-scoreboard.mjs`
      );
    }
    return {
      changed: false,
      reportCount: entries.length,
      tableMarkdown,
    };
  }

  if (changed) {
    writeFileSync(readmePath, updatedReadme, "utf8");
  }

  return {
    changed,
    reportCount: entries.length,
    tableMarkdown,
  };
}

function parseCliArgs(argv) {
  const opts = {
    check: false,
    help: false,
    reportsDir: DEFAULT_REPORTS_DIR,
    readmePath: DEFAULT_README_PATH,
    requireReportsDir: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check") {
      opts.check = true;
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--reports-dir") {
      const next = argv[++i];
      if (!next) throw new Error("--reports-dir requires a path argument");
      opts.reportsDir = resolve(process.cwd(), next);
      opts.requireReportsDir = true;
    } else if (arg === "--readme") {
      const next = argv[++i];
      if (!next) throw new Error("--readme requires a path argument");
      opts.readmePath = resolve(process.cwd(), next);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return opts;
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      "Usage: node scripts/render-scoreboard.mjs [--check] [--reports-dir <dir>] [--readme <file>]"
    );
    return;
  }

  const result = runRenderScoreboard(opts);
  if (opts.check) {
    console.log(
      `Scoreboard check PASSED (${result.reportCount} report(s) validated; README is up to date).`
    );
  } else if (result.changed) {
    console.log(
      `Updated scoreboard in ${relative(REPO_ROOT, opts.readmePath) || opts.readmePath} from ${result.reportCount} report(s).`
    );
  } else {
    console.log(
      `Scoreboard already up to date (${result.reportCount} report(s)).`
    );
  }
}

const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
