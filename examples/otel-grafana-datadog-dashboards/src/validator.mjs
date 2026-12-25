/**
 * Zero-dependency offline validator for the DOS Legal MCP Gateway Observability Pack
 * (`otel/otel-collector-config.yaml`, `grafana/dos-law-mcp-overview.dashboard.json`,
 * `grafana/prometheus-slo-alerts.yaml`, `datadog/dos-law-mcp-dashboard.json`,
 * `datadog/monitors.json`).
 *
 * Verifies:
 * 1. Structural JSON & YAML integrity (zero external YAML parser dependencies).
 * 2. Exact 22-tool parity (17 Free + 5 Paid) against `mcp/tools.json` with built-in
 *    canonical fallback for standalone use.
 * 3. OTel Collector redaction pipeline coverage (`memory_limiter` first,
 *    `attributes/dos_law_redact` + `transform/dos_law_redact` stripping `dos_sk_*`,
 *    `dos_ag_*`, `Authorization`, `X-Api-Key`, `signing_secret_once`, `whsec_*`, MST PII).
 * 4. Grafana, Prometheus SLO burn-rate alerts, and Datadog dashboard/monitor parity
 *    covering P50/P95/P99 latency, RPS & error rates, `ALLOW`/`WARN`/`HOLD` &
 *    `insufficient_evidence`, VBHN primary-source warnings, `#545` Decree
 *    `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` (`2025-07-01`) drift alerts, and
 *    zero-tolerance redaction failure guards.
 * 5. Closed-Core & secret-leak hygiene across every file in the pack directory.
 *
 * @license Apache-2.0
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  BILINGUAL_DISCLAIMER,
  CANONICAL_MCP_TOOLS,
  EXPECTED_MCP_TOOL_COUNT,
  FREE_MCP_TOOLS,
  MCP_PROTOCOL_VERSION,
  PACKAGE_VERSION,
  PAID_MCP_TOOLS,
} from "./security.mjs";

export const DEFAULT_PACK_DIR = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const DEFAULT_REPO_MCP_TOOLS_PATH = resolve(DEFAULT_PACK_DIR, "../../mcp/tools.json");

// Build hygiene detection regexes dynamically so this validator file itself never contains
// literal retired hostnames, server-bound field names, obsolete codes, or Closed-Core infra tokens.
const RETIRED_HOST_RE = new RegExp(`\\b${["law", "dos", "ai"].join("\\.")}\\b`, "i");
const TENANT_ORG_ID_RE = new RegExp(`\\b${["tenant", "org", "id"].join("_")}\\b`);
const REAL_SECRET_KEY_RE =
  /(?<![A-Za-z0-9])(?:dos_sk|dos_ag)_(?!\[REDACTED\]|replace_me\b|test_|mock_|loopback_|unconfigured_|example|placeholder|demo_)[A-Za-z0-9_./+=-]{12,}/i;
const OBSOLETE_TTHC_CODE_RE = new RegExp(
  [
    ["1", "007410"].join("\\."),
    ["1", "004567"].join("\\."),
    ["1", "004912"].join("\\."),
  ]
    .map((c) => `\\b${c}\\b`)
    .join("|")
);
const CLOSED_CORE_INFRA_RE = new RegExp(
  `\\b(?:${[
    ["supa", "base"].join(""),
    ["cloud", "run"].join("\\s*"),
    ["drizzle", "orm"].join("-"),
    ["CREATE", "TABLE"].join("\\s+"),
    ["gcloud", "run"].join("\\s+"),
    `${["postgre", "sql"].join("")}://`,
    ["PG", "PASSWORD"].join(""),
  ].join("|")})\\b`,
  "i"
);

function walkFiles(dir) {
  const results = [];
  if (!existsSync(dir)) return results;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

/**
 * Loads the canonical 22 MCP tool manifest from `mcp/tools.json` when available,
 * falling back to the bundled canonical 22-tool list for standalone environments.
 *
 * @param {string=} mcpToolsPath
 * @return {{
 *   source: "mcp/tools.json" | "built-in-fallback",
 *   protocolVersion: string,
 *   tools: string[],
 *   freeTools: string[],
 *   paidTools: string[],
 * }}
 */
export function loadCanonicalToolCatalog(mcpToolsPath = DEFAULT_REPO_MCP_TOOLS_PATH) {
  if (mcpToolsPath && existsSync(mcpToolsPath)) {
    const raw = readFileSync(mcpToolsPath, "utf8");
    const manifest = JSON.parse(raw);
    const tools = Array.isArray(manifest?.tools)
      ? manifest.tools.map((t) => String(t?.name ?? "")).filter(Boolean)
      : [];
    return {
      source: "mcp/tools.json",
      protocolVersion: String(manifest?.protocolVersion ?? ""),
      tools,
      freeTools: [...FREE_MCP_TOOLS],
      paidTools: [...PAID_MCP_TOOLS],
    };
  }

  return {
    source: "built-in-fallback",
    protocolVersion: MCP_PROTOCOL_VERSION,
    tools: [...CANONICAL_MCP_TOOLS],
    freeTools: [...FREE_MCP_TOOLS],
    paidTools: [...PAID_MCP_TOOLS],
  };
}

/**
 * Lightweight, zero-dependency YAML structural linter verifying:
 * - No raw tab indentation
 * - Valid top-level mapping keys
 * - Valid indentation progression (no malformed unclosed quotes on single-line scalars)
 * - Extracts top-level keys and simple key/list structure for validation checks.
 *
 * @param {string} yamlText
 * @param {string} label
 * @return {{ valid: boolean, topLevelKeys: string[], errors: string[] }}
 */
export function lintYamlStructure(yamlText, label = "yaml") {
  const errs = [];
  const topLevelKeys = [];
  if (typeof yamlText !== "string" || !yamlText.trim()) {
    return { valid: false, topLevelKeys, errors: [`${label}: YAML content is empty.`] };
  }

  const lines = yamlText.split(/\r?\n/);
  let inBlockScalarIndent = null;

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const rawLine = lines[i];

    if (/^\t/.test(rawLine) || /^ +\t/.test(rawLine)) {
      errs.push(`${label}:${lineNo}: tab characters are forbidden in YAML indentation.`);
      continue;
    }

    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed === "---" || trimmed === "...") {
      continue;
    }

    const indent = rawLine.length - rawLine.trimStart().length;

    if (inBlockScalarIndent !== null) {
      if (indent > inBlockScalarIndent) {
        continue;
      }
      inBlockScalarIndent = null;
    }

    if (indent === 0) {
      const topMatch = /^([A-Za-z0-9_.-]+)\s*:/.exec(rawLine);
      if (!topMatch) {
        errs.push(`${label}:${lineNo}: invalid top-level YAML key syntax.`);
        continue;
      }
      topLevelKeys.push(topMatch[1]);
    } else if (indent % 2 !== 0) {
      errs.push(`${label}:${lineNo}: expected even (2-space) YAML indentation, got ${indent}.`);
    }

    if (/:\s*[|>][+-]?\s*(?:#.*)?$/.test(trimmed)) {
      inBlockScalarIndent = indent;
    }
  }

  if (topLevelKeys.length === 0) {
    errs.push(`${label}: no top-level YAML sections found.`);
  }

  return { valid: errs.length === 0, topLevelKeys, errors: errs };
}

function stripYamlComments(yamlText) {
  return String(yamlText ?? "")
    .split(/\r?\n/)
    .map((line) => {
      let inSingle = false;
      let inDouble = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (ch === "'" && !inDouble) {
          inSingle = !inSingle;
        } else if (ch === '"' && !inSingle && line[i - 1] !== "\\") {
          inDouble = !inDouble;
        } else if (ch === "#" && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]))) {
          return line.slice(0, i);
        }
      }
      return line;
    })
    .join("\n");
}

/**
 * Validates `otel/otel-collector-config.yaml` structure, loopback receiver defaults,
 * `memory_limiter` ordering, redaction processors (`attributes/dos_law_redact`,
 * `transform/dos_law_redact`), Go RE2 compatibility, confmap `$$` escaping,
 * secret coverage, W3C `traceparent`, and exporters.
 *
 * @param {string} yamlText
 * @return {{ ok: boolean, errors: string[], checks: Record<string, boolean> }}
 */
export function validateOtelCollectorConfig(yamlText) {
  const errors = [];
  const lint = lintYamlStructure(yamlText, "otel/otel-collector-config.yaml");
  errors.push(...lint.errors);

  const requiredTop = ["receivers", "processors", "exporters", "service"];
  for (const key of requiredTop) {
    if (!lint.topLevelKeys.includes(key)) {
      errors.push(`otel/otel-collector-config.yaml missing top-level section "${key}".`);
    }
  }

  // Strip YAML comments so deleted active config cannot be masked by header comments
  const activeYaml = stripYamlComments(yamlText);

  const hasHttpReceiver = /http:\s*\r?\n[\s\S]*?endpoint:\s*127\.0\.0\.1:4318/.test(activeYaml);
  const hasGrpcReceiver = /grpc:\s*\r?\n[\s\S]*?endpoint:\s*127\.0\.0\.1:4317/.test(activeYaml);
  const hasBodySizeCap = /max_request_body_size:\s*\d+/.test(activeYaml);
  const hasMemoryLimiter = /\bmemory_limiter:/.test(activeYaml);
  const hasAttributesRedact = /\battributes\/dos_law_redact:/.test(activeYaml);
  const hasTransformRedact = /\btransform\/dos_law_redact:/.test(activeYaml);
  const hasPrometheusExporter = /\bprometheus:\s*\r?\n[\s\S]*?endpoint:\s*127\.0\.0\.1:8889/.test(
    activeYaml
  );
  const hasOtlpHttpExporter = /\botlphttp:/.test(activeYaml);
  const hasTraceparentNote = /\btraceparent\b/.test(yamlText);
  const hasDangerousDebug = /debug:\s*\r?\n\s*verbosity:\s*detailed/i.test(activeYaml);

  // Guard against Go RE2-incompatible PCRE lookarounds & unescaped confmap `$1` in OTTL statements
  const ottlLines = activeYaml
    .split(/\r?\n/)
    .filter((l) => /replace_(?:all_)?patterns?|delete_matching_keys/.test(l));
  const hasPcreLookaround = ottlLines.some((l) => /\(\?[<!=]/.test(l));
  const hasUnescapedConfmapBackref = ottlLines.some((l) => /(?<!\$)\$\{?[1-9]\}?/.test(l));

  const tracesPipelineMatch =
    /traces:\s*\r?\n\s*receivers:\s*\[([^\]]+)\]\s*\r?\n\s*processors:\s*\[([^\]]+)\]\s*\r?\n\s*exporters:\s*\[([^\]]+)\]/.exec(
      activeYaml
    );
  const metricsPipelineMatch =
    /metrics:\s*\r?\n\s*receivers:\s*\[([^\]]+)\]\s*\r?\n\s*processors:\s*\[([^\]]+)\]\s*\r?\n\s*exporters:\s*\[([^\]]+)\]/.exec(
      activeYaml
    );

  const tracesProcessors = tracesPipelineMatch
    ? tracesPipelineMatch[2].split(",").map((s) => s.trim())
    : [];
  const metricsProcessors = metricsPipelineMatch
    ? metricsPipelineMatch[2].split(",").map((s) => s.trim())
    : [];
  const metricsExporters = metricsPipelineMatch
    ? metricsPipelineMatch[3].split(",").map((s) => s.trim())
    : [];

  const tracesMemoryLimiterFirst = tracesProcessors[0] === "memory_limiter";
  const metricsMemoryLimiterFirst = metricsProcessors[0] === "memory_limiter";
  const tracesWiredRedaction =
    tracesProcessors.includes("attributes/dos_law_redact") &&
    tracesProcessors.includes("transform/dos_law_redact");
  const metricsWiredRedaction = metricsProcessors.includes("transform/dos_law_redact");
  const metricsWiredPrometheus = metricsExporters.includes("prometheus");

  const requiredRedactionTokens = [
    "dos_sk_",
    "dos_ag_",
    "http.request.header.authorization",
    "http.request.header.x-api-key",
    "signing_secret_once",
    "whsec_",
    "dos.law.tax_code",
  ];
  const missingRedactionTokens = requiredRedactionTokens.filter(
    (tok) => !activeYaml.toLowerCase().includes(tok.toLowerCase())
  );

  if (!hasHttpReceiver) {
    errors.push("OTel Collector must configure OTLP HTTP receiver on loopback 127.0.0.1:4318.");
  }
  if (!hasGrpcReceiver) {
    errors.push("OTel Collector must configure OTLP gRPC receiver on loopback 127.0.0.1:4317.");
  }
  if (!hasBodySizeCap) {
    errors.push("OTel Collector OTLP HTTP receiver must set max_request_body_size.");
  }
  if (!hasMemoryLimiter || !tracesMemoryLimiterFirst || !metricsMemoryLimiterFirst) {
    errors.push("OTel Collector must place memory_limiter FIRST in both traces and metrics pipelines.");
  }
  if (!hasAttributesRedact || !hasTransformRedact || !tracesWiredRedaction || !metricsWiredRedaction) {
    errors.push(
      "OTel Collector must configure and wire attributes/dos_law_redact and transform/dos_law_redact processors."
    );
  }
  if (hasPcreLookaround) {
    errors.push(
      "OTel Collector OTTL statements must be Go RE2-compatible (PCRE lookarounds like (?<! or (?! crash Collector startup)."
    );
  }
  if (hasUnescapedConfmapBackref) {
    errors.push(
      "OTel Collector OTTL replacement backreferences must escape '$' as '$$' for confmap (e.g. '$$1' or '$${1}')."
    );
  }
  if (missingRedactionTokens.length > 0) {
    errors.push(
      `OTel Collector redaction processors missing coverage for: ${missingRedactionTokens.join(", ")}.`
    );
  }
  if (!hasPrometheusExporter || !metricsWiredPrometheus) {
    errors.push("OTel Collector must export metrics to Prometheus (127.0.0.1:8889).");
  }
  if (!hasOtlpHttpExporter) {
    errors.push("OTel Collector must configure an otlphttp exporter.");
  }
  if (!hasTraceparentNote) {
    errors.push("OTel Collector config must preserve/document W3C traceparent propagation.");
  }
  if (hasDangerousDebug) {
    errors.push("OTel Collector must never enable debug exporter with verbosity: detailed.");
  }

  return {
    ok: errors.length === 0,
    errors,
    checks: {
      hasHttpReceiver,
      hasGrpcReceiver,
      hasBodySizeCap,
      tracesMemoryLimiterFirst,
      metricsMemoryLimiterFirst,
      tracesWiredRedaction,
      metricsWiredRedaction,
      re2Compatible: !hasPcreLookaround,
      confmapEscaped: !hasUnescapedConfmapBackref,
      redactionCoverageComplete: missingRedactionTokens.length === 0,
      hasPrometheusExporter,
      hasOtlpHttpExporter,
      hasTraceparentNote,
      noDetailedDebugExporter: !hasDangerousDebug,
    },
  };
}

/**
 * Validates `grafana/dos-law-mcp-overview.dashboard.json` for Grafana importability,
 * P50/P95/P99 latency, RPS & errors, 22-tool (17 Free vs 5 Paid) parity,
 * `ALLOW`/`WARN`/`HOLD` & `insufficient_evidence`, VBHN, `#545` drift, and disclaimers.
 *
 * @param {string} jsonText
 * @param {{ tools: string[], freeTools: string[], paidTools: string[] }} catalog
 */
export function validateGrafanaDashboard(jsonText, catalog) {
  const errors = [];
  let dash;
  try {
    dash = JSON.parse(jsonText);
  } catch (err) {
    return {
      ok: false,
      errors: [`grafana/dos-law-mcp-overview.dashboard.json invalid JSON: ${err.message}`],
      checks: {},
    };
  }

  if (!dash || typeof dash !== "object" || Array.isArray(dash)) {
    errors.push("Grafana dashboard root must be a JSON object.");
  }
  if (typeof dash.uid !== "string" || !dash.uid.trim()) {
    errors.push("Grafana dashboard missing non-empty uid.");
  }
  if (typeof dash.title !== "string" || !dash.title.trim()) {
    errors.push("Grafana dashboard missing non-empty title.");
  }
  if (typeof dash.schemaVersion !== "number" || dash.schemaVersion < 36) {
    errors.push("Grafana dashboard schemaVersion must be >= 36.");
  }
  if (!Array.isArray(dash.panels) || dash.panels.length < 10) {
    errors.push("Grafana dashboard must define at least 10 observability panels.");
  }

  const panelIds = new Set();
  const allExprs = [];
  for (const p of dash.panels ?? []) {
    if (typeof p.id !== "number" || panelIds.has(p.id)) {
      errors.push(`Grafana panel has missing or duplicate numeric id: ${JSON.stringify(p.id)}.`);
    } else {
      panelIds.add(p.id);
    }
    if (!p.gridPos || typeof p.gridPos.w !== "number" || typeof p.gridPos.h !== "number") {
      errors.push(`Grafana panel ${p.id} missing valid gridPos.`);
    }
    for (const target of p.targets ?? []) {
      if (typeof target.expr === "string") {
        allExprs.push(target.expr);
      }
    }
  }
  const combinedExprs = allExprs.join("\n");

  const hasP50 = /histogram_quantile\(\s*0\.50?\b/.test(combinedExprs);
  const hasP95 = /histogram_quantile\(\s*0\.95\b/.test(combinedExprs);
  const hasP99 = /histogram_quantile\(\s*0\.99\b/.test(combinedExprs);
  const hasRpsAndErrors =
    combinedExprs.includes("dos_law_mcp_requests_total") &&
    combinedExprs.includes("http_response_status_code");
  const hasGateDecisions =
    combinedExprs.includes('dos_law_decision="ALLOW"') &&
    combinedExprs.includes('dos_law_decision="WARN"') &&
    combinedExprs.includes('dos_law_decision="HOLD"') &&
    combinedExprs.includes('dos_law_confidence="insufficient_evidence"');
  const hasVbhnPanel = combinedExprs.includes("dos_law_mcp_vbhn_warnings_total");
  const hasDecree545Drift =
    combinedExprs.includes("dos_law_mcp_decree_drift_alerts_total") &&
    jsonText.includes("01/2021/NĐ-CP") &&
    jsonText.includes("168/2025/NĐ-CP") &&
    jsonText.includes("2025-07-01");
  const hasRedactionFailurePanel = combinedExprs.includes("dos_law_mcp_redaction_failures_total");
  const hasDisclaimers =
    jsonText.includes(BILINGUAL_DISCLAIMER.en) && jsonText.includes(BILINGUAL_DISCLAIMER.vi);

  const missingTools = catalog.tools.filter((tool) => !jsonText.includes(tool));
  const missingFreeInExpr = catalog.freeTools.filter((tool) => !combinedExprs.includes(tool));
  const missingPaidInExpr = catalog.paidTools.filter((tool) => !combinedExprs.includes(tool));

  if (!hasP50 || !hasP95 || !hasP99) {
    errors.push("Grafana dashboard must include P50, P95, and P99 latency histogram_quantile queries.");
  }
  if (!hasRpsAndErrors) {
    errors.push("Grafana dashboard must include RPS and HTTP status error-rate queries.");
  }
  if (!hasGateDecisions) {
    errors.push("Grafana dashboard must track ALLOW, WARN, HOLD, and insufficient_evidence.");
  }
  if (!hasVbhnPanel) {
    errors.push("Grafana dashboard must track VBHN primary-source warnings.");
  }
  if (!hasDecree545Drift) {
    errors.push(
      "Grafana dashboard must track #545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP (2025-07-01) drift alerts."
    );
  }
  if (!hasRedactionFailurePanel) {
    errors.push("Grafana dashboard must include a secret redaction failure stat panel.");
  }
  if (!hasDisclaimers) {
    errors.push("Grafana dashboard must embed canonical EN & VI non-legal/non-tax disclaimers.");
  }
  if (missingTools.length > 0 || missingFreeInExpr.length > 0 || missingPaidInExpr.length > 0) {
    errors.push(
      `Grafana dashboard 22-tool parity failed (missing: ${Array.from(
        new Set([...missingTools, ...missingFreeInExpr, ...missingPaidInExpr])
      ).join(", ")}).`
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    checks: {
      panelCount: dash.panels?.length ?? 0,
      hasP50,
      hasP95,
      hasP99,
      hasRpsAndErrors,
      hasGateDecisions,
      hasVbhnPanel,
      hasDecree545Drift,
      hasRedactionFailurePanel,
      hasDisclaimers,
      toolParity22:
        missingTools.length === 0 &&
        missingFreeInExpr.length === 0 &&
        missingPaidInExpr.length === 0,
    },
  };
}

/**
 * Validates `grafana/prometheus-slo-alerts.yaml` recording rules and SLO burn-rate alerts.
 *
 * @param {string} yamlText
 * @param {{ tools: string[], freeTools: string[], paidTools: string[] }} catalog
 */
export function validatePrometheusSloAlerts(yamlText, catalog) {
  const errors = [];
  const lint = lintYamlStructure(yamlText, "grafana/prometheus-slo-alerts.yaml");
  errors.push(...lint.errors);

  if (!lint.topLevelKeys.includes("groups")) {
    errors.push("grafana/prometheus-slo-alerts.yaml missing top-level \"groups\" section.");
  }

  const recordNames = Array.from(yamlText.matchAll(/^\s*-\s*record:\s*(\S+)/gm)).map((m) => m[1]);
  const alertBlocks = yamlText.split(/^\s*-\s*alert:\s*/m).slice(1);
  const alertNames = [];

  for (const block of alertBlocks) {
    const nameMatch = /^([A-Za-z0-9_]+)/.exec(block);
    const alertName = nameMatch ? nameMatch[1] : "(unnamed)";
    alertNames.push(alertName);
    if (!/\bexpr:\s*/.test(block)) {
      errors.push(`Prometheus alert ${alertName} missing expr.`);
    }
    if (!/\bfor:\s*\S+/.test(block)) {
      errors.push(`Prometheus alert ${alertName} missing for duration.`);
    }
    if (!/\bseverity:\s*(?:critical|warning|info)\b/.test(block)) {
      errors.push(`Prometheus alert ${alertName} missing labels.severity.`);
    }
    if (!/\bsummary:\s*/.test(block) || !/\bdescription:\s*/.test(block)) {
      errors.push(`Prometheus alert ${alertName} missing annotations.summary/description.`);
    }
  }

  const requiredAlerts = [
    "DosLawMcpAvailabilityFastBurn",
    "DosLawMcpAvailabilitySlowBurn",
    "DosLawMcpP95LatencyFreeToolsBreach",
    "DosLawMcpP95LatencyPaidToolsBreach",
    "DosLawMcpHoldDecisionSpike",
    "DosLawMcpUpstream5xxOrQuotaSpike",
    "DosLawMcpInsufficientEvidenceSpike",
    "DosLawMcpVbhnPrimarySourceWarningSpike",
    "DosLawMcpDecree012021DriftAlert",
    "DosLawMcpRedactionFailureCritical",
  ];
  const missingAlerts = requiredAlerts.filter((a) => !alertNames.includes(a));
  if (missingAlerts.length > 0) {
    errors.push(
      `grafana/prometheus-slo-alerts.yaml missing required SLO alerts: ${missingAlerts.join(", ")}.`
    );
  }
  if (recordNames.length < 8) {
    errors.push(
      `grafana/prometheus-slo-alerts.yaml must define at least 8 recording rules, found ${recordNames.length}.`
    );
  }

  const missingTools = catalog.tools.filter((t) => !yamlText.includes(t));
  if (missingTools.length > 0) {
    errors.push(
      `grafana/prometheus-slo-alerts.yaml missing MCP tools in P95 latency alert filters: ${missingTools.join(", ")}.`
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    checks: {
      recordingRuleCount: recordNames.length,
      alertRuleCount: alertNames.length,
      requiredAlertsPresent: missingAlerts.length === 0,
      toolParity22: missingTools.length === 0,
    },
  };
}

/**
 * Validates `datadog/dos-law-mcp-dashboard.json` structure and coverage parity.
 *
 * @param {string} jsonText
 * @param {{ tools: string[], freeTools: string[], paidTools: string[] }} catalog
 */
export function validateDatadogDashboard(jsonText, catalog) {
  const errors = [];
  let dash;
  try {
    dash = JSON.parse(jsonText);
  } catch (err) {
    return {
      ok: false,
      errors: [`datadog/dos-law-mcp-dashboard.json invalid JSON: ${err.message}`],
      checks: {},
    };
  }

  if (typeof dash?.title !== "string" || !dash.title.trim()) {
    errors.push("Datadog dashboard missing title.");
  }
  if (dash?.layout_type !== "ordered" && dash?.layout_type !== "free") {
    errors.push("Datadog dashboard layout_type must be \"ordered\" or \"free\".");
  }
  if (!Array.isArray(dash?.widgets) || dash.widgets.length < 8) {
    errors.push("Datadog dashboard must define at least 8 widgets.");
  }
  if (!Array.isArray(dash?.template_variables) || dash.template_variables.length < 3) {
    errors.push("Datadog dashboard must define template_variables.");
  }

  const widgetQueries = [];
  const noteContents = [];
  for (const w of dash?.widgets ?? []) {
    const def = w?.definition;
    if (def?.type === "note" && typeof def.content === "string") {
      noteContents.push(def.content);
    }
    for (const req of def?.requests ?? []) {
      for (const q of req?.queries ?? []) {
        if (typeof q?.query === "string") {
          widgetQueries.push(q.query);
        }
      }
      if (typeof req?.q === "string") {
        widgetQueries.push(req.q);
      }
    }
  }
  const combinedQueries = widgetQueries.join("\n");
  const combinedNotes = noteContents.join("\n");
  const mcpToolVar = (dash?.template_variables ?? []).find((v) => v?.name === "mcp_tool");
  const varTools = new Set(Array.isArray(mcpToolVar?.available_values) ? mcpToolVar.available_values : []);

  const hasP50 = combinedQueries.includes("p50:dos.law.mcp.duration.milliseconds");
  const hasP95 = combinedQueries.includes("p95:dos.law.mcp.duration.milliseconds");
  const hasP99 = combinedQueries.includes("p99:dos.law.mcp.duration.milliseconds");
  const hasGateDecisions =
    combinedQueries.includes("dos.law.decision:ALLOW") &&
    combinedQueries.includes("dos.law.decision:WARN") &&
    combinedQueries.includes("dos.law.decision:HOLD") &&
    combinedQueries.includes("dos.law.confidence:insufficient_evidence");
  const hasVbhn = combinedQueries.includes("dos.law.mcp.vbhn.warnings");
  const hasDrift545 =
    combinedQueries.includes("dos.law.mcp.decree.drift.alerts") &&
    combinedQueries.includes("01/2021/NĐ-CP") &&
    combinedQueries.includes("168/2025/NĐ-CP");
  const hasRedaction = combinedQueries.includes("dos.law.mcp.redaction.failures");
  const hasDisclaimers =
    combinedNotes.includes(BILINGUAL_DISCLAIMER.en) &&
    combinedNotes.includes(BILINGUAL_DISCLAIMER.vi);
  const missingTools = catalog.tools.filter(
    (t) => !combinedQueries.includes(t) || !varTools.has(t)
  );

  if (!hasP50 || !hasP95 || !hasP99) {
    errors.push("Datadog dashboard must include p50, p95, and p99 latency queries.");
  }
  if (!hasGateDecisions) {
    errors.push("Datadog dashboard must cover ALLOW, WARN, HOLD, and insufficient_evidence.");
  }
  if (!hasVbhn || !hasDrift545) {
    errors.push("Datadog dashboard must cover VBHN warnings and #545 Decree 01/2021 -> 168/2025 drift.");
  }
  if (!hasRedaction) {
    errors.push("Datadog dashboard must include secret redaction failure monitoring.");
  }
  if (!hasDisclaimers) {
    errors.push("Datadog dashboard must include canonical EN & VI disclaimers.");
  }
  if (missingTools.length > 0) {
    errors.push(`Datadog dashboard missing MCP tools: ${missingTools.join(", ")}.`);
  }

  return {
    ok: errors.length === 0,
    errors,
    checks: {
      widgetCount: dash?.widgets?.length ?? 0,
      hasP50,
      hasP95,
      hasP99,
      hasGateDecisions,
      hasVbhn,
      hasDrift545,
      hasRedaction,
      hasDisclaimers,
      toolParity22: missingTools.length === 0,
    },
  };
}

/**
 * Validates `datadog/monitors.json` structure and required SLO/security/faithfulness monitors.
 *
 * @param {string} jsonText
 */
export function validateDatadogMonitors(jsonText) {
  const errors = [];
  let doc;
  try {
    doc = JSON.parse(jsonText);
  } catch (err) {
    return {
      ok: false,
      errors: [`datadog/monitors.json invalid JSON: ${err.message}`],
      checks: {},
    };
  }

  const monitors = Array.isArray(doc) ? doc : doc?.monitors;
  if (!Array.isArray(monitors) || monitors.length < 8) {
    errors.push("datadog/monitors.json must define at least 8 monitors.");
  }

  for (let i = 0; i < (monitors ?? []).length; i += 1) {
    const m = monitors[i];
    if (typeof m?.name !== "string" || !m.name.trim()) {
      errors.push(`Datadog monitor[${i}] missing name.`);
    }
    if (typeof m?.type !== "string" || !m.type.trim()) {
      errors.push(`Datadog monitor[${i}] missing type.`);
    }
    if (typeof m?.query !== "string" || !m.query.trim()) {
      errors.push(`Datadog monitor[${i}] missing query.`);
    }
    if (typeof m?.message !== "string" || !m.message.trim()) {
      errors.push(`Datadog monitor[${i}] missing message.`);
    }
    if (!Array.isArray(m?.tags) || m.tags.length === 0) {
      errors.push(`Datadog monitor[${i}] missing tags.`);
    }
    if (!m?.options?.thresholds || typeof m.options.thresholds.critical !== "number") {
      errors.push(`Datadog monitor[${i}] missing options.thresholds.critical.`);
    } else if (typeof m?.query === "string") {
      const threshMatch = /(?:>=|<=|>|<|==)\s*(-?\d+(?:\.\d+)?)\s*$/.exec(m.query.trim());
      if (!threshMatch || Number(threshMatch[1]) !== m.options.thresholds.critical) {
        errors.push(
          `Datadog monitor[${i}] (${m.name}) query threshold (${threshMatch ? threshMatch[1] : "missing"}) must strictly match options.thresholds.critical (${m.options.thresholds.critical}).`
        );
      }
    }
  }

  const combined = JSON.stringify(monitors ?? []);
  const hasAvailabilityBurn = /availability/i.test(combined) && /0\.0144/.test(combined);
  const hasP95FreeAndPaid =
    combined.includes("dos.law.tier:free") && combined.includes("dos.law.tier:paid");
  const hasHoldMonitor = combined.includes("dos.law.decision:HOLD");
  const hasInsufficientEvidence = combined.includes("dos.law.confidence:insufficient_evidence");
  const hasVbhn = combined.includes("dos.law.mcp.vbhn.warnings");
  const hasDrift545 =
    combined.includes("01/2021/NĐ-CP") &&
    combined.includes("168/2025/NĐ-CP") &&
    combined.includes("2025-07-01");
  const hasRedactionFailure = combined.includes("dos.law.mcp.redaction.failures");

  if (!hasAvailabilityBurn) errors.push("Datadog monitors missing availability SLO burn-rate monitor.");
  if (!hasP95FreeAndPaid) errors.push("Datadog monitors missing Free & Paid P95 latency monitors.");
  if (!hasHoldMonitor) errors.push("Datadog monitors missing HOLD gate spike monitor.");
  if (!hasInsufficientEvidence) errors.push("Datadog monitors missing insufficient_evidence monitor.");
  if (!hasVbhn) errors.push("Datadog monitors missing VBHN primary-source warning monitor.");
  if (!hasDrift545) errors.push("Datadog monitors missing #545 Decree 01/2021 -> 168/2025 drift monitor.");
  if (!hasRedactionFailure) errors.push("Datadog monitors missing secret redaction failure monitor.");

  return {
    ok: errors.length === 0,
    errors,
    checks: {
      monitorCount: monitors?.length ?? 0,
      hasAvailabilityBurn,
      hasP95FreeAndPaid,
      hasHoldMonitor,
      hasInsufficientEvidence,
      hasVbhn,
      hasDrift545,
      hasRedactionFailure,
    },
  };
}

/**
 * Runs complete offline validation across all observability pack assets, 22-tool parity,
 * and Closed-Core / zero-secret hygiene.
 *
 * @param {{ packDir?: string, mcpToolsPath?: string }=} options
 */
export function validateObservabilityPack(options = {}) {
  const packDir = resolve(options.packDir || DEFAULT_PACK_DIR);
  const catalog = loadCanonicalToolCatalog(options.mcpToolsPath);
  const errors = [];
  const warnings = [];

  if (catalog.tools.length !== EXPECTED_MCP_TOOL_COUNT) {
    errors.push(
      `Expected exactly ${EXPECTED_MCP_TOOL_COUNT} MCP tools in ${catalog.source}, found ${catalog.tools.length}.`
    );
  }
  if (catalog.protocolVersion !== MCP_PROTOCOL_VERSION) {
    errors.push(
      `Expected MCP protocolVersion "${MCP_PROTOCOL_VERSION}", found "${catalog.protocolVersion}".`
    );
  }

  const catalogSet = new Set(catalog.tools);
  const tierUnion = [...catalog.freeTools, ...catalog.paidTools];
  if (
    catalog.freeTools.length !== 17 ||
    catalog.paidTools.length !== 5 ||
    new Set(tierUnion).size !== 22 ||
    tierUnion.some((t) => !catalogSet.has(t))
  ) {
    errors.push("17 Free + 5 Paid tool partition does not match canonical 22-tool manifest.");
  }

  const assetPaths = {
    otelCollector: join(packDir, "otel/otel-collector-config.yaml"),
    grafanaDashboard: join(packDir, "grafana/dos-law-mcp-overview.dashboard.json"),
    prometheusAlerts: join(packDir, "grafana/prometheus-slo-alerts.yaml"),
    datadogDashboard: join(packDir, "datadog/dos-law-mcp-dashboard.json"),
    datadogMonitors: join(packDir, "datadog/monitors.json"),
  };

  const assets = {};

  for (const [key, fullPath] of Object.entries(assetPaths)) {
    if (!existsSync(fullPath)) {
      const msg = `Missing required observability asset: ${relative(packDir, fullPath)}`;
      errors.push(msg);
      assets[key] = { ok: false, errors: [msg], checks: {} };
    }
  }

  if (existsSync(assetPaths.otelCollector)) {
    assets.otelCollector = validateOtelCollectorConfig(
      readFileSync(assetPaths.otelCollector, "utf8")
    );
    errors.push(...assets.otelCollector.errors);
  }
  if (existsSync(assetPaths.grafanaDashboard)) {
    assets.grafanaDashboard = validateGrafanaDashboard(
      readFileSync(assetPaths.grafanaDashboard, "utf8"),
      catalog
    );
    errors.push(...assets.grafanaDashboard.errors);
  }
  if (existsSync(assetPaths.prometheusAlerts)) {
    assets.prometheusAlerts = validatePrometheusSloAlerts(
      readFileSync(assetPaths.prometheusAlerts, "utf8"),
      catalog
    );
    errors.push(...assets.prometheusAlerts.errors);
  }
  if (existsSync(assetPaths.datadogDashboard)) {
    assets.datadogDashboard = validateDatadogDashboard(
      readFileSync(assetPaths.datadogDashboard, "utf8"),
      catalog
    );
    errors.push(...assets.datadogDashboard.errors);
  }
  if (existsSync(assetPaths.datadogMonitors)) {
    assets.datadogMonitors = validateDatadogMonitors(
      readFileSync(assetPaths.datadogMonitors, "utf8")
    );
    errors.push(...assets.datadogMonitors.errors);
  }

  // Hygiene & Closed-Core scan across every file in the pack directory
  const hygieneFiles = walkFiles(packDir);
  const hygieneErrors = [];
  for (const fullPath of hygieneFiles) {
    const rel = relative(packDir, fullPath).replace(/\\/g, "/");
    const text = readFileSync(fullPath, "utf8");
    if (RETIRED_HOST_RE.test(text)) {
      hygieneErrors.push(`Retired host found in ${rel}.`);
    }
    if (TENANT_ORG_ID_RE.test(text)) {
      hygieneErrors.push(`Forbidden server-bound tenant field found in ${rel}.`);
    }
    if (REAL_SECRET_KEY_RE.test(text)) {
      hygieneErrors.push(`Possible leaked real dos_sk_/dos_ag_ key found in ${rel}.`);
    }
    if (OBSOLETE_TTHC_CODE_RE.test(text)) {
      hygieneErrors.push(`Obsolete TTHC code found in ${rel}.`);
    }
    if (CLOSED_CORE_INFRA_RE.test(text)) {
      hygieneErrors.push(`Closed-Core backend infrastructure reference found in ${rel}.`);
    }
  }
  errors.push(...hygieneErrors);

  if (catalog.source === "built-in-fallback") {
    warnings.push("mcp/tools.json not found; validated against built-in canonical 22-tool fallback.");
  }

  return {
    ok: errors.length === 0,
    version: PACKAGE_VERSION,
    pack_dir: packDir,
    tool_parity: {
      source: catalog.source,
      protocol_version: catalog.protocolVersion,
      total_tools: catalog.tools.length,
      free_tools: catalog.freeTools.length,
      paid_tools: catalog.paidTools.length,
    },
    assets,
    hygiene: {
      files_scanned: hygieneFiles.length,
      ok: hygieneErrors.length === 0,
      errors: hygieneErrors,
    },
    summary: {
      assets_checked: Object.keys(assetPaths).length,
      assets_passed: Object.values(assets).filter((a) => a.ok).length,
      error_count: errors.length,
      warning_count: warnings.length,
    },
    errors,
    warnings,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}
