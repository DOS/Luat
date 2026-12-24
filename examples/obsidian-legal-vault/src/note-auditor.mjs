/**
 * Runtime-agnostic single-note Markdown citation auditor for `examples/obsidian-legal-vault`.
 *
 * Zero `node:*` imports & zero third-party dependencies — works identically in
 * Node.js >= 20, Obsidian Desktop, and Obsidian Mobile.
 *
 * @license Apache-2.0
 */

import { formatVietnamIsoDate, redactSecrets, validateIsoDate } from "./core-security.mjs";
import { evaluateCitationOffline } from "./dos-client.mjs";
import {
  computeNoteAuditStatus,
  renderObsidianCallout,
  upsertAuditCallout,
  upsertAuditFrontmatter,
} from "./formatter.mjs";
import { FRONTMATTER_RE, parseNoteCitations } from "./parser.mjs";

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text ?? ""));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function countNewlines(str) {
  let n = 0;
  for (let i = 0; i < str.length; i += 1) {
    if (str.charCodeAt(i) === 10) n += 1;
  }
  return n;
}

export function summarizeCitations(citations, errorsCount = 0) {
  let valid = 0;
  let unverified = 0;
  let superseded = 0;
  let expired = 0;
  let amended = 0;
  let driftAlerts = 0;
  let invalid = 0;

  for (const item of citations) {
    if (item.invalid) {
      invalid += 1;
    } else if (item.superseded) {
      superseded += 1;
    } else if (item.status === "EXPIRED") {
      expired += 1;
    } else if (item.status === "AMENDED") {
      amended += 1;
    } else if (item.verified) {
      valid += 1;
    } else if (item.status !== "ERROR") {
      unverified += 1;
    }
    if (item.hasDriftAlert) {
      driftAlerts += 1;
    }
  }

  return {
    total: citations.length,
    valid,
    unverified,
    superseded,
    expired,
    amended,
    driftAlerts,
    invalid,
    errors: errorsCount,
  };
}

/**
 * Audits a single Obsidian Markdown note string in offline or live mode.
 */
export async function auditMarkdownNote({
  relPath = "Untitled.md",
  content = "",
  asOfDate = null,
  offline = true,
  dosClient = null,
  secretsToRedact = [],
  now = new Date(),
} = {}) {
  const effectiveDate = validateIsoDate(asOfDate || formatVietnamIsoDate(now), "as_of_date");
  const parsed = parseNoteCitations(content);
  const auditedCitations = [];
  const errors = [];

  for (const item of parsed.citations) {
    if (item.invalid) {
      auditedCitations.push({
        ...item,
        mode: offline ? "offline" : "live",
        asOfDate: effectiveDate,
        hasDriftAlert: true,
        superseded: false,
        verified: false,
      });
      continue;
    }

    if (offline) {
      auditedCitations.push(evaluateCitationOffline(item, effectiveDate));
      continue;
    }

    try {
      if (item.kind === "canonical_uri") {
        auditedCitations.push(await dosClient.verifyCanonicalUri(item, effectiveDate));
      } else if (item.kind === "procedure_code") {
        auditedCitations.push(await dosClient.verifyProcedureCode(item, effectiveDate));
      } else if (item.kind === "hs_code") {
        auditedCitations.push(await dosClient.verifyHsCode(item, effectiveDate));
      } else {
        auditedCitations.push(evaluateCitationOffline(item, effectiveDate));
      }
    } catch (err) {
      const safeMsg = redactSecrets(err?.message || String(err), secretsToRedact);
      errors.push({
        relPath,
        key: item.key,
        message: safeMsg,
      });
      auditedCitations.push({
        ...item,
        mode: "live",
        asOfDate: effectiveDate,
        status: "ERROR",
        invalid: false,
        verified: false,
        hasDriftAlert: true,
        superseded: false,
        error: safeMsg,
      });
    }
  }

  const summary = summarizeCitations(auditedCitations, errors.length);
  const status = computeNoteAuditStatus(summary);
  const mode = offline ? "offline_dry_run" : "live";

  const noteAudit = {
    relPath,
    mode,
    asOfDate: effectiveDate,
    status,
    summary,
    citations: auditedCitations,
    errors,
  };

  const withFrontmatter = upsertAuditFrontmatter(content, noteAudit);
  const contentWithoutBom = content.startsWith("\uFEFF") ? content.slice(1) : content;
  const oldFmMatch = FRONTMATTER_RE.exec(contentWithoutBom);
  const oldFmEndLine = oldFmMatch ? countNewlines(oldFmMatch[0]) : 0;
  const lineDelta = countNewlines(withFrontmatter) - countNewlines(content);
  const calloutCitations =
    lineDelta === 0
      ? auditedCitations
      : auditedCitations.map((c) => ({
          ...c,
          lines: Array.isArray(c.lines)
            ? c.lines.map((ln) => (ln > oldFmEndLine ? ln + lineDelta : ln))
            : c.lines,
        }));

  const calloutMarkdown = renderObsidianCallout({
    ...noteAudit,
    citations: calloutCitations,
  });

  // Note: upsertAuditCallout throws if an unclosed start marker exists — catch or propagate cleanly.
  const updatedMarkdown = upsertAuditCallout(withFrontmatter, calloutMarkdown);
  const contentHash = await sha256Hex(updatedMarkdown);

  return {
    ...noteAudit,
    calloutMarkdown,
    updatedMarkdown,
    changed: updatedMarkdown !== content,
    contentHash,
  };
}
