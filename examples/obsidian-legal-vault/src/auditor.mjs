/**
 * Node.js Obsidian Legal Research Vault Citation Auditor orchestrator.
 *
 * Security & Idempotency Guarantees:
 * - Resolves and validates `--report` path BEFORE scanning (requiring `.md` outside excluded
 *   directories, excluding it from scanning, and refusing to overwrite any existing file
 *   that lacks `<!-- dos-law-vault-report -->`).
 * - Skips any note containing `<!-- dos-law-vault-report -->` so generated reports are never
 *   re-audited as user notes.
 * - Never writes notes when live verification produced errors (`audited.errors.length > 0`).
 * - Re-reads raw bytes via `O_NOFOLLOW` and compares against scanned bytes right before
 *   writing so concurrent Obsidian edits or encoding mismatches are never clobbered.
 * - Writes notes and reports via `O_NOFOLLOW` file descriptors to eliminate TOCTOU symlink swaps.
 *
 * @license Apache-2.0
 */

import { randomBytes } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  fchmodSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, extname, join } from "node:path";

import { DosLawClient } from "./dos-client.mjs";
import { renderVaultAuditReport } from "./formatter.mjs";
import { auditMarkdownNote, summarizeCitations } from "./note-auditor.mjs";
import { VAULT_REPORT_MARKER } from "./parser.mjs";
import {
  assertSafeVaultRoot,
  BILINGUAL_DISCLAIMER,
  DEFAULT_DOS_LAW_BASE_URL,
  formatVietnamIsoDate,
  isWithinVaultRoot,
  redactSecrets,
  resolveSafeVaultPath,
  validateIsoDate,
} from "./security.mjs";
import { DEFAULT_EXCLUDE_DIRS, scanVault } from "./vault-scanner.mjs";

export { auditMarkdownNote, summarizeCitations };

const O_NOFOLLOW = fsConstants.O_NOFOLLOW ?? 0;

function readFileBytesNoFollow(absPath) {
  const fd = openSync(absPath, fsConstants.O_RDONLY | O_NOFOLLOW);
  try {
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

function writeFileAtomicNoFollow(absPath, content, { mode = null } = {}) {
  const dir = dirname(absPath);
  // Short temp name avoids ENAMETOOLONG on notes with long Vietnamese filenames near 255 bytes.
  const tmpName = `.dos-law-tmp-${process.pid}-${randomBytes(6).toString("hex")}`;
  const tmpPath = join(dir, tmpName);
  const flags =
    fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | O_NOFOLLOW;
  let fd;
  try {
    fd = openSync(tmpPath, flags, mode !== null ? mode & 0o777 : 0o644);
    writeFileSync(fd, content, "utf8");
    if (mode !== null) {
      // Bypass process umask when preserving an existing note's permissions (e.g., 0664 in shared vaults).
      fchmodSync(fd, mode & 0o777);
    }
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(tmpPath, absPath);
  } catch (err) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close error on cleanup path.
      }
    }
    try {
      unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error if temp file was not created or already renamed.
    }
    throw err;
  }
}

function validateReportTarget(vaultRoot, writeReportPath) {
  const resolved = resolveSafeVaultPath(vaultRoot, writeReportPath, { mustExist: false });
  if (extname(resolved.relPath).toLowerCase() !== ".md") {
    throw new Error(
      `Invalid --report path "${writeReportPath}": vault report must be a .md Markdown file`
    );
  }
  const segments = resolved.relPath.split("/");
  for (const seg of segments) {
    if (DEFAULT_EXCLUDE_DIRS.has(seg)) {
      throw new Error(
        `Invalid --report path "${writeReportPath}": cannot write report inside excluded directory "${seg}"`
      );
    }
  }
  let existingLstat = null;
  try {
    existingLstat = lstatSync(resolved.absPath);
  } catch {
    existingLstat = null;
  }
  if (existingLstat) {
    if (existingLstat.isSymbolicLink()) {
      throw new Error(`Refusing to overwrite symlink at --report path "${writeReportPath}"`);
    }
    if (!existingLstat.isFile()) {
      throw new Error(`Invalid --report path "${writeReportPath}": target exists and is not a file`);
    }
    const existingText = readFileBytesNoFollow(resolved.absPath).toString("utf8");
    if (!existingText.includes(VAULT_REPORT_MARKER)) {
      throw new Error(
        `Refusing to overwrite existing user note at "${writeReportPath}" (missing generated-report marker "${VAULT_REPORT_MARKER}")`
      );
    }
  }
  return resolved;
}

function writeVaultNoteSafe(vaultRoot, absPath, relPath, expectedOriginalBytes, updatedContent) {
  const lstat = lstatSync(absPath);
  if (lstat.isSymbolicLink()) {
    throw new Error(`Refusing to write through symlink: "${relPath}"`);
  }
  const realTarget = realpathSync(absPath);
  if (!isWithinVaultRoot(vaultRoot, realTarget) || realTarget === vaultRoot) {
    throw new Error(`Refusing to write outside vault root: "${relPath}"`);
  }
  const currentBytes = readFileBytesNoFollow(realTarget);
  if (Buffer.compare(currentBytes, expectedOriginalBytes) !== 0) {
    throw new Error(
      `Refusing to overwrite "${relPath}": file was modified concurrently during audit.`
    );
  }
  writeFileAtomicNoFollow(realTarget, updatedContent, { mode: lstat.mode });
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

  const vaultRoot = assertSafeVaultRoot(vaultDir);
  const validatedReportTarget = writeReportPath
    ? validateReportTarget(vaultRoot, writeReportPath)
    : null;

  const scan = scanVault(vaultRoot, { includePaths });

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
    if (
      (validatedReportTarget && noteFile.relPath === validatedReportTarget.relPath) ||
      noteFile.content.includes(VAULT_REPORT_MARKER)
    ) {
      continue;
    }

    let audited;
    try {
      audited = await auditMarkdownNote({
        relPath: noteFile.relPath,
        content: noteFile.content,
        asOfDate: effectiveDate,
        offline,
        dosClient,
        secretsToRedact,
        now,
      });
    } catch (err) {
      const safeMsg = redactSecrets(err?.message || String(err), secretsToRedact);
      allErrors.push({ relPath: noteFile.relPath, key: "note:audit", message: safeMsg });
      notes.push({
        relPath: noteFile.relPath,
        status: "action_required",
        summary: summarizeCitations([], 1),
        citations: [],
        calloutMarkdown: "",
        changed: false,
        written: false,
        contentHash: null,
        error: safeMsg,
      });
      continue;
    }

    // Never overwrite notes when live verification failed (e.g., 401/429/500 outage).
    let written = false;
    if (writeNotes && !effectiveDryRun && audited.changed && audited.errors.length === 0) {
      try {
        writeVaultNoteSafe(
          scan.vaultRoot,
          noteFile.absPath,
          noteFile.relPath,
          noteFile.rawBytes,
          audited.updatedMarkdown
        );
        written = true;
        notesUpdated += 1;
      } catch (err) {
        const safeMsg = redactSecrets(err?.message || String(err), secretsToRedact);
        audited.errors.push({ relPath: noteFile.relPath, key: "note:write", message: safeMsg });
        audited.summary.errors += 1;
        audited.status = "action_required";
      }
    }

    allErrors.push(...audited.errors);
    notes.push({
      relPath: audited.relPath,
      status: audited.status,
      summary: audited.summary,
      // When the note was written, expose exact post-write line numbers so the vault dashboard matches disk.
      citations: written ? audited.writtenCitations : audited.citations,
      calloutMarkdown: audited.calloutMarkdown,
      changed: audited.changed,
      written,
      contentHash: audited.contentHash,
    });
  }

  const counts = {
    notesScanned: notes.length,
    notesWithIssues: notes.filter((n) => n.status !== "clean" && n.status !== "unverified").length,
    notesUpdated,
    skippedOversized: scan.skippedOversized.length,
    skippedInvalidEncoding: scan.skippedInvalidEncoding.length,
    skippedUnreadable: scan.skippedUnreadable.length,
    totalCitations: notes.reduce((acc, n) => acc + n.summary.total, 0),
    valid: notes.reduce((acc, n) => acc + n.summary.valid, 0),
    unverified: notes.reduce((acc, n) => acc + (n.summary.unverified ?? 0), 0),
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
    skippedInvalidEncoding: scan.skippedInvalidEncoding,
    skippedUnreadable: scan.skippedUnreadable,
    errors: allErrors,
    disclaimer: BILINGUAL_DISCLAIMER,
  };

  const reportMarkdown = renderVaultAuditReport(vaultReport);
  let writtenReportRelPath = null;

  if (validatedReportTarget && !effectiveDryRun) {
    const rechecked = validateReportTarget(scan.vaultRoot, writeReportPath);
    mkdirSync(dirname(rechecked.absPath), { recursive: true });
    writeFileAtomicNoFollow(rechecked.absPath, reportMarkdown);
    writtenReportRelPath = rechecked.relPath;
  }

  return {
    ...vaultReport,
    writtenReportRelPath,
    reportMarkdown,
  };
}
