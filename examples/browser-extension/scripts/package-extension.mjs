#!/usr/bin/env node
/**
 * Zero-dependency Chrome Web Store & Microsoft Edge Add-ons packaging script
 * for `examples/browser-extension/`.
 *
 * Supports:
 *   --dry-run       Print JSON manifest of included/excluded files without writing.
 *   --out <dir>     Stage a clean extension bundle into <dir> ready for ZIP packaging.
 *   --dir <extDir>  Override source extension directory (default: examples/browser-extension).
 *   --strict        Require manifest.json, icons/, src/, sidepanel/, and options/ to exist.
 *   --force         Allow replacing an existing non-empty --out directory.
 *   --help, -h      Show CLI usage.
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, isAbsolute, join, parse, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const DEFAULT_EXT_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  ".."
);

export const ANY_DEPTH_EXCLUDED_DIRS = new Set([
  ".git",
  "node_modules",
]);

export const ROOT_EXCLUDED_DIRS = new Set([
  "test",
  "tests",
  "__tests__",
  "scripts",
  "dist",
  "store-assets",
]);

export const EXCLUDED_DIRS = new Set([
  ...ANY_DEPTH_EXCLUDED_DIRS,
  ...ROOT_EXCLUDED_DIRS,
]);

export const EXCLUDED_FILES = new Set([
  ".env",
  "CHROMEWEBSTORE.md",
  "README.md",
  "README.vi.md",
  "package.json",
  "package-lock.json",
  ".DS_Store",
  "Thumbs.db",
  "CHANGELOG.md",
]);

export const EXCLUDED_FILE_PATTERNS = [
  /^\.env\..+$/i,
  /\.test\.m?js$/i,
  /\.spec\.m?js$/i,
  /\.map$/i,
  /\.zip$/i,
  /\.sh$/i,
];

export const STRICT_REQUIRED_FILES = ["manifest.json"];
export const STRICT_REQUIRED_DIRS = ["icons", "src", "sidepanel", "options"];

export function isExcludedDirectoryName(name, depth = 0) {
  if (ANY_DEPTH_EXCLUDED_DIRS.has(name)) return true;
  if (depth === 0 && ROOT_EXCLUDED_DIRS.has(name)) return true;
  return false;
}

export function isExcludedFileName(name) {
  if (EXCLUDED_FILES.has(name)) return true;
  return EXCLUDED_FILE_PATTERNS.some((pattern) => pattern.test(name));
}

export function isExcludedRelativePath(relPosixPath) {
  const normalized = String(relPosixPath).replace(/\\/g, "/").replace(/\/+$/, "");
  if (!normalized) return true;
  const segments = normalized.split("/");
  for (let i = 0; i < segments.length - 1; i += 1) {
    if (isExcludedDirectoryName(segments[i], i)) return true;
  }
  const leaf = segments[segments.length - 1];
  const leafDepth = segments.length - 1;
  return isExcludedDirectoryName(leaf, leafDepth) || isExcludedFileName(leaf);
}

function isSubpath(parentDir, candidateDir) {
  const rel = relative(parentDir, candidateDir).replace(/\\/g, "/");
  return Boolean(rel) && !isAbsolute(rel) && rel !== ".." && !rel.startsWith("../");
}

/**
 * Walk `extDir` and classify files/directories into store-included vs. excluded.
 * Returns deterministic sorted POSIX relative paths.
 */
export function collectExtensionPackageFiles(extDir = DEFAULT_EXT_DIR) {
  const resolvedExtDir = resolve(extDir);
  if (!existsSync(resolvedExtDir) || !statSync(resolvedExtDir).isDirectory()) {
    throw new Error(`Extension directory does not exist or is not a directory: ${resolvedExtDir}`);
  }

  const included = [];
  const excluded = [];
  const warnings = [];

  function walk(currentDir, depth = 0) {
    const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0
    );

    for (const entry of entries) {
      const fullPath = join(currentDir, entry.name);
      const relPosix = relative(resolvedExtDir, fullPath).replace(/\\/g, "/");

      if (entry.isSymbolicLink()) {
        excluded.push(relPosix);
        warnings.push(`Excluded symbolic link: ${relPosix}`);
        continue;
      }

      if (entry.isDirectory()) {
        if (isExcludedDirectoryName(entry.name, depth)) {
          excluded.push(`${relPosix}/`);
          continue;
        }
        walk(fullPath, depth + 1);
        continue;
      }

      if (entry.isFile()) {
        if (isExcludedFileName(entry.name)) {
          excluded.push(relPosix);
          continue;
        }
        if (isExcludedRelativePath(relPosix)) {
          excluded.push(relPosix);
          continue;
        }
        included.push(relPosix);
      }
    }
  }

  walk(resolvedExtDir, 0);

  included.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  excluded.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  return {
    extDir: resolvedExtDir,
    included,
    excluded,
    warnings,
  };
}

export function validateStrictPackageContents(included) {
  const missing = [];
  const includedSet = new Set(included);

  for (const requiredFile of STRICT_REQUIRED_FILES) {
    if (!includedSet.has(requiredFile)) {
      missing.push(requiredFile);
    }
  }

  for (const requiredDir of STRICT_REQUIRED_DIRS) {
    const prefix = `${requiredDir}/`;
    const hasEntry = included.some((relPath) => relPath.startsWith(prefix));
    if (!hasEntry) {
      missing.push(prefix);
    }
  }

  return {
    ok: missing.length === 0,
    missing,
  };
}

export function stageExtensionPackage(extDir, outDir, options = {}) {
  const { strict = false, force = false } = options;
  const resolvedExtDir = resolve(extDir);
  const resolvedOutDir = resolve(outDir);

  if (resolvedOutDir === parse(resolvedOutDir).root) {
    throw new Error("Output directory (--out) must not be the filesystem root.");
  }

  if (resolvedOutDir === resolvedExtDir) {
    throw new Error("Output directory (--out) must not be the same as the source extension directory.");
  }

  if (isSubpath(resolvedExtDir, resolvedOutDir)) {
    const relOutFromExt = relative(resolvedExtDir, resolvedOutDir).replace(/\\/g, "/");
    const firstSegment = relOutFromExt.split("/")[0];
    if (firstSegment !== "dist") {
      throw new Error(
        `Output directory (${resolvedOutDir}) is inside source directory under disallowed path '${firstSegment}/'. Use an external path or dist/.`
      );
    }
  }

  if (isSubpath(resolvedOutDir, resolvedExtDir)) {
    throw new Error("Output directory (--out) must not be a parent of the source extension directory.");
  }

  const manifest = collectExtensionPackageFiles(resolvedExtDir);

  if (strict) {
    const strictCheck = validateStrictPackageContents(manifest.included);
    if (!strictCheck.ok) {
      throw new Error(
        `Strict package validation failed; missing required runtime entries: ${strictCheck.missing.join(", ")}`
      );
    }
  }

  if (existsSync(resolvedOutDir)) {
    if (!statSync(resolvedOutDir).isDirectory()) {
      throw new Error(`Output path exists and is not a directory: ${resolvedOutDir}`);
    }
    const existingEntries = readdirSync(resolvedOutDir);
    if (existingEntries.length > 0 && !force) {
      throw new Error(
        `Output directory is not empty: ${resolvedOutDir}. Choose an empty directory or pass --force to replace it.`
      );
    }
    if (existingEntries.length > 0 && force) {
      rmSync(resolvedOutDir, { recursive: true, force: true });
    }
  }

  mkdirSync(resolvedOutDir, { recursive: true });
  for (const relPosix of manifest.included) {
    const srcPath = join(resolvedExtDir, relPosix);
    const dstPath = join(resolvedOutDir, relPosix);
    mkdirSync(dirname(dstPath), { recursive: true });
    copyFileSync(srcPath, dstPath);
  }

  return {
    extDir: resolvedExtDir,
    outDir: resolvedOutDir,
    included: manifest.included,
    excluded: manifest.excluded,
    warnings: manifest.warnings,
    copiedCount: manifest.included.length,
  };
}

function parseCliArgs(argv) {
  const args = {
    dryRun: false,
    outDir: null,
    extDir: DEFAULT_EXT_DIR,
    strict: false,
    force: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--dry-run") {
      args.dryRun = true;
    } else if (token === "--strict") {
      args.strict = true;
    } else if (token === "--force") {
      args.force = true;
    } else if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--out") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--out requires a target directory path.");
      }
      args.outDir = next;
      i += 1;
    } else if (token === "--dir") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--dir requires a source directory path.");
      }
      args.extDir = next;
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }

  if (!args.outDir) {
    args.dryRun = true;
  }

  return args;
}

function printUsage() {
  process.stdout.write(
    [
      "Usage: node scripts/package-extension.mjs [--dry-run] [--out <dir>] [--dir <extDir>] [--strict] [--force]",
      "",
      "Options:",
      "  --dry-run       Print JSON manifest of included/excluded files (default if --out omitted)",
      "  --out <dir>     Stage clean extension bundle into <dir> for ZIP packaging",
      "  --dir <extDir>  Source extension directory (default: examples/browser-extension)",
      "  --strict        Fail unless manifest.json, icons/, src/, sidepanel/, and options/ are present",
      "  --force         Allow replacing an existing non-empty --out directory",
      "  --help, -h      Show this help message",
      "",
    ].join("\n")
  );
}

function main() {
  let cli;
  try {
    cli = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exit(1);
  }

  if (cli.help) {
    printUsage();
    return;
  }

  try {
    if (cli.dryRun) {
      const manifest = collectExtensionPackageFiles(cli.extDir);
      const strictCheck = cli.strict
        ? validateStrictPackageContents(manifest.included)
        : { ok: true, missing: [] };

      if (cli.strict && !strictCheck.ok) {
        process.stderr.write(
          `Error: Strict package validation failed; missing required runtime entries: ${strictCheck.missing.join(", ")}\n`
        );
        process.exit(1);
      }

      const payload = {
        mode: "dry-run",
        strict: cli.strict,
        extDir: manifest.extDir,
        ...(cli.outDir ? { outDir: resolve(cli.outDir) } : {}),
        includedCount: manifest.included.length,
        excludedCount: manifest.excluded.length,
        included: manifest.included,
        excluded: manifest.excluded,
        warnings: manifest.warnings,
        valid: true,
      };
      process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
      return;
    }

    const staged = stageExtensionPackage(cli.extDir, cli.outDir, {
      strict: cli.strict,
      force: cli.force,
    });
    const payload = {
      mode: "stage",
      strict: cli.strict,
      extDir: staged.extDir,
      outDir: staged.outDir,
      copiedCount: staged.copiedCount,
      includedCount: staged.included.length,
      excludedCount: staged.excluded.length,
      included: staged.included,
      excluded: staged.excluded,
      warnings: staged.warnings,
      valid: true,
    };
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exit(1);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main();
}
