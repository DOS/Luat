/**
 * Obsidian Legal Research Vault Citation Auditor orchestrator.
 *
 * Supports:
 * - Offline dry-run (`offline: true`): zero network calls, detects Vietnamese `vn/...` URIs,
 *   superseded decrees (`01/2021/NĐ-CP` -> `168/2025/NĐ-CP`), DVCQG TTHC codes, and HS codes.
 * - Live dry-run (`dryRun: true`, `offline: false`): verifies live against `https://api.dos.ai/v1/law`,
 *   builds Obsidian callouts & frontmatter without writing to vault files.
 * - Live/write mode (`writeNotes: true`, `dryRun: false`): updates notes in-place idempotently
 *   (guarded by TOCTOU-safe symlink & vault-root re-checks) and optionally writes a vault report.
 *
 * @license Apache-2.0
 */

import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { DosLawClient, evaluateCitationOffline } from "./dos-client.mjs";
import {
  computeNoteAuditStatus,
  renderObsidianCallout,
  renderVaultAuditReport,
  upsertAuditCallout,
  upsertAuditFrontmatter,
} from "./formatter.mjs";
import { parseNoteCitations } from "./parser.mjs";
import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_DOS_LAW_BASE_URL,
  formatVietnamIsoDate,
  isWithinVaultRoot,
  redactSecrets,
  resolveSafeVaultPath,
  validateIsoDate,
} from "./security.mjs";
import { scanVault } from "./vault-scanner.mjs";

function summarizeCitations(citations, errorsCount = 0) {
  let valid = 0;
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
    }
    if (item.hasDriftAlert) {
      driftAlerts += 1;
    }
  }

  return {
    total: citations.length,
    valid,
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
  const oldFmMatch = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  const countNewlines = (str) => {
    let n = 0;
    for (let i = 0; i < str.length; i += 1) {
      if (str.charCodeAt(i) === 10) n += 1;
    }
    return n;
  };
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
  const updatedMarkdown = upsertAuditCallout(withFrontmatter, calloutMarkdown);
  const contentHash = createHash("sha256").update(updatedMarkdown, "utf8").digest("hex");

  return {
    ...noteAudit,
    calloutMarkdown,
    updatedMarkdown,
    changed: updatedMarkdown !== content,
    contentHash,
  };
}

function writeVaultFileSafe(vaultRoot, absPath, relPath, content) {
  // Re-verify target right before write to prevent symlink TOCTOU escapes.
  const lstat = lstatSync(absPath);
  if (lstat.isSymbolicLink()) {
    throw new Error(`Refusing to write through symlink: "${relPath}"`);
  }
  const realTarget = realpathSync(absPath);
  if (!isWithinVaultRoot(vaultRoot, realTarget) || realTarget === vaultRoot) {
    throw new Error(`Refusing to write outside vault root: "${relPath}"`);
  }
  writeFileSync(realTarget, content, "utf8");
}

/**
 * Audits an entire Obsidian vault directory.
 */
export async function auditVault({
  vaultDir,
  includePaths = null,
  asOfDate = null,
  offline = false,
  dryRun = false,
  writeNotes = false,
  writeReportPath = null,
  dosApiKey = "",
  dosBaseUrl = DEFAULT_DOS_LAW_BASE_URL,
  allowLoopback = false,
  fetchImpl = globalThis.fetch,
  now = new Date(),
} = {}) {
  const effectiveDate = validateIsoDate(asOfDate || formatVietnamIsoDate(now), "as_of_date");
  const effectiveDryRun = Boolean(dryRun);
  const secretsToRedact = [dosApiKey].filter(Boolean);

  if (writeNotes && effectiveDryRun) {
    throw new Error("Cannot combine --write with --dry-run (dry-run never modifies vault files)");
  }

  const scan = scanVault(vaultDir, { includePaths });

  const dosClient = offline
    ? null
    : new DosLawClient({
        apiKey: dosApiKey,
        baseUrl: dosBaseUrl,
        allowLoopback,
        fetchImpl,
        cache: new Map(),
      });

  const notes = [];
  const allErrors = [];
  let notesUpdated = 0;

  for (const noteFile of scan.notes) {
    const audited = await auditMarkdownNote({
      relPath: noteFile.relPath,
      content: noteFile.content,
      asOfDate: effectiveDate,
      offline,
      dosClient,
      secretsToRedact,
      now,
    });

    let written = false;
    if (writeNotes && !effectiveDryRun && audited.changed) {
      writeVaultFileSafe(scan.vaultRoot, noteFile.absPath, noteFile.relPath, audited.updatedMarkdown);
      written = true;
      notesUpdated += 1;
    }

    allErrors.push(...audited.errors);
    notes.push({
      relPath: audited.relPath,
      status: audited.status,
      summary: audited.summary,
      citations: audited.citations,
      calloutMarkdown: audited.calloutMarkdown,
      changed: audited.changed,
      written,
      contentHash: audited.contentHash,
    });
  }

  const counts = {
    notesScanned: notes.length,
    notesWithIssues: notes.filter((n) => n.status !== "clean").length,
    notesUpdated,
    totalCitations: notes.reduce((acc, n) => acc + n.summary.total, 0),
    valid: notes.reduce((acc, n) => acc + n.summary.valid, 0),
    superseded: notes.reduce((acc, n) => acc + n.summary.superseded, 0),
    expired: notes.reduce((acc, n) => acc + n.summary.expired, 0),
    amended: notes.reduce((acc, n) => acc + n.summary.amended, 0),
    driftAlerts: notes.reduce((acc, n) => acc + n.summary.driftAlerts, 0),
    invalid: notes.reduce((acc, n) => acc + n.summary.invalid, 0),
    errors: allErrors.length,
  };

  const mode = offline
    ? writeNotes
      ? "offline_write"
      : "offline_dry_run"
    : effectiveDryRun
      ? "live_dry_run"
      : writeNotes
        ? "live_write"
        : "live_audit";

  const vaultReport = {
    mode,
    asOfDate: effectiveDate,
    vaultRoot: scan.vaultRoot,
    counts,
    notes,
    skippedSymlinks: scan.skippedSymlinks,
    skippedOversized: scan.skippedOversized,
    errors: allErrors,
    disclaimer: BILINGUAL_DISCLAIMER,
  };

  const reportMarkdown = renderVaultAuditReport(vaultReport);
  let writtenReportRelPath = null;

  if (writeReportPath && !effectiveDryRun) {
    const safeReport = resolveSafeVaultPath(scan.vaultRoot, writeReportPath, { mustExist: false });
    mkdirSync(dirname(safeReport.absPath), { recursive: true });
    writeFileSync(safeReport.absPath, reportMarkdown, "utf8");
    writtenReportRelPath = safeReport.relPath;
  }

  return {
    ...vaultReport,
    writtenReportRelPath,
    reportMarkdown,
  };
}
