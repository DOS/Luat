/**
 * Safe, runtime-agnostic Obsidian Markdown Callout & YAML Frontmatter report generator
 * for `examples/obsidian-legal-vault`.
 *
 * Security & Idempotency Guarantees:
 * - Escapes backslashes first and all Markdown/HTML metacharacters in untrusted text.
 * - Percent-encodes `(`, `)`, `[`, `]`, `|`, `\`, `<`, `>` in allowlisted URLs before
 *   rendering `[label](url)` so remote URLs cannot break out of Markdown links or table cells.
 * - Handles UTF-8 BOM and empty YAML frontmatter (`---\n---`) cleanly.
 * - Refuses to overwrite a note if an unclosed `<!-- dos-law-audit:start -->` marker
 *   lacks a matching `<!-- dos-law-audit:end -->` marker (prevents silent data loss).
 * - Uses linear-time `.trimEnd()` (no ReDoS-prone `/\s+$/` regex).
 *
 * @license Apache-2.0
 */

import {
  BILINGUAL_DISCLAIMER,
  sanitizeDvcqgUrl,
  sanitizeLuatAppUrl,
  sanitizeOfficialLegalUrl,
} from "./core-security.mjs";
import {
  AUDIT_BLOCK_END,
  AUDIT_BLOCK_START,
  FRONTMATTER_RE,
  VAULT_REPORT_MARKER,
} from "./parser.mjs";

const MANAGED_FRONTMATTER_KEYS = [
  "dos_law_audit_date",
  "dos_law_audit_status",
  "dos_law_citations_total",
  "dos_law_drift_alerts",
  "dos_law_superseded_count",
  "dos_law_invalid_count",
  "dos_law_unverified_count",
];
const MANAGED_FRONTMATTER_KEY_SET = new Set(MANAGED_FRONTMATTER_KEYS);

/**
 * Escapes untrusted text for safe single-line Markdown callouts & table cells.
 * Escapes `\` first so input like `\[x\](https://evil)` or `\|` cannot unescape
 * delimiters and inject live links or break out of Markdown tables.
 */
export function sanitizeMarkdownText(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/\\/g, "\\\\")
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
 * Percent-encodes Markdown link and table metacharacters inside an already-allowlisted URL
 * so `[label](url)` cannot be closed early to inject off-origin links, images, or table pipes.
 */
export function encodeMarkdownUrl(safeUrl) {
  return String(safeUrl ?? "").replace(/[()[\]|\\<>]/g, (ch) => {
    switch (ch) {
      case "(":
        return "%28";
      case ")":
        return "%29";
      case "[":
        return "%5B";
      case "]":
        return "%5D";
      case "|":
        return "%7C";
      case "\\":
        return "%5C";
      case "<":
        return "%3C";
      case ">":
        return "%3E";
      default:
        return ch;
    }
  });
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
  return (
    sanitizeLuatAppUrl(candidate) ||
    sanitizeDvcqgUrl(candidate) ||
    sanitizeOfficialLegalUrl(candidate)
  );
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
  if ((summary.unverified ?? 0) > 0) {
    return "unverified";
  }
  return "clean";
}

/**
 * Safely inserts or updates `dos_law_*` audit metadata keys inside a note's YAML frontmatter
 * while preserving UTF-8 BOM, empty frontmatter (`---\n---`), and all user-authored keys.
 */
export function upsertAuditFrontmatter(markdown, noteAudit) {
  const raw = String(markdown ?? "");
  const hasBom = raw.startsWith("\uFEFF");
  const bom = hasBom ? "\uFEFF" : "";
  const text = hasBom ? raw.slice(1) : raw;
  const eol = /\r\n/.test(text) ? "\r\n" : "\n";

  const auditLines = [
    `dos_law_audit_date: ${formatSafeYamlScalar(noteAudit.asOfDate)}`,
    `dos_law_audit_status: ${formatSafeYamlScalar(noteAudit.status)}`,
    `dos_law_citations_total: ${formatSafeYamlScalar(noteAudit.summary.total)}`,
    `dos_law_drift_alerts: ${formatSafeYamlScalar(noteAudit.summary.driftAlerts)}`,
    `dos_law_superseded_count: ${formatSafeYamlScalar(noteAudit.summary.superseded)}`,
    `dos_law_invalid_count: ${formatSafeYamlScalar(noteAudit.summary.invalid)}`,
    `dos_law_unverified_count: ${formatSafeYamlScalar(noteAudit.summary.unverified ?? 0)}`,
  ];

  const fmMatch = FRONTMATTER_RE.exec(text);
  if (!fmMatch) {
    const body = text.startsWith("\r\n")
      ? text.slice(2)
      : text.startsWith("\n")
        ? text.slice(1)
        : text;
    return `${bom}---${eol}${auditLines.join(eol)}${eol}---${eol}${eol}${body}`;
  }

  const fmBody = fmMatch[1] ?? "";
  const existingLines = fmBody ? fmBody.split(/\r?\n/) : [];
  const preservedLines = existingLines.filter((line) => {
    const m = /^([A-Za-z0-9_-]+)\s*:/.exec(line);
    return !(m && MANAGED_FRONTMATTER_KEY_SET.has(m[1]));
  });

  const merged = [...preservedLines, ...auditLines].join(eol);
  const trailingSep = fmMatch[0].endsWith("\r\n")
    ? "\r\n"
    : fmMatch[0].endsWith("\n")
      ? "\n"
      : eol;
  return `${bom}---${eol}${merged}${eol}---${trailingSep}${text.slice(fmMatch[0].length)}`;
}

/**
 * Renders a safe, self-contained Obsidian Callout block summarizing a note's citations,
 * superseded decrees, TTHC drift alerts, HS tariff metadata, and bilingual disclaimers.
 */
export function renderObsidianCallout(noteAudit, { eol = "\n" } = {}) {
  const { asOfDate, mode, status, citations, summary } = noteAudit;
  const calloutType =
    status === "action_required"
      ? "danger"
      : status === "warning"
        ? "warning"
        : status === "unverified"
          ? "info"
          : "success";
  const statusLabel =
    status === "action_required"
      ? "Action Required / Cần rà soát ngay"
      : status === "warning"
        ? "Drift Alert / Cảnh báo thay đổi"
        : status === "unverified"
          ? "Syntax Only (Unverified) / Chỉ kiểm tra cú pháp (Chưa xác minh)"
          : "Verified / Hợp lệ";

  const unverifiedCount = summary.unverified ?? 0;
  const unverifiedPart = unverifiedCount > 0 ? ` · **Unverified:** ${unverifiedCount}` : "";

  const lines = [
    AUDIT_BLOCK_START,
    `> [!${calloutType}] DOS Legal Citation Audit — ${statusLabel} (as of ${sanitizeMarkdownText(asOfDate)})`,
    `> **Mode:** \`${sanitizeMarkdownText(mode)}\` · **Citations:** ${summary.total} · **Superseded/Expired:** ${summary.superseded + summary.expired} · **Drift Alerts:** ${summary.driftAlerts} · **Invalid:** ${summary.invalid}${unverifiedPart}`,
  ];

  if (citations.length === 0) {
    lines.push("> _No Vietnamese legal citations, TTHC procedure codes, or HS tariff codes detected._");
  } else {
    lines.push(">");
    lines.push("> | Line(s) | Citation | Status | Details & Allowlisted Source |");
    lines.push("> | --- | --- | --- | --- |");

    for (const item of citations) {
      const lineStr =
        Array.isArray(item.lines) && item.lines.length > 0 ? item.lines.join(", ") : "1";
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
        detailParts.push(`[${linkText}](${encodeMarkdownUrl(safeUrl)})`);
      }

      const replacementUrl = item.replacementUrl ? sanitizeLuatAppUrl(item.replacementUrl) : null;
      if (replacementUrl) {
        detailParts.push(`[Replacement on Luat.app](${encodeMarkdownUrl(replacementUrl)})`);
      }

      const detailStr = detailParts.join(" · ") || "OK";
      lines.push(
        `> | ${sanitizeMarkdownText(lineStr)} | \`${label}\` | **${itemStatus}** | ${detailStr} |`
      );
    }
  }

  lines.push(">");
  lines.push(`> **Disclaimer (EN):** ${BILINGUAL_DISCLAIMER.en}`);
  lines.push(`> **Miễn trừ trách nhiệm (VI):** ${BILINGUAL_DISCLAIMER.vi}`);
  lines.push(AUDIT_BLOCK_END);

  return lines.join(eol);
}

/**
 * Idempotently inserts or replaces the `<!-- dos-law-audit:start --> ... <!-- dos-law-audit:end -->`
 * callout block inside an Obsidian Markdown note.
 *
 * Refuses to modify the note if an unclosed or orphaned start marker is detected.
 */
export function upsertAuditCallout(markdown, calloutBlock) {
  const text = String(markdown ?? "");
  const eol = /\r\n/.test(text) ? "\r\n" : "\n";
  const normalizedBlock = calloutBlock.replace(/\r?\n/g, eol);

  const startIdx = text.indexOf(AUDIT_BLOCK_START);
  if (startIdx !== -1) {
    const afterStart = startIdx + AUDIT_BLOCK_START.length;
    const endIdx = text.indexOf(AUDIT_BLOCK_END, afterStart);
    if (endIdx === -1) {
      throw new Error(
        `Unclosed "${AUDIT_BLOCK_START}" marker without matching "${AUDIT_BLOCK_END}"; refusing to overwrite note content.`
      );
    }
    const nestedStart = text.indexOf(AUDIT_BLOCK_START, afterStart);
    if (nestedStart !== -1 && nestedStart < endIdx) {
      throw new Error(
        `Orphaned "${AUDIT_BLOCK_START}" marker found before matching "${AUDIT_BLOCK_END}"; refusing to overwrite note content.`
      );
    }
    const sliceEnd = endIdx + AUDIT_BLOCK_END.length;
    return `${text.slice(0, startIdx)}${normalizedBlock}${text.slice(sliceEnd)}`;
  }
  const trimmedEnd = text.trimEnd();
  if (!trimmedEnd) {
    return `${normalizedBlock}${eol}`;
  }
  return `${trimmedEnd}${eol}${eol}${normalizedBlock}${eol}`;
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
 * Renders a vault-wide Obsidian Legal Citation Audit Dashboard Markdown note
 * carrying `VAULT_REPORT_MARKER` so subsequent vault scans never self-audit it.
 */
export function renderVaultAuditReport(vaultReport) {
  const {
    mode,
    asOfDate,
    counts,
    notes,
    errors = [],
    skippedSymlinks = [],
    skippedOversized = [],
    skippedInvalidEncoding = [],
    skippedUnreadable = [],
  } = vaultReport;
  const unverifiedTotal = counts.unverified ?? 0;
  const overallStatus =
    counts.invalid > 0 ||
    counts.superseded > 0 ||
    counts.expired > 0 ||
    counts.errors > 0 ||
    skippedOversized.length > 0 ||
    skippedInvalidEncoding.length > 0 ||
    skippedUnreadable.length > 0
      ? "action_required"
      : counts.driftAlerts > 0
        ? "warning"
        : unverifiedTotal > 0
          ? "unverified"
          : "clean";
  const calloutType =
    overallStatus === "action_required"
      ? "danger"
      : overallStatus === "warning"
        ? "warning"
        : overallStatus === "unverified"
          ? "info"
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
    `dos_law_unverified_count: ${formatSafeYamlScalar(unverifiedTotal)}`,
    "---",
    "",
    VAULT_REPORT_MARKER,
    "# DOS Legal Research Vault — Citation Audit Report",
    "",
    `> [!${calloutType}] Vault Summary (as of ${sanitizeMarkdownText(asOfDate)})`,
    `> - **Mode:** \`${sanitizeMarkdownText(mode)}\``,
    `> - **Notes Scanned:** ${counts.notesScanned} (${counts.notesWithIssues} flagged)`,
    `> - **Total Citations:** ${counts.totalCitations} (Verified: ${counts.valid}, Unverified: ${unverifiedTotal}, Superseded: ${counts.superseded}, Expired: ${counts.expired}, Drift Alerts: ${counts.driftAlerts}, Invalid: ${counts.invalid}, Errors: ${counts.errors ?? 0})`,
  ];

  if (skippedSymlinks.length > 0) {
    lines.push(
      `> - **Security Guard:** Skipped ${skippedSymlinks.length} out-of-vault or cyclic symlink(s).`
    );
  }
  if (skippedOversized.length > 0) {
    lines.push(
      `> - **Skipped Oversized Notes (> 2 MiB):** ${skippedOversized.map((s) => `\`${sanitizeMarkdownText(s.relPath)}\``).join(", ")}`
    );
  }
  if (skippedInvalidEncoding.length > 0) {
    lines.push(
      `> - **Skipped Non-UTF-8 Notes:** ${skippedInvalidEncoding.map((s) => `\`${sanitizeMarkdownText(s.relPath)}\``).join(", ")}`
    );
  }
  if (skippedUnreadable.length > 0) {
    lines.push(
      `> - **Skipped Unreadable Paths:** ${skippedUnreadable.map((s) => `\`${sanitizeMarkdownText(s.relPath)}\` (${sanitizeMarkdownText(s.reason)})`).join(", ")}`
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

  if (errors.length > 0) {
    lines.push("## Errors", "");
    lines.push("| Note | Key | Error |");
    lines.push("| --- | --- | --- |");
    for (const err of errors) {
      lines.push(
        `| \`${sanitizeMarkdownText(err.relPath || "vault")}\` | \`${sanitizeMarkdownText(err.key || "error")}\` | ${sanitizeMarkdownText(err.message || "Unknown error")} |`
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
