/**
 * Report formatters for `examples/vn-customs-logistics-co-checker`:
 * - JSON report (pretty-printed with deep secret redaction)
 * - GitHub-Flavored Markdown report (bilingual summary, duty/savings table & disclaimers)
 * - Formula-injection-safe RFC 4180 CSV export (`neutralizeCsvFormula`)
 *
 * @license Apache-2.0
 */

import { serializeCsv } from "./parser.mjs";
import { BILINGUAL_DISCLAIMER, redactSecrets } from "./security.mjs";

function escapeMarkdownCell(value) {
  return String(value ?? "")
    .replace(/\r?\n/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/([|`[\]!<>])/g, "\\$1")
    .trim();
}

function formatVnd(amount) {
  if (typeof amount !== "number" || !Number.isFinite(amount)) {
    return "N/A";
  }
  return amount.toLocaleString("en-US");
}

/**
 * Render a batch compliance report as redacted pretty JSON.
 */
export function formatJsonReport(report, extraSecrets = []) {
  const safe = redactSecrets(report, extraSecrets);
  return JSON.stringify(safe, null, 2);
}

/**
 * Render a batch compliance report as a GitHub-Flavored Markdown summary and line-item table.
 */
export function formatMarkdownReport(report, extraSecrets = []) {
  const safe = redactSecrets(report, extraSecrets);
  const counts = safe.counts ?? { total: 0, allow: 0, warn: 0, hold: 0 };
  const totals = safe.totals ?? {};
  const lines = Array.isArray(safe.lines) ? safe.lines : [];
  const disclaimer = safe.disclaimer ?? BILINGUAL_DISCLAIMER;

  const out = [];
  out.push(`# Vietnam Customs HS & FTA C/O Batch Compliance Report`);
  out.push("");
  out.push(`- **Batch Gate Decision:** \`${safe.decision ?? "HOLD"}\``);
  out.push(`- **Mode:** \`${safe.mode ?? "offline"}\` | **Starter Version:** \`${safe.version ?? "0.49.0"}\``);
  if (safe.declaration_id) {
    out.push(`- **Declaration / Batch ID:** \`${escapeMarkdownCell(safe.declaration_id)}\``);
  }
  out.push(
    `- **Line Counts:** Total \`${counts.total}\` — ALLOW: \`${counts.allow}\` | WARN: \`${counts.warn}\` | HOLD: \`${counts.hold}\``,
  );
  out.push(
    `- **Totals (VND):** CIF \`${formatVnd(totals.total_cif_vnd)}\` | MFN Tax \`${formatVnd(totals.total_mfn_tax_vnd)}\` | Claimed Tax \`${formatVnd(totals.total_claimed_tax_vnd)}\` | Eligible Savings \`${formatVnd(totals.total_mfn_vs_claimed_savings_vnd)}\` | Held/Ineligible Savings \`${formatVnd(totals.total_held_ineligible_savings_vnd ?? 0)}\` | Additional Potential FTA Savings \`${formatVnd(totals.total_additional_potential_savings_vnd)}\``,
  );
  out.push("");
  out.push(
    "| Line | Gate | HS Code | Origin | Claimed FTA | C/O Form | CIF (VND) | MFN Tax (VND) | Claimed Tax (VND) | Savings (VND) | Best Eligible FTA | Findings |",
  );
  out.push(
    "| --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | --- | --- |",
  );

  for (const item of lines) {
    const findingSummary =
      Array.isArray(item.findings) && item.findings.length > 0
        ? item.findings.map((f) => `${f.severity}:${f.code}`).join("; ")
        : "OK";
    const bestFtaLabel = item.best_eligible_fta
      ? `${item.best_eligible_fta.regime} (${item.best_eligible_fta.rate_pct}%, ${item.best_eligible_fta.co_form})`
      : "—";
    const savingsLabel =
      item.savings_eligible === false && (item.mfn_vs_claimed_savings_vnd ?? 0) > 0
        ? `0 (held: ${formatVnd(item.mfn_vs_claimed_savings_vnd)})`
        : formatVnd(item.mfn_vs_claimed_savings_vnd);
    out.push(
      `| ${escapeMarkdownCell(item.line_id)} | **${escapeMarkdownCell(item.decision)}** | \`${escapeMarkdownCell(item.hs_code_formatted)}\` | ${escapeMarkdownCell(item.origin_country ?? "—")} | ${escapeMarkdownCell(item.fta_claimed)} | ${escapeMarkdownCell(item.co_form ?? "—")} | ${formatVnd(item.cif_value_vnd)} | ${formatVnd(item.mfn_calculation?.total_tax_vnd)} | ${formatVnd(item.claimed_calculation?.total_tax_vnd)} | ${savingsLabel} | ${escapeMarkdownCell(bestFtaLabel)} | ${escapeMarkdownCell(findingSummary)} |`,
    );
  }

  out.push("");
  out.push(`> **Disclaimer (EN):** ${disclaimer.en}`);
  out.push(`>`);
  out.push(`> **Miễn trừ trách nhiệm (VI):** ${disclaimer.vi}`);
  out.push("");

  return out.join("\n");
}

/**
 * Render a batch compliance report as formula-injection-safe RFC 4180 CSV.
 */
export function formatCsvReport(report, extraSecrets = []) {
  const safe = redactSecrets(report, extraSecrets);
  const lines = Array.isArray(safe.lines) ? safe.lines : [];

  const headers = [
    "line_id",
    "decision",
    "hs_code",
    "description",
    "origin_country",
    "declaration_date",
    "vat_law",
    "fta_claimed",
    "co_form",
    "co_number",
    "co_status",
    "cif_value_vnd",
    "mfn_duty_rate_pct",
    "mfn_total_tax_vnd",
    "claimed_duty_rate_pct",
    "claimed_import_duty_vnd",
    "claimed_sct_vnd",
    "claimed_vat_vnd",
    "claimed_total_tax_vnd",
    "claimed_landed_cost_vnd",
    "savings_eligible",
    "mfn_vs_claimed_savings_vnd",
    "held_ineligible_savings_vnd",
    "best_eligible_fta",
    "best_eligible_co_form",
    "additional_potential_savings_vnd",
    "finding_codes",
  ];

  const rows = lines.map((item) => [
    item.line_id ?? "",
    item.decision ?? "HOLD",
    item.hs_code_formatted ?? item.hs_code ?? "",
    item.description ?? "",
    item.origin_country ?? "",
    item.declaration_date ?? "",
    item.vat_regime?.vat_law ?? "",
    item.fta_claimed ?? "",
    item.co_form ?? "",
    item.co_number ?? "",
    item.co_validation?.code ?? "",
    item.cif_value_vnd ?? "",
    item.mfn_calculation?.import_duty_rate_pct ?? "",
    item.mfn_calculation?.total_tax_vnd ?? "",
    item.claimed_calculation?.import_duty_rate_pct ?? "",
    item.claimed_calculation?.import_duty_vnd ?? "",
    item.claimed_calculation?.sct_vnd ?? "",
    item.claimed_calculation?.vat_vnd ?? "",
    item.claimed_calculation?.total_tax_vnd ?? "",
    item.claimed_calculation?.landed_cost_vnd ?? "",
    item.savings_eligible === true ? "true" : "false",
    item.savings_eligible === true ? (item.mfn_vs_claimed_savings_vnd ?? 0) : 0,
    item.savings_eligible === false ? Math.max(0, item.mfn_vs_claimed_savings_vnd ?? 0) : 0,
    item.best_eligible_fta?.regime ?? "",
    item.best_eligible_fta?.co_form ?? "",
    item.additional_potential_savings_vnd ?? 0,
    Array.isArray(item.findings) ? item.findings.map((f) => f.code).join(";") : "",
  ]);

  return serializeCsv(headers, rows);
}
