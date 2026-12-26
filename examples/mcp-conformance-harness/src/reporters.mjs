/**
 * Compliance report formatters for `examples/mcp-conformance-harness`:
 * - JSON (`formatJsonReport`)
 * - Markdown (`formatMarkdownReport`)
 * - Strictly XML-escaped JUnit XML (`formatJunitXmlReport`)
 *
 * All formatters perform deep secret redaction before rendering.
 * Zero third-party dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

import { BILINGUAL_DISCLAIMER, redactObjectDeep, redactSecrets } from "./security.mjs";

// XML 1.0 illegal control characters (anything below 0x20 except TAB 0x09, LF 0x0A, CR 0x0D; plus U+FFFE/U+FFFF)
const XML_ILLEGAL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

/**
 * Strictly escapes a string for safe inclusion in XML 1.0 attributes and element text nodes.
 * Strips XML 1.0 illegal control characters and escapes `&`, `<`, `>`, `"`, and `'`.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function escapeXml(value) {
  return String(value ?? "")
    .replace(XML_ILLEGAL_CHARS_RE, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Escapes characters that could break Markdown tables.
 *
 * @param {unknown} value
 * @returns {string}
 */
function escapeMdCell(value) {
  return String(value ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ")
    .trim();
}

/**
 * Formats the conformance report as deeply redacted, pretty-printed JSON.
 *
 * @param {object} report
 * @param {string[]} [extraSecrets]
 * @returns {string}
 */
export function formatJsonReport(report, extraSecrets = []) {
  const safeReport = redactObjectDeep(report, extraSecrets);
  return `${JSON.stringify(safeReport, null, 2)}\n`;
}

/**
 * Formats the conformance report as human-readable Markdown with bilingual disclaimers.
 *
 * @param {object} report
 * @param {string[]} [extraSecrets]
 * @returns {string}
 */
export function formatMarkdownReport(report, extraSecrets = []) {
  const safe = redactObjectDeep(report, extraSecrets);
  const summary = safe.summary ?? {};
  const verdictBadge = safe.passed ? "PASS" : "FAIL";
  const lines = [];

  lines.push(`# DOS Legal Core MCP 2025-03-26 Conformance Report — ${verdictBadge}`);
  lines.push("");
  lines.push(`- **Endpoint**: \`${safe.endpoint}\``);
  lines.push(`- **Mode**: \`${safe.mode}\` (\`${safe.transportMode ?? "auto"}\`)`);
  lines.push(`- **Protocol Version**: \`${safe.protocolVersion ?? "not negotiated"}\``);
  lines.push(`- **As-Of Date**: \`${safe.asOfDate}\``);
  lines.push(`- **Manifest Source**: \`${safe.manifestSource}\``);
  lines.push(
    `- **Summary**: ${summary.passed ?? 0} passed, ${summary.failed ?? 0} failed, ${summary.skipped ?? 0} skipped (total ${summary.total ?? 0}, ${summary.durationMs ?? 0} ms)`
  );
  if (safe.parity) {
    lines.push(
      `- **Tool Parity**: ${safe.parity.discoveredCount ?? 0}/${safe.parity.expectedCount ?? 25} tools (${safe.parity.freeCount ?? 0}/20 Free, ${safe.parity.paidCount ?? 0}/5 Paid)`
    );
  }
  lines.push("");
  lines.push("## Conformance Checks");
  lines.push("");
  lines.push("| Status | Category | Check ID | Duration (ms) | Message |");
  lines.push("| --- | --- | --- | ---: | --- |");

  for (const check of Array.isArray(safe.checks) ? safe.checks : []) {
    const icon =
      check.status === "pass" ? "PASS" : check.status === "skip" ? "SKIP" : "FAIL";
    lines.push(
      `| **${icon}** | \`${escapeMdCell(check.category)}\` | \`${escapeMdCell(check.id)}\` | ${Number(check.durationMs ?? 0)} | ${escapeMdCell(check.message)} |`
    );
  }

  const failures = (Array.isArray(safe.checks) ? safe.checks : []).filter(
    (c) => c.status === "fail"
  );
  if (failures.length > 0) {
    lines.push("");
    lines.push("## Failures");
    lines.push("");
    for (const fail of failures) {
      lines.push(`### \`${fail.id}\` — ${fail.name}`);
      lines.push("");
      lines.push(`- **Message**: ${fail.message}`);
      if (fail.details !== undefined) {
        lines.push("```json");
        lines.push(JSON.stringify(fail.details, null, 2));
        lines.push("```");
      }
      lines.push("");
    }
  }

  const disclaimerEn = safe.disclaimer?.en ?? BILINGUAL_DISCLAIMER.en;
  const disclaimerVi = safe.disclaimer?.vi ?? BILINGUAL_DISCLAIMER.vi;
  lines.push("");
  lines.push("## Disclaimer / Miễn trừ trách nhiệm");
  lines.push("");
  lines.push(`> **EN:** ${disclaimerEn}`);
  lines.push(">");
  lines.push(`> **VI:** ${disclaimerVi}`);
  lines.push("");

  return redactSecrets(lines.join("\n"), extraSecrets);
}

/**
 * Formats the conformance report as strictly XML-escaped JUnit XML suitable for CI/CD systems
 * (GitHub Actions, GitLab CI, Jenkins, CircleCI, Bitbucket Pipelines).
 *
 * @param {object} report
 * @param {string[]} [extraSecrets]
 * @returns {string}
 */
export function formatJunitXmlReport(report, extraSecrets = []) {
  const safe = redactObjectDeep(report, extraSecrets);
  const checks = Array.isArray(safe.checks) ? safe.checks : [];
  const total = checks.length;
  const failures = checks.filter((c) => c.status === "fail").length;
  const skipped = checks.filter((c) => c.status === "skip").length;
  const totalTimeSec = ((Number(safe.summary?.durationMs ?? 0)) / 1000).toFixed(3);
  const timestamp = safe.timestamp ?? new Date().toISOString();
  const suiteName = `dos-law-mcp-conformance (${safe.mode ?? "live"})`;

  const escapeRedacted = (val) => escapeXml(redactSecrets(val, extraSecrets));
  const lines = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push(
    `<testsuites name="${escapeRedacted("dos-law-mcp-conformance-harness")}" tests="${total}" failures="${failures}" errors="0" skipped="${skipped}" time="${escapeRedacted(totalTimeSec)}">`
  );
  lines.push(
    `  <testsuite name="${escapeRedacted(suiteName)}" tests="${total}" failures="${failures}" errors="0" skipped="${skipped}" time="${escapeRedacted(totalTimeSec)}" timestamp="${escapeRedacted(timestamp)}">`
  );
  lines.push("    <properties>");
  lines.push(
    `      <property name="endpoint" value="${escapeRedacted(safe.endpoint ?? "")}" />`
  );
  lines.push(
    `      <property name="protocol_version" value="${escapeRedacted(safe.protocolVersion ?? "not negotiated")}" />`
  );
  lines.push(
    `      <property name="as_of_date" value="${escapeRedacted(safe.asOfDate ?? "")}" />`
  );
  lines.push(
    `      <property name="manifest_source" value="${escapeRedacted(safe.manifestSource ?? "")}" />`
  );
  lines.push("    </properties>");

  for (const check of checks) {
    const classname = `dos.mcp.${check.category ?? "conformance"}`;
    const caseName = `${check.id}: ${check.name ?? check.id}`;
    const caseTime = ((Number(check.durationMs ?? 0)) / 1000).toFixed(3);

    if (check.status === "pass") {
      lines.push(
        `    <testcase classname="${escapeRedacted(classname)}" name="${escapeRedacted(caseName)}" time="${escapeRedacted(caseTime)}" />`
      );
    } else if (check.status === "skip") {
      lines.push(
        `    <testcase classname="${escapeRedacted(classname)}" name="${escapeRedacted(caseName)}" time="${escapeRedacted(caseTime)}">`
      );
      lines.push(`      <skipped message="${escapeRedacted(check.message ?? "Skipped")}" />`);
      lines.push("    </testcase>");
    } else {
      const detailText =
        check.details !== undefined
          ? `${check.message ?? "Conformance check failed"}\n${JSON.stringify(check.details, null, 2)}`
          : check.message ?? "Conformance check failed";
      lines.push(
        `    <testcase classname="${escapeRedacted(classname)}" name="${escapeRedacted(caseName)}" time="${escapeRedacted(caseTime)}">`
      );
      lines.push(
        `      <failure message="${escapeRedacted(check.message ?? "Conformance check failed")}" type="${escapeRedacted(`ConformanceFailure.${check.category ?? "general"}`)}">${escapeRedacted(detailText)}</failure>`
      );
      lines.push("    </testcase>");
    }
  }

  lines.push("  </testsuite>");
  lines.push("</testsuites>");
  lines.push("");

  return lines.join("\n");
}

/**
 * Formats the report in the requested output format (`json`, `markdown`, or `junit`).
 *
 * @param {object} report
 * @param {"json" | "markdown" | "junit"} format
 * @param {string[]} [extraSecrets]
 * @returns {string}
 */
export function formatReport(report, format = "markdown", extraSecrets = []) {
  switch (format) {
    case "json":
      return formatJsonReport(report, extraSecrets);
    case "junit":
      return formatJunitXmlReport(report, extraSecrets);
    case "markdown":
      return formatMarkdownReport(report, extraSecrets);
    default:
      throw new Error(`Unsupported report format "${format}" (expected json, markdown, or junit)`);
  }
}
