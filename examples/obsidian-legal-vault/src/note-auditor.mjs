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
import { parseNoteCitations } from "./parser.mjs";

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text ?? ""));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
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

  const eol = /\r\n/.test(content) ? "\r\n" : "\n";
  const hasExistingAuditMetadata =
    content.includes("<!-- dos-law-audit:start -->") ||
    Object.keys(parsed.frontmatter.fields || {}).some((k) => /^dos_law_/i.test(k));

  // Never modify unrelated notes that have zero legal citations and no prior audit metadata.
  if (auditedCitations.length === 0 && !hasExistingAuditMetadata) {
    const contentHash = await sha256Hex(content);
    return {
      ...noteAudit,
      writtenCitations: [],
      calloutMarkdown: "",
      updatedMarkdown: content,
      changed: false,
      contentHash,
    };
  }

  const withFrontmatter = upsertAuditFrontmatter(content, noteAudit);
  let writtenCitations = auditedCitations;
  let calloutMarkdown = renderObsidianCallout(noteAudit, { eol });
  let updatedMarkdown = content;
  let changed = false;

  try {
    // First pass inserts/updates the callout (failing closed on unclosed/orphaned markers),
    // then re-parses so line numbers account for both frontmatter shifts and callout height changes.
    const draftUpdated = upsertAuditCallout(withFrontmatter, calloutMarkdown);
    const postParsed = parseNoteCitations(draftUpdated);
    const postLineMap = new Map(postParsed.citations.map((c) => [c.key, c.lines]));

    writtenCitations = auditedCitations.map((c) => ({
      ...c,
      lines: postLineMap.get(c.key) ?? c.lines,
    }));

    calloutMarkdown = renderObsidianCallout(
      { ...noteAudit, citations: writtenCitations },
      { eol }
    );
    updatedMarkdown = upsertAuditCallout(withFrontmatter, calloutMarkdown);
    changed = updatedMarkdown !== content;
  } catch (err) {
    // Preserve all parsed/audited citations even when an unclosed/orphaned marker blocks write-back.
    const safeMsg = redactSecrets(err?.message || String(err), secretsToRedact);
    errors.push({ relPath, key: "note:format", message: safeMsg });
    noteAudit.summary = summarizeCitations(auditedCitations, errors.length);
    noteAudit.status = computeNoteAuditStatus(noteAudit.summary);
    updatedMarkdown = content;
    changed = false;
  }

  const contentHash = await sha256Hex(updatedMarkdown);

  return {
    ...noteAudit,
    writtenCitations,
    calloutMarkdown,
    updatedMarkdown,
    changed,
    contentHash,
  };
}
