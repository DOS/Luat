/**
 * Safe Obsidian Markdown vault directory scanner with path-traversal,
 * symlink-escape, symlink-cycle, excluded-directory realpath, file-size,
 * readability, and strict UTF-8 decoding guards.
 *
 * Zero third-party dependencies — Node.js built-ins only.
 *
 * @license Apache-2.0
 */

import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import {
  assertSafeVaultRoot,
  isWithinVaultRoot,
  MAX_NOTE_BYTES,
  resolveSafeVaultPath,
} from "./security.mjs";

export const DEFAULT_EXCLUDE_DIRS = Object.freeze(
  new Set([".obsidian", ".trash", ".git", "node_modules", ".smart-env"])
);

export const DEFAULT_MAX_NOTES = 5000;

const FATAL_UTF8_DECODER = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function hasExcludedSegment(vaultRoot, realTarget, excludeDirs) {
  const rel = relative(vaultRoot, realTarget).replace(/\\/g, "/");
  if (!rel || rel === ".") return false;
  return rel.split("/").some((seg) => excludeDirs.has(seg));
}

/**
 * Recursively discovers and reads strict UTF-8 `.md` notes inside `vaultDir` while blocking
 * `..` path traversal, symlinks resolving outside the vault root, symlinks or paths into
 * excluded directories, symlink cycles, unreadable paths, oversized notes (`> maxNoteBytes`),
 * and non-UTF-8 encodings (e.g., UTF-16 / Windows-1258).
 */
export function scanVault(
  vaultDir,
  {
    includePaths = null,
    excludeDirs = DEFAULT_EXCLUDE_DIRS,
    maxNoteBytes = MAX_NOTE_BYTES,
    maxNotes = DEFAULT_MAX_NOTES,
  } = {}
) {
  const vaultRoot = assertSafeVaultRoot(vaultDir);
  const notes = [];
  const skippedSymlinks = [];
  const skippedOversized = [];
  const skippedInvalidEncoding = [];
  const skippedUnreadable = [];
  const visitedFiles = new Set();

  function readMarkdownFile(absPath, relPath) {
    if (visitedFiles.has(absPath)) return;
    if (hasExcludedSegment(vaultRoot, absPath, excludeDirs)) {
      return;
    }
    if (notes.length >= maxNotes) {
      throw new Error(`Vault note limit exceeded (max ${maxNotes} Markdown notes)`);
    }
    let st;
    try {
      st = statSync(absPath);
    } catch (err) {
      skippedUnreadable.push({ relPath, reason: err?.code || "stat_failed" });
      return;
    }
    if (!st.isFile()) return;
    if (st.size > maxNoteBytes) {
      skippedOversized.push({ relPath, bytes: st.size, maxNoteBytes });
      return;
    }
    let rawBytes;
    try {
      rawBytes = readFileSync(absPath);
    } catch (err) {
      skippedUnreadable.push({ relPath, reason: err?.code || "read_failed" });
      return;
    }
    let content;
    try {
      content = FATAL_UTF8_DECODER.decode(rawBytes);
    } catch {
      skippedInvalidEncoding.push({ relPath, reason: "invalid_utf8" });
      return;
    }
    visitedFiles.add(absPath);
    notes.push({ absPath, relPath, content, rawBytes, bytes: st.size });
  }

  function walkDir(currentDir, currentRelPosix, ancestorRealDirs) {
    let realDir;
    try {
      realDir = realpathSync(currentDir);
    } catch (err) {
      skippedUnreadable.push({
        relPath: currentRelPosix || ".",
        reason: err?.code || "realpath_failed",
      });
      return;
    }

    if (!isWithinVaultRoot(vaultRoot, realDir)) {
      skippedSymlinks.push({ relPath: currentRelPosix || ".", reason: "escapes_vault_root" });
      return;
    }
    if (hasExcludedSegment(vaultRoot, realDir, excludeDirs)) {
      return;
    }
    if (ancestorRealDirs.has(realDir)) {
      skippedSymlinks.push({ relPath: currentRelPosix || ".", reason: "symlink_cycle" });
      return;
    }

    const nextAncestors = new Set(ancestorRealDirs);
    nextAncestors.add(realDir);

    let entries;
    try {
      entries = readdirSync(currentDir, { withFileTypes: true });
    } catch (err) {
      skippedUnreadable.push({
        relPath: currentRelPosix || ".",
        reason: err?.code || "readdir_failed",
      });
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (excludeDirs.has(entry.name)) {
        continue;
      }
      const childAbs = join(currentDir, entry.name);
      const childRel = currentRelPosix ? `${currentRelPosix}/${entry.name}` : entry.name;

      let lstat;
      try {
        lstat = lstatSync(childAbs);
      } catch (err) {
        skippedUnreadable.push({ relPath: childRel, reason: err?.code || "lstat_failed" });
        continue;
      }

      let realTarget;
      let targetStat;
      try {
        realTarget = realpathSync(childAbs);
        targetStat = statSync(realTarget);
      } catch (err) {
        if (lstat.isSymbolicLink()) {
          skippedSymlinks.push({ relPath: childRel, reason: "broken_symlink" });
        } else {
          skippedUnreadable.push({ relPath: childRel, reason: err?.code || "stat_failed" });
        }
        continue;
      }

      if (!isWithinVaultRoot(vaultRoot, realTarget)) {
        skippedSymlinks.push({ relPath: childRel, reason: "escapes_vault_root" });
        continue;
      }
      if (hasExcludedSegment(vaultRoot, realTarget, excludeDirs)) {
        continue;
      }

      if (targetStat.isDirectory()) {
        walkDir(childAbs, childRel, nextAncestors);
      } else if (
        targetStat.isFile() &&
        (lstat.isFile() || lstat.isSymbolicLink()) &&
        extname(entry.name).toLowerCase() === ".md"
      ) {
        readMarkdownFile(realTarget, childRel);
      }
    }
  }

  if (Array.isArray(includePaths) && includePaths.length > 0) {
    for (const rawPath of includePaths) {
      const resolved = resolveSafeVaultPath(vaultRoot, rawPath, { mustExist: true });
      if (hasExcludedSegment(vaultRoot, resolved.absPath, excludeDirs)) {
        throw new Error(
          `Explicit --path "${rawPath}" lies inside an excluded vault directory`
        );
      }
      const st = statSync(resolved.absPath);
      if (st.isDirectory()) {
        walkDir(resolved.absPath, resolved.relPath, new Set());
      } else if (st.isFile() && extname(resolved.relPath).toLowerCase() === ".md") {
        readMarkdownFile(resolved.absPath, resolved.relPath);
      } else {
        throw new Error(
          `Explicit --path "${rawPath}" must be a directory or a .md Markdown note`
        );
      }
    }
  } else {
    walkDir(vaultRoot, "", new Set());
  }

  notes.sort((a, b) => a.relPath.localeCompare(b.relPath));

  return {
    vaultRoot,
    notes,
    skippedSymlinks,
    skippedOversized,
    skippedInvalidEncoding,
    skippedUnreadable,
  };
}
