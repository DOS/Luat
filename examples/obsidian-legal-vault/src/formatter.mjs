/**
 * Safe Obsidian Markdown Callout & YAML Frontmatter report generator for
 * `examples/obsidian-legal-vault`.
 *
 * Security & Idempotency Guarantees:
 * - Escapes untrusted text before inserting into YAML frontmatter or Markdown callouts
 *   so remote API responses cannot inject HTML, scripts, YAML document separators (`---`),
 *   or rogue Obsidian callout headers.
 * - Renders clickable links ONLY for strictly allowlisted URLs (`https://luat.app/`,
 *   `https://dichvucong.gov.vn/`, or official Vietnamese legal portals).
 * - Wraps note callouts in `<!-- dos-law-audit:start -->` ... `<!-- dos-law-audit:end -->`
 *   markers so repeated runs update in-place without duplication.
 *
 * @license Apache-2.0
 */

import { AUDIT_BLOCK_END, AUDIT_BLOCK_START } from "./parser.mjs";
import {
  BILINGUAL_DISCLAIMER,
  sanitizeDvcqgUrl,
  sanitizeLuatAppUrl,
  sanitizeOfficialLegalUrl,
} from "./security.mjs";

const MANAGED_FRONTMATTER_KEYS = [
  "dos_law_audit_date",
  "dos_law_audit_status",
  "dos_law_citations_total",
  "dos_law_drift_alerts",
  "dos_law_superseded_count",
  "dos_law_invalid_count",
];
const MANAGED_FRONTMATTER_KEY_SET = new Set(MANAGED_FRONTMATTER_KEYS);

/**
 * Escapes untrusted text for safe single-line Markdown callouts & table cells.
 */
export function sanitizeMarkdownText(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/\|/g, "\\|")
    .replace(/`/g, "\\`")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Formats a strictly safe single-line YAML string scalar.
 */
export function formatSafeYamlScalar(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(Math.trunc(value));
  }
  const clean = String(value ?? "")
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .trim();
  return `"${clean}"`;
}

function getSafeDisplayUrl(item) {
  const candidate = item.resolvedUrl || item.sourceUrl;
  if (!candidate) return null;
  if (item.kind === "procedure_code") {
    return sanitizeDvcqgUrl(candidate);
  }
  return sanitizeLuatAppUrl(candidate) || sanitizeDvcqgUrl(candidate) || sanitizeOfficialLegalUrl(candidate);
}

/**
 * Determines the overall Obsidian audit status for a note.
 */
export function computeNoteAuditStatus(summary) {
  if (summary.invalid > 0 || summary.superseded > 0 || summary.expired > 0 || summary.errors > 0) {
    return "action_required";
  }
  if (summary.driftAlerts > 0 || summary.amended > 0) {
    return "warning";
  }
  return "clean";
}

/**
 * Safely inserts or updates `dos_law_*` audit metadata keys inside a note's YAML frontmatter
 * without clobbering user-authored keys or injecting raw YAML metacharacters.
 */
export function upsertAuditFrontmatter(markdown, noteAudit) {
  const text = String(markdown ?? "");
  const auditLines = [
    `dos_law_audit_date: ${formatSafeYamlScalar(noteAudit.asOfDate)}`,
    `dos_law_audit_status: ${formatSafeYamlScalar(noteAudit.status)}`,
    `dos_law_citations_total: ${formatSafeYamlScalar(noteAudit.summary.total)}`,
    `dos_law_drift_alerts: ${formatSafeYamlScalar(noteAudit.summary.driftAlerts)}`,
    `dos_law_superseded_count: ${formatSafeYamlScalar(noteAudit.summary.superseded)}`,
    `dos_law_invalid_count: ${formatSafeYamlScalar(noteAudit.summary.invalid)}`,
  ];

  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/.exec(text);
  if (!fmMatch) {
    const body = text.startsWith("\n") ? text.slice(1) : text;
    return `---\n${auditLines.join("\n")}\n---\n\n${body}`;
  }

  const existingLines = fmMatch[1].split(/\r?\n/);
  const preservedLines = existingLines.filter((line) => {
    const m = /^([A-Za-z0-9_-]+)\s*:/.exec(line);
    return !(m && MANAGED_FRONTMATTER_KEY_SET.has(m[1]));
  });

  const merged = [...preservedLines, ...auditLines].join("\n");
  const trailingSep = fmMatch[2] || "\n";
  return `---\n${merged}\n---${trailingSep}${text.slice(fmMatch[0].length)}`;
}

/**
 * Renders a safe, self-contained Obsidian Callout block summarizing a note's citations,
 * superseded decrees, TTHC drift alerts, HS tariff metadata, and bilingual disclaimers.
 */
export function renderObsidianCallout(noteAudit) {
  const { asOfDate, mode, status, citations, summary } = noteAudit;
  const calloutType =
    status === "action_required" ? "danger" : status === "warning" ? "warning" : "success";
  const statusLabel =
    status === "action_required"
      ? "Action Required / Cần rà soát ngay"
      : status === "warning"
        ? "Drift Alert / Cảnh báo thay đổi"
        : "Verified / Hợp lệ";

  const lines = [
    AUDIT_BLOCK_START,
    `> [!${calloutType}] DOS Legal Citation Audit — ${statusLabel} (as of ${sanitizeMarkdownText(asOfDate)})`,
    `> **Mode:** \`${sanitizeMarkdownText(mode)}\` · **Citations:** ${summary.total} · **Superseded/Expired:** ${summary.superseded + summary.expired} · **Drift Alerts:** ${summary.driftAlerts} · **Invalid:** ${summary.invalid}`,
  ];

  if (citations.length === 0) {
    lines.push("> _No Vietnamese legal citations, TTHC procedure codes, or HS tariff codes detected._");
  } else {
    lines.push(">");
    lines.push("> | Line(s) | Citation | Status | Details & Allowlisted Source |");
    lines.push("> | --- | --- | --- | --- |");

    for (const item of citations) {
      const lineStr = Array.isArray(item.lines) && item.lines.length > 0 ? item.lines.join(", ") : "1";
      const label = sanitizeMarkdownText(
        item.canonicalUri || item.procedureCode || item.codeFormatted || item.matchedText
      );
      const itemStatus = sanitizeMarkdownText(item.status || "EXTRACTED");

      const detailParts = [];
      if (item.error) {
        detailParts.push(sanitizeMarkdownText(item.error));
      } else if (item.superseded && item.replacementDocNumber) {
        detailParts.push(
          sanitizeMarkdownText(
            `Replaced by ${item.replacementDocNumber} (${item.replacementUri || ""})`
          )
        );
      } else if (item.procedureName) {
        detailParts.push(sanitizeMarkdownText(item.procedureName));
      } else if (item.tariffSummary) {
        detailParts.push(sanitizeMarkdownText(item.tariffSummary));
      } else if (item.title) {
        detailParts.push(sanitizeMarkdownText(item.title));
      }

      if (Array.isArray(item.warnings) && item.warnings.length > 0) {
        detailParts.push(sanitizeMarkdownText(item.warnings.join("; ")));
      }

      const safeUrl = getSafeDisplayUrl(item);
      if (safeUrl) {
        const linkText = safeUrl.startsWith("https://dichvucong.gov.vn/")
          ? "DVCQG"
          : safeUrl.startsWith("https://luat.app/")
            ? "Luat.app"
            : "Official Source";
        detailParts.push(`[${linkText}](${safeUrl})`);
      }

      const replacementUrl = item.replacementUrl ? sanitizeLuatAppUrl(item.replacementUrl) : null;
      if (replacementUrl) {
        detailParts.push(`[Replacement on Luat.app](${replacementUrl})`);
      }

      const detailStr = detailParts.join(" · ") || "OK";
      lines.push(`> | ${sanitizeMarkdownText(lineStr)} | \`${label}\` | **${itemStatus}** | ${detailStr} |`);
    }
  }

  lines.push(">");
  lines.push(`> **Disclaimer (EN):** ${BILINGUAL_DISCLAIMER.en}`);
  lines.push(`> **Miễn trừ trách nhiệm (VI):** ${BILINGUAL_DISCLAIMER.vi}`);
  lines.push(AUDIT_BLOCK_END);

  return lines.join("\n");
}

/**
 * Idempotently inserts or replaces the `<!-- dos-law-audit:start --> ... <!-- dos-law-audit:end -->`
 * callout block inside an Obsidian Markdown note.
 */
export function upsertAuditCallout(markdown, calloutBlock) {
  const text = String(markdown ?? "");
  const startIdx = text.indexOf(AUDIT_BLOCK_START);
  if (startIdx !== -1) {
    const endIdx = text.indexOf(AUDIT_BLOCK_END, startIdx + AUDIT_BLOCK_START.length);
    const sliceEnd = endIdx === -1 ? text.length : endIdx + AUDIT_BLOCK_END.length;
    return `${text.slice(0, startIdx)}${calloutBlock}${text.slice(sliceEnd)}`;
  }
  const trimmedEnd = text.replace(/\s+$/, "");
  if (!trimmedEnd) {
    return `${calloutBlock}\n`;
  }
  return `${trimmedEnd}\n\n${calloutBlock}\n`;
}

/**
 * Formats an Obsidian Wikilink safely (`[[Folder/Note]]`), stripping `.md` and escaping unsafe chars.
 */
function toSafeWikilink(relPath) {
  const noExt = String(relPath ?? "").replace(/\.md$/i, "");
  const safe = noExt
    .replace(/[\u0000-\u001F\u007F]+/g, "")
    .replace(/[[\]|#]/g, "");
  return `[[${safe}]]`;
}

/**
 * Renders a vault-wide Obsidian Legal Citation Audit Dashboard Markdown note.
 */
export function renderVaultAuditReport(vaultReport) {
  const { mode, asOfDate, counts, notes, skippedSymlinks = [] } = vaultReport;
  const overallStatus =
    counts.invalid > 0 || counts.superseded > 0 || counts.expired > 0 || counts.errors > 0
      ? "action_required"
      : counts.driftAlerts > 0
        ? "warning"
        : "clean";
  const calloutType =
    overallStatus === "action_required"
      ? "danger"
      : overallStatus === "warning"
        ? "warning"
        : "success";

  const lines = [
    "---",
    `dos_law_audit_date: ${formatSafeYamlScalar(asOfDate)}`,
    `dos_law_audit_status: ${formatSafeYamlScalar(overallStatus)}`,
    `dos_law_notes_scanned: ${formatSafeYamlScalar(counts.notesScanned)}`,
    `dos_law_citations_total: ${formatSafeYamlScalar(counts.totalCitations)}`,
    `dos_law_superseded_count: ${formatSafeYamlScalar(counts.superseded)}`,
    `dos_law_drift_alerts: ${formatSafeYamlScalar(counts.driftAlerts)}`,
    `dos_law_invalid_count: ${formatSafeYamlScalar(counts.invalid)}`,
    "---",
    "",
    "# DOS Legal Research Vault — Citation Audit Report",
    "",
    `> [!${calloutType}] Vault Summary (as of ${sanitizeMarkdownText(asOfDate)})`,
    `> - **Mode:** \`${sanitizeMarkdownText(mode)}\``,
    `> - **Notes Scanned:** ${counts.notesScanned} (${counts.notesWithIssues} flagged)`,
    `> - **Total Citations:** ${counts.totalCitations} (Superseded: ${counts.superseded}, Expired: ${counts.expired}, Drift Alerts: ${counts.driftAlerts}, Invalid: ${counts.invalid})`,
  ];

  if (skippedSymlinks.length > 0) {
    lines.push(
      `> - **Security Guard:** Skipped ${skippedSymlinks.length} out-of-vault or cyclic symlink(s).`
    );
  }

  lines.push("", "## Notes Overview", "");
  if (notes.length === 0) {
    lines.push("_No Markdown notes found in vault._", "");
  } else {
    lines.push("| Note | Status | Citations | Superseded | Drift Alerts | Invalid |");
    lines.push("| --- | --- | ---: | ---: | ---: | ---: |");
    for (const note of notes) {
      lines.push(
        `| ${toSafeWikilink(note.relPath)} | **${sanitizeMarkdownText(note.status)}** | ${note.summary.total} | ${note.summary.superseded} | ${note.summary.driftAlerts} | ${note.summary.invalid} |`
      );
    }
    lines.push("");
  }

  const flaggedRows = [];
  for (const note of notes) {
    for (const item of note.citations) {
      if (item.invalid || item.superseded || item.hasDriftAlert || item.status === "EXPIRED") {
        flaggedRows.push({ note, item });
      }
    }
  }

  if (flaggedRows.length > 0) {
    lines.push("## Flagged Citations & Superseded Decrees", "");
    lines.push("| Note | Line(s) | Citation | Status | Action / Guidance |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const { note, item } of flaggedRows) {
      const lineStr = Array.isArray(item.lines) ? item.lines.join(", ") : "1";
      const ref = sanitizeMarkdownText(
        item.canonicalUri || item.procedureCode || item.codeFormatted || item.matchedText
      );
      const guidance = sanitizeMarkdownText(
        item.error ||
          (item.superseded && item.replacementDocNumber
            ? `Superseded: update reference to ${item.replacementDocNumber} (${item.replacementUri || ""})`
            : item.warnings?.[0] || "Review effectiveness")
      );
      lines.push(
        `| ${toSafeWikilink(note.relPath)} | ${sanitizeMarkdownText(lineStr)} | \`${ref}\` | **${sanitizeMarkdownText(item.status)}** | ${guidance} |`
      );
    }
    lines.push("");
  }

  lines.push(
    "> [!info] Non-Professional Advice Disclaimer / Miễn trừ trách nhiệm",
    `> **EN:** ${BILINGUAL_DISCLAIMER.en}`,
    ">",
    `> **VI:** ${BILINGUAL_DISCLAIMER.vi}`,
    ""
  );

  return lines.join("\n");
}
