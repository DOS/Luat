#!/usr/bin/env node
/**
 * Deterministically mirrors canonical English GitBook markdown pages from
 * `docs/` into `docs/en/` for GitBook Site Git Sync (`docs/gitbook-docs.yaml`).
 *
 * Usage:
 *   node scripts/sync-gitbook-docs.mjs --write
 *   node scripts/sync-gitbook-docs.mjs --check
 */

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const DOCS_DIR = join(REPO_ROOT, "docs");
const EN_DIR = join(DOCS_DIR, "en");

const EXCLUDED_TOP_DIRS = new Set(["vi", "en", "docs"]);
const EXCLUDED_TOP_FILES = new Set([
  "openapi-v1.yaml",
  "product-owner-config.md",
  "gitbook-docs.yaml",
  ".gitbook.yaml",
]);

/**
 * Collect canonical English markdown files under `docs/`, returning sorted
 * POSIX-style relative paths (e.g. `README.md`, `luat-app/search-and-effectiveness.md`).
 */
export function collectCanonicalEnglishFiles(docsDir = DOCS_DIR) {
  const results = [];

  function walk(absDir, relPrefix) {
    const entries = readdirSync(absDir).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const entry of entries) {
      if (entry.startsWith(".")) continue;
      const isTopLevel = relPrefix === "";
      const relPath = isTopLevel ? entry : posix.join(relPrefix, entry);
      const absPath = join(absDir, entry);
      const st = statSync(absPath);

      if (st.isDirectory()) {
        if (isTopLevel && EXCLUDED_TOP_DIRS.has(entry)) continue;
        walk(absPath, relPath);
      } else if (st.isFile()) {
        if (isTopLevel && EXCLUDED_TOP_FILES.has(entry)) continue;
        if (entry === "product-owner-config.md") continue;
        if (!entry.endsWith(".md")) continue;
        results.push(relPath);
      }
    }
  }

  walk(docsDir, "");
  return results;
}

/**
 * Collect all existing files under `targetDir`, returning sorted POSIX-style
 * relative paths.
 */
export function collectAllFiles(targetDir) {
  if (!existsSync(targetDir)) return [];
  const results = [];

  function walk(absDir, relPrefix) {
    const entries = readdirSync(absDir).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const entry of entries) {
      const relPath = relPrefix === "" ? entry : posix.join(relPrefix, entry);
      const absPath = join(absDir, entry);
      const st = lstatSync(absPath);
      if (st.isDirectory()) {
        walk(absPath, relPath);
      } else if (st.isFile() || st.isSymbolicLink()) {
        results.push(relPath);
      }
    }
  }

  walk(targetDir, "");
  return results;
}

function pruneEmptyDirs(dir, rootDir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (lstatSync(full).isDirectory()) {
      pruneEmptyDirs(full, rootDir);
    }
  }
  if (dir !== rootDir && readdirSync(dir).length === 0) {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function diffGitbookEnglishMirror(docsDir = DOCS_DIR, enDir = EN_DIR) {
  const canonical = collectCanonicalEnglishFiles(docsDir);
  const canonicalSet = new Set(canonical);
  const existing = collectAllFiles(enDir);

  const missing = [];
  const drifted = [];
  const extra = [];

  for (const relPath of canonical) {
    const srcPath = join(docsDir, ...relPath.split("/"));
    const dstPath = join(enDir, ...relPath.split("/"));
    if (!existsSync(dstPath)) {
      missing.push(relPath);
      continue;
    }
    const srcBuf = readFileSync(srcPath);
    const dstBuf = readFileSync(dstPath);
    if (!srcBuf.equals(dstBuf)) {
      drifted.push(relPath);
    }
  }

  for (const relPath of existing) {
    if (!canonicalSet.has(relPath)) {
      extra.push(relPath);
    }
  }

  return { canonical, missing, drifted, extra };
}

export function syncGitbookEnglishMirror(docsDir = DOCS_DIR, enDir = EN_DIR) {
  const { canonical, missing, drifted, extra } = diffGitbookEnglishMirror(docsDir, enDir);
  mkdirSync(enDir, { recursive: true });

  for (const relPath of [...missing, ...drifted]) {
    const srcPath = join(docsDir, ...relPath.split("/"));
    const dstPath = join(enDir, ...relPath.split("/"));
    mkdirSync(dirname(dstPath), { recursive: true });
    writeFileSync(dstPath, readFileSync(srcPath));
  }

  for (const relPath of extra) {
    const dstPath = join(enDir, ...relPath.split("/"));
    rmSync(dstPath, { force: true });
  }

  pruneEmptyDirs(enDir, enDir);

  return {
    total: canonical.length,
    created: missing.length,
    updated: drifted.length,
    pruned: extra.length,
  };
}

function main() {
  const args = process.argv.slice(2);
  const isWrite = args.includes("--write");
  const isCheck = args.includes("--check");
  const unknown = args.filter((a) => a !== "--write" && a !== "--check");

  if (unknown.length > 0 || (isWrite && isCheck) || (!isWrite && !isCheck)) {
    console.error("Usage: node scripts/sync-gitbook-docs.mjs <--write|--check>");
    process.exit(2);
  }

  if (isWrite) {
    const stats = syncGitbookEnglishMirror();
    console.log(
      `Synced docs/en/ (${stats.total} files: ${stats.created} created, ${stats.updated} updated, ${stats.pruned} pruned).`
    );
    return;
  }

  const { canonical, missing, drifted, extra } = diffGitbookEnglishMirror();
  if (missing.length === 0 && drifted.length === 0 && extra.length === 0) {
    console.log(`OK: docs/en/ matches canonical docs/ (${canonical.length} files, 0 drift).`);
    return;
  }

  console.error("ERROR: docs/en/ is out of sync with canonical docs/. Run `node scripts/sync-gitbook-docs.mjs --write`.");
  for (const f of missing) console.error(`  missing: docs/en/${f}`);
  for (const f of drifted) console.error(`  drifted: docs/en/${f}`);
  for (const f of extra) console.error(`  extra:   docs/en/${f}`);
  process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
