/**
 * Node.js security controls combining runtime-agnostic URL/SSRF/input validators
 * (`./core-security.mjs`) with strict filesystem path-traversal and symlink-escape
 * guards (including dangling symlink rejection) for vault directories.
 *
 * Zero third-party runtime dependencies — Node.js built-ins only.
 *
 * @license Apache-2.0
 */

import { existsSync, lstatSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { ASCII_CONTROL_RE } from "./core-security.mjs";

export * from "./core-security.mjs";

function lstatOrNull(targetPath) {
  try {
    return lstatSync(targetPath);
  } catch {
    return null;
  }
}

/**
 * Returns true if `targetPath` lies within `vaultRoot` (or equals it).
 */
export function isWithinVaultRoot(vaultRoot, targetPath) {
  const rel = relative(vaultRoot, targetPath);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * Validates that `vaultDir` exists, is a directory, and returns its canonical realpath.
 */
export function assertSafeVaultRoot(vaultDir) {
  if (typeof vaultDir !== "string" || !vaultDir.trim() || vaultDir.includes("\0")) {
    throw new Error("Vault directory path must be a non-empty path without NUL bytes");
  }
  const abs = resolve(vaultDir);
  if (!existsSync(abs)) {
    throw new Error(`Vault directory does not exist: "${vaultDir}"`);
  }
  const realRoot = realpathSync(abs);
  const st = statSync(realRoot);
  if (!st.isDirectory()) {
    throw new Error(`Vault path is not a directory: "${vaultDir}"`);
  }
  return realRoot;
}

/**
 * Resolves a relative note/report path strictly inside `vaultRoot`, blocking:
 * - NUL bytes and ASCII control characters
 * - `..` path traversal segments
 * - absolute paths outside the vault
 * - existing symlinks, dangling symlinks, and symlinked parent directories resolving
 *   outside `vaultRoot` (inspected segment-by-segment with `lstatSync`)
 */
export function resolveSafeVaultPath(vaultRoot, rawRelPath, { mustExist = false } = {}) {
  if (typeof rawRelPath !== "string" || !rawRelPath.trim()) {
    throw new Error("Vault path must be a non-empty string");
  }
  if (rawRelPath.includes("\0") || ASCII_CONTROL_RE.test(rawRelPath)) {
    throw new Error(`Invalid vault path "${rawRelPath.slice(0, 64)}": control/NUL bytes disallowed`);
  }
  const posixRaw = rawRelPath.replace(/\\/g, "/");
  if (posixRaw.split("/").includes("..")) {
    throw new Error(`Path traversal blocked for "${rawRelPath}": '..' segments are disallowed`);
  }

  const realVaultRoot = realpathSync(resolve(vaultRoot));
  let candidateAbs;
  if (isAbsolute(rawRelPath) || posixRaw.startsWith("/") || /^[A-Za-z]:/.test(rawRelPath)) {
    candidateAbs = resolve(rawRelPath);
  } else {
    candidateAbs = resolve(realVaultRoot, rawRelPath);
  }

  if (!isWithinVaultRoot(realVaultRoot, candidateAbs) || candidateAbs === realVaultRoot) {
    throw new Error(`Path traversal blocked for "${rawRelPath}": resolves outside vault root`);
  }

  const relFromRoot = relative(realVaultRoot, candidateAbs).replace(/\\/g, "/");
  const segments = relFromRoot.split("/").filter(Boolean);

  // Walk segment-by-segment with `lstatSync` so dangling symlinks at any level are caught immediately.
  let cursor = realVaultRoot;
  for (let i = 0; i < segments.length; i += 1) {
    cursor = join(cursor, segments[i]);
    const isFinal = i === segments.length - 1;
    const lst = lstatOrNull(cursor);

    if (!lst) {
      if (mustExist) {
        throw new Error(`Vault note not found: "${rawRelPath}"`);
      }
      // Remaining segments do not exist yet; current ancestor is already verified inside realVaultRoot.
      const remaining = segments.slice(i);
      const safeAbs = join(realpathSync(resolve(cursor, "..")), ...remaining);
      if (!isWithinVaultRoot(realVaultRoot, safeAbs) || safeAbs === realVaultRoot) {
        throw new Error(
          `Symlink/path traversal blocked for "${rawRelPath}": resolves outside vault root`
        );
      }
      return {
        absPath: safeAbs,
        relPath: relative(realVaultRoot, safeAbs).replace(/\\/g, "/"),
      };
    }

    if (lst.isSymbolicLink()) {
      if (!mustExist && isFinal) {
        throw new Error(`Refusing to write through symlink inside vault: "${rawRelPath}"`);
      }
      let realTarget;
      try {
        realTarget = realpathSync(cursor);
      } catch {
        throw new Error(
          `Dangling symlink escape blocked for "${rawRelPath}": target does not exist`
        );
      }
      if (!isWithinVaultRoot(realVaultRoot, realTarget) || realTarget === realVaultRoot) {
        throw new Error(
          `Symlink escape blocked for "${rawRelPath}": target resolves outside vault root`
        );
      }
      if (!mustExist) {
        // Even for an intermediate symlink dir inside the vault, refuse writing through symlinks.
        throw new Error(`Refusing to write through symlinked directory inside vault: "${rawRelPath}"`);
      }
      cursor = realTarget;
    }
  }

  const finalReal = realpathSync(cursor);
  if (!isWithinVaultRoot(realVaultRoot, finalReal) || finalReal === realVaultRoot) {
    throw new Error(
      `Symlink escape blocked for "${rawRelPath}": target resolves outside vault root`
    );
  }

  return {
    absPath: finalReal,
    relPath: relFromRoot,
  };
}
