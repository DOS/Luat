/**
 * Safe Obsidian Markdown vault directory scanner with path-traversal,
 * symlink-escape, symlink-cycle, and file-size guards.
 *
 * Zero third-party dependencies — Node.js built-ins only.
 *
 * @license Apache-2.0
 */

import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, join } from "node:path";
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

/**
 * Recursively discovers and reads `.md` notes inside `vaultDir` while blocking
 * `..` path traversal, symlinks resolving outside the vault root, symlink cycles,
 * and oversized notes (`> maxNoteBytes`).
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
  const visitedFiles = new Set();

  function readMarkdownFile(absPath, relPath) {
    if (visitedFiles.has(absPath)) return;
    if (notes.length >= maxNotes) {
      throw new Error(`Vault note limit exceeded (max ${maxNotes} Markdown notes)`);
    }
    const st = statSync(absPath);
    if (!st.isFile()) return;
    if (st.size > maxNoteBytes) {
      skippedOversized.push({ relPath, bytes: st.size, maxNoteBytes });
      return;
    }
    const content = readFileSync(absPath, "utf8");
    visitedFiles.add(absPath);
    notes.push({ absPath, relPath, content, bytes: st.size });
  }

  function walkDir(currentDir, currentRelPosix, ancestorRealDirs) {
    let realDir;
    try {
      realDir = realpathSync(currentDir);
    } catch {
      return;
    }

    if (!isWithinVaultRoot(vaultRoot, realDir)) {
      skippedSymlinks.push({ relPath: currentRelPosix || ".", reason: "escapes_vault_root" });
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
    } catch {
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
      } catch {
        continue;
      }

      let realTarget;
      let targetStat;
      try {
        realTarget = realpathSync(childAbs);
        targetStat = statSync(realTarget);
      } catch {
        if (lstat.isSymbolicLink()) {
          skippedSymlinks.push({ relPath: childRel, reason: "broken_symlink" });
        }
        continue;
      }

      if (!isWithinVaultRoot(vaultRoot, realTarget)) {
        skippedSymlinks.push({ relPath: childRel, reason: "escapes_vault_root" });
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
      const st = statSync(resolved.absPath);
      if (st.isDirectory()) {
        walkDir(resolved.absPath, resolved.relPath, new Set());
      } else if (st.isFile() && extname(resolved.relPath).toLowerCase() === ".md") {
        readMarkdownFile(resolved.absPath, resolved.relPath);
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
  };
}
