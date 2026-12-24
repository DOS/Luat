#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, posix, relative, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DVCQG_SOURCE_URL_PREFIX,
  NON_PROFESSIONAL_ADVICE_DISCLAIMER,
  OFFLINE_HS_CODE_FIXTURES,
  OFFLINE_PROCEDURE_FIXTURES,
  assertSafeApiEndpointUrl,
  auditProcedureAndHsCitations,
  findHsCodeCitations,
  findProcedureCitations,
  formatHsCodeDigits,
  isLoopbackHost,
  isSafeHttpsSourceUrl,
  isSsrfBlockedHost,
  isValidDvcqgSourceUrl,
  isValidHsCode,
  isValidTthcProcedureCode,
  normalizeHsCodeInput,
  safeFetchJson,
} from "./procedure-hs-audit.mjs";

export {
  DVCQG_SOURCE_URL_PREFIX,
  NON_PROFESSIONAL_ADVICE_DISCLAIMER,
  OFFLINE_HS_CODE_FIXTURES,
  OFFLINE_PROCEDURE_FIXTURES,
  assertSafeApiEndpointUrl,
  auditProcedureAndHsCitations,
  findHsCodeCitations,
  findProcedureCitations,
  formatHsCodeDigits,
  isLoopbackHost,
  isSafeHttpsSourceUrl,
  isSsrfBlockedHost,
  isValidDvcqgSourceUrl,
  isValidHsCode,
  isValidTthcProcedureCode,
  normalizeHsCodeInput,
  safeFetchJson,
};

export const DEFAULT_BASE_URL = "https://api.dos.ai/v1/law";
const MAX_CLI_OUTPUT_BYTES = 16 * 1024 * 1024;
const MAX_AUDIT_FILE_BYTES = 2 * 1024 * 1024;
const MAX_SUMMARY_ROWS = 100;
const MAX_BRACE_EXPANSIONS = 64;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const GLOB_CHAR_RE = /[*?]/;
const SKIP_WALK_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "dist-test",
  ".venv",
  "__pycache__",
]);
const ALLOWED_ANNOTATION_PROPS = new Set([
  "file",
  "line",
  "endLine",
  "col",
  "endColumn",
  "title",
]);

// Canonical ELI/AKN URI grammar synced with specs/canonical-uri.md and sdks/typescript/src/uri.ts.
const LEGAL_DOC_TYPES = new Set([
  "hp",
  "bl",
  "luat",
  "nq",
  "pl",
  "l",
  "nd",
  "qd",
  "tt",
  "ttlt",
  "ct",
  "vbhn",
  "cv",
  "tb",
  "khac",
]);
const SEGMENT_DEPTH = {
  part: 1,
  app: 1,
  ch: 2,
  sec: 3,
  art: 4,
  cl: 5,
  pt: 6,
};
const URI_YEAR_RE = /^(19\d{2}|20\d{2}|21\d{2})$/;
const URI_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const URI_SEGMENT_RE = /^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const URI_CANDIDATE_RE =
  /vn\/[a-z0-9_-]+\/[0-9]{4}\/[a-z0-9][a-z0-9-]*(?:\/[a-z0-9_-]+)*(?:#[A-Za-z0-9_-]+)?/g;

/**
 * Redacts API keys, Bearer tokens, and webhook secrets from log/summary strings.
 */
export function redactSecrets(text, extraSecrets = []) {
  const literals = Array.from(
    new Set(
      extraSecrets
        .flatMap((v) => (typeof v === "string" && v ? [v, v.trim()] : []))
        .filter((v) => v.length >= 4)
    )
  ).sort((a, b) => b.length - a.length);

  let out = String(text ?? "")
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]")
    .replace(/whsec_[A-Za-z0-9_.-]+/g, "whsec_[REDACTED]");

  for (const secret of literals) {
    out = out.replaceAll(secret, "[REDACTED]");
  }
  return out;
}

/**
 * Escapes GitHub Actions workflow command property values (`%`, CR, LF, `:`, `,`).
 */
export function escapeAnnotationProperty(value) {
  return String(value ?? "")
    .replace(/%/g, "%25")
    .replace(/\r/g, "%0D")
    .replace(/\n/g, "%0A")
    .replace(/:/g, "%3A")
    .replace(/,/g, "%2C");
}

/**
 * Escapes GitHub Actions workflow command message data (`%`, CR, LF).
 */
export function escapeAnnotationData(value) {
  return String(value ?? "")
    .replace(/%/g, "%25")
    .replace(/\r/g, "%0D")
    .replace(/\n/g, "%0A");
}

/**
 * Formats a GitHub Actions workflow command (`::error`, `::warning`, `::notice`).
 */
export function formatAnnotation(level, message, props = {}) {
  const propPairs = [];
  for (const [key, val] of Object.entries(props)) {
    if (!ALLOWED_ANNOTATION_PROPS.has(key) || val === undefined || val === null || val === "") {
      continue;
    }
    propPairs.push(`${key}=${escapeAnnotationProperty(val)}`);
  }
  const propsStr = propPairs.length > 0 ? ` ${propPairs.join(",")}` : "";
  return `::${level}${propsStr}::${escapeAnnotationData(message)}`;
}

function sanitizeSingleLineError(text, extraSecrets = []) {
  return redactSecrets(String(text ?? ""), extraSecrets)
    .replace(/[\r\n]+/g, " ")
    .trim();
}

function isValidIsoDate(raw) {
  if (!ISO_DATE_RE.test(raw)) {
    return false;
  }
  const [yRaw, mRaw, dRaw] = raw.split("-");
  const year = Number(yRaw);
  const month = Number(mRaw);
  const day = Number(dRaw);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Allows HTTPS (excluding private/link-local/metadata SSRF hosts) or local loopback HTTP URLs
 * without embedded credentials.
 */
export function isAllowedEndpointUrl(raw) {
  try {
    assertSafeApiEndpointUrl(raw);
    return true;
  } catch {
    return false;
  }
}

function getInputEnv(env, name) {
  const upperUnderscore = `INPUT_${name.toUpperCase().replace(/-/g, "_")}`;
  const upperHyphen = `INPUT_${name.toUpperCase()}`;
  return env[upperUnderscore] ?? env[upperHyphen];
}

function parseBooleanInput(raw, defaultValue, inputName) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return defaultValue;
  }
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === "true") return true;
  if (normalized === "false") return false;
  throw new Error(
    `Invalid boolean value for '${inputName}': expected "true" or "false", got "${raw}".`
  );
}

/**
 * Parses and validates action inputs from `INPUT_*` environment variables.
 */
export function parseActionInputs(env = process.env) {
  const pathsRaw = getInputEnv(env, "paths") ?? "";
  const asOfDate = (getInputEnv(env, "as-of-date") ?? "").trim();
  const apiKey = (getInputEnv(env, "api-key") ?? "").trim();
  const rawBaseUrl = (getInputEnv(env, "base-url") ?? "").trim() || DEFAULT_BASE_URL;
  const failOnError = parseBooleanInput(
    getInputEnv(env, "fail-on-error"),
    true,
    "fail-on-error"
  );
  const summary = parseBooleanInput(getInputEnv(env, "summary"), true, "summary");
  const requireLive = parseBooleanInput(
    getInputEnv(env, "require-live"),
    false,
    "require-live"
  );
  const auditProcedures = parseBooleanInput(
    getInputEnv(env, "audit-procedures"),
    false,
    "audit-procedures"
  );
  const auditHsCodes = parseBooleanInput(
    getInputEnv(env, "audit-hs-codes"),
    false,
    "audit-hs-codes"
  );

  if (pathsRaw.trim().length === 0) {
    throw new Error("Input 'paths' is required and must contain at least one file or glob.");
  }

  if (asOfDate && !isValidIsoDate(asOfDate)) {
    throw new Error(`Invalid 'as-of-date': expected YYYY-MM-DD, got "${asOfDate}".`);
  }

  if (!isAllowedEndpointUrl(rawBaseUrl)) {
    throw new Error(
      `Invalid 'base-url': must use https:// (non-private/non-metadata host) or local loopback http://127.0.0.1 / http://localhost without embedded credentials.`
    );
  }

  if (requireLive && !apiKey) {
    throw new Error(
      "Input 'require-live' is true, but 'api-key' was not provided. Failing closed without running offline fallback."
    );
  }

  return {
    pathsRaw,
    asOfDate: asOfDate || undefined,
    apiKey: apiKey || undefined,
    baseUrl: rawBaseUrl.replace(/\/+$/, ""),
    failOnError,
    summary,
    requireLive,
    auditProcedures,
    auditHsCodes,
  };
}

/**
 * Splits newline/whitespace-separated path tokens while respecting single/double quotes.
 */
export function splitPathsInput(raw) {
  const tokens = [];
  let current = "";
  let quote = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (quote) {
    throw new Error("Unterminated quote in 'paths' input.");
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

function isWithinWorkspace(workspaceRoot, targetPath) {
  const rel = relative(workspaceRoot, targetPath);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function resolveWithExistingAncestor(targetPath) {
  const missingSegments = [];
  let cursor = resolve(targetPath);
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) {
      return resolve(targetPath);
    }
    missingSegments.unshift(relative(parent, cursor));
    cursor = parent;
  }
  const realBase = realpathSync(cursor);
  return missingSegments.length > 0 ? join(realBase, ...missingSegments) : realBase;
}

function expandBraces(pattern) {
  const match = /\{([^{}]*,[^{}]*)\}/.exec(pattern);
  if (!match) {
    return [pattern];
  }
  const prefix = pattern.slice(0, match.index);
  const suffix = pattern.slice(match.index + match[0].length);
  const options = match[1].split(",");
  const expanded = [];
  for (const option of options) {
    for (const tail of expandBraces(suffix)) {
      expanded.push(`${prefix}${option}${tail}`);
      if (expanded.length > MAX_BRACE_EXPANSIONS) {
        throw new Error(`Brace expansion limit exceeded for pattern "${pattern}".`);
      }
    }
  }
  return expanded;
}

function normalizePosixSegments(posixPath) {
  return posixPath
    .split("/")
    .filter((s) => s.length > 0 && s !== ".")
    .join("/");
}

function globToRegExp(pattern) {
  const normalized = normalizePosixSegments(pattern);
  let regexStr = "^";
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i];
    if (ch === "*") {
      const atSegmentStart = i === 0 || normalized[i - 1] === "/";
      const isDoubleStar = normalized[i + 1] === "*";
      if (isDoubleStar && atSegmentStart) {
        if (normalized[i + 2] === "/") {
          regexStr += "(?:.+/)?";
          i += 3;
          continue;
        }
        if (i + 2 === normalized.length) {
          regexStr += ".*";
          i += 2;
          continue;
        }
      }
      regexStr += "[^/]*";
      i += isDoubleStar ? 2 : 1;
      continue;
    }
    if (ch === "?") {
      regexStr += "[^/]";
      i += 1;
      continue;
    }
    regexStr += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    i += 1;
  }
  regexStr += "$";
  return new RegExp(regexStr);
}

function getStaticDirPrefix(posixPattern) {
  const segments = posixPattern.split("/").filter((s) => s.length > 0 && s !== ".");
  const staticParts = [];
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    if (GLOB_CHAR_RE.test(seg)) {
      break;
    }
    staticParts.push(seg);
  }
  return staticParts.join("/");
}

function walkWorkspaceFiles(startDir, workspaceRoot, explicitAllowDir) {
  const files = [];

  function walk(currentDir, currentRelPosix, ancestorRealDirs) {
    let realDir;
    try {
      realDir = realpathSync(currentDir);
    } catch {
      return;
    }
    if (!isWithinWorkspace(workspaceRoot, realDir) || ancestorRealDirs.has(realDir)) {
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
      if (SKIP_WALK_DIRS.has(entry.name) && !explicitAllowDir.has(entry.name)) {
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
        continue;
      }

      if (!isWithinWorkspace(workspaceRoot, realTarget)) {
        continue;
      }

      if (targetStat.isDirectory()) {
        walk(childAbs, childRel, nextAncestors);
      } else if (targetStat.isFile() && (lstat.isFile() || lstat.isSymbolicLink())) {
        files.push({ absPath: realTarget, relPath: childRel });
      }
    }
  }

  const startRel = relative(workspaceRoot, startDir).replace(/\\/g, "/");
  walk(startDir, startRel, new Set());
  return files;
}

/**
 * Safely resolves workspace-bounded files and globs while blocking `..` traversal
 * and symlinks escaping `workspaceDir`.
 */
export function resolveWorkspacePaths(pathsRaw, workspaceDir) {
  const workspaceRoot = realpathSync(resolve(workspaceDir));
  const tokens = splitPathsInput(pathsRaw);
  if (tokens.length === 0) {
    throw new Error("Input 'paths' must specify at least one file or glob pattern.");
  }

  const resolvedMap = new Map();
  const unmatchedPatterns = [];

  for (const rawToken of tokens) {
    if (!rawToken || rawToken.includes("\0") || rawToken === "-") {
      throw new Error(`Invalid path token "${rawToken}": must be a workspace file or glob.`);
    }

    const posixRaw = rawToken.replace(/\\/g, "/");
    if (posixRaw.split("/").includes("..")) {
      throw new Error(
        `Path traversal blocked for "${rawToken}": '..' segments are disallowed.`
      );
    }

    let workspaceRelToken;
    if (isAbsolute(rawToken) || posixRaw.startsWith("/") || /^[A-Za-z]:/.test(rawToken)) {
      const candidateResolved = resolveWithExistingAncestor(rawToken);
      if (
        !isWithinWorkspace(workspaceRoot, candidateResolved) ||
        candidateResolved === workspaceRoot
      ) {
        throw new Error(
          `Path traversal blocked for "${rawToken}": path resolves outside workspace root.`
        );
      }
      workspaceRelToken = relative(workspaceRoot, candidateResolved).replace(/\\/g, "/");
    } else {
      workspaceRelToken = normalizePosixSegments(posixRaw);
      if (!workspaceRelToken) {
        throw new Error(`Invalid path "${rawToken}": expected a file or glob pattern.`);
      }
    }

    const patterns = expandBraces(workspaceRelToken);
    for (const rawPattern of patterns) {
      const patternPosix = rawPattern.replace(/\\/g, "/");
      if (
        isAbsolute(rawPattern) ||
        patternPosix.startsWith("/") ||
        /^[A-Za-z]:/.test(rawPattern) ||
        patternPosix.split("/").includes("..")
      ) {
        throw new Error(`Path traversal blocked for "${rawToken}".`);
      }

      const pattern = normalizePosixSegments(patternPosix);
      if (!pattern) {
        throw new Error(`Invalid path "${rawToken}": expected a file or glob pattern.`);
      }

      if (!GLOB_CHAR_RE.test(pattern)) {
        const candidateAbs = resolve(workspaceRoot, pattern);
        if (!isWithinWorkspace(workspaceRoot, candidateAbs) || candidateAbs === workspaceRoot) {
          throw new Error(
            `Path traversal blocked for "${rawToken}": path resolves outside workspace root.`
          );
        }
        if (!existsSync(candidateAbs)) {
          throw new Error(`File not found in workspace: "${rawToken}".`);
        }
        const realTarget = realpathSync(candidateAbs);
        if (!isWithinWorkspace(workspaceRoot, realTarget) || realTarget === workspaceRoot) {
          throw new Error(
            `Path traversal blocked for "${rawToken}": symlink resolves outside workspace root.`
          );
        }
        const targetStat = statSync(realTarget);
        if (!targetStat.isFile()) {
          throw new Error(
            `Path "${rawToken}" is not a file; specify a file path or glob pattern (e.g. "${pattern}/**/*.md").`
          );
        }
        const cleanRel = relative(workspaceRoot, candidateAbs).replace(/\\/g, "/");
        if (!resolvedMap.has(cleanRel)) {
          resolvedMap.set(cleanRel, { absPath: realTarget, relPath: cleanRel });
        }
        continue;
      }

      const staticPrefix = getStaticDirPrefix(pattern);
      const startDir = staticPrefix ? resolve(workspaceRoot, staticPrefix) : workspaceRoot;
      if (!isWithinWorkspace(workspaceRoot, startDir)) {
        throw new Error(
          `Path traversal blocked for "${rawToken}": glob base resolves outside workspace root.`
        );
      }
      if (!existsSync(startDir)) {
        unmatchedPatterns.push(pattern);
        continue;
      }
      const realStartDir = realpathSync(startDir);
      if (!isWithinWorkspace(workspaceRoot, realStartDir)) {
        throw new Error(
          `Path traversal blocked for "${rawToken}": symlink base resolves outside workspace root.`
        );
      }
      if (!statSync(realStartDir).isDirectory()) {
        unmatchedPatterns.push(pattern);
        continue;
      }

      const explicitAllowDir = new Set(staticPrefix ? staticPrefix.split("/") : []);
      const candidates = walkWorkspaceFiles(realStartDir, workspaceRoot, explicitAllowDir);
      const matcher = globToRegExp(pattern);
      let matchedCount = 0;
      for (const file of candidates) {
        if (matcher.test(file.relPath)) {
          matchedCount += 1;
          if (!resolvedMap.has(file.relPath)) {
            resolvedMap.set(file.relPath, file);
          }
        }
      }
      if (matchedCount === 0) {
        unmatchedPatterns.push(pattern);
      }
    }
  }

  const files = Array.from(resolvedMap.values()).sort((a, b) =>
    a.relPath.localeCompare(b.relPath)
  );

  return { workspaceRoot, files, unmatchedPatterns };
}

function readActionSdkPackageSpec(actionDir) {
  try {
    const pkgPath = resolve(actionDir, "../../sdks/typescript/package.json");
    if (!existsSync(pkgPath)) {
      return "@dos.ai/law";
    }
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    if (
      pkg &&
      pkg.name === "@dos.ai/law" &&
      typeof pkg.version === "string" &&
      /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pkg.version)
    ) {
      return `@dos.ai/law@${pkg.version}`;
    }
  } catch {
    // Fall back to unscoped package name if package.json cannot be parsed.
  }
  return "@dos.ai/law";
}

/**
 * Resolves the trusted CLI exclusively from the action repository (`sdks/typescript/dist/cli.js`),
 * never from untrusted consumer workspace files, falling back to pinned `npx @dos.ai/law@<version>`.
 */
export function resolveCliInvocation({
  actionDir = dirname(fileURLToPath(import.meta.url)),
  exists = existsSync,
  execPath = process.execPath,
  platform = process.platform,
  packageSpec,
} = {}) {
  const actionRepoCli = resolve(actionDir, "../../sdks/typescript/dist/cli.js");
  if (exists(actionRepoCli)) {
    return {
      command: execPath,
      baseArgs: [actionRepoCli],
      source: "action-repo",
      cliPath: actionRepoCli,
    };
  }

  const resolvedPkg = packageSpec ?? readActionSdkPackageSpec(actionDir);
  const npxArgs = ["--yes", "--package", resolvedPkg, "dos-law-check"];

  const pathImpl = platform === "win32" ? win32 : posix;
  const execDir = pathImpl.dirname(execPath);

  // Prefer node + npx-cli.js with shell:false so Windows never hits CVE-2024-27980 EINVAL on npx.cmd.
  const npxCliCandidates =
    platform === "win32"
      ? [
          pathImpl.join(execDir, "node_modules", "npm", "bin", "npx-cli.js"),
          pathImpl.resolve(execDir, "../node_modules/npm/bin/npx-cli.js"),
        ]
      : [
          pathImpl.resolve(execDir, "../lib/node_modules/npm/bin/npx-cli.js"),
          pathImpl.join(execDir, "node_modules", "npm", "bin", "npx-cli.js"),
        ];

  for (const candidate of npxCliCandidates) {
    if (exists(candidate)) {
      return {
        command: execPath,
        baseArgs: [candidate, ...npxArgs],
        source: "npx",
        cliPath: null,
        packageSpec: resolvedPkg,
      };
    }
  }

  return {
    command: "npx",
    baseArgs: npxArgs,
    source: "npx",
    cliPath: null,
    packageSpec: resolvedPkg,
  };
}

function validateCanonicalUriSyntax(rawCandidate) {
  const hashIdx = rawCandidate.indexOf("#");
  const uri = hashIdx >= 0 ? rawCandidate.slice(0, hashIdx) : rawCandidate;
  if (uri.length < 8 || uri.length > 256 || uri.includes("..") || uri.includes("//")) {
    return "Canonical URI length or path syntax is invalid.";
  }
  const parts = uri.split("/");
  if (parts.length < 4) {
    return "Canonical URI must follow vn/{doc_type}/{year}/{normalized_number}.";
  }
  const [country, docType, yearStr, normalizedNumber, ...segments] = parts;
  if (country !== "vn") {
    return "Canonical URI country prefix must be 'vn'.";
  }
  if (!LEGAL_DOC_TYPES.has(docType)) {
    return `Unknown Canonical URI doc_type "${docType}".`;
  }
  if (!URI_YEAR_RE.test(yearStr)) {
    return `Invalid Canonical URI year "${yearStr}" (expected 1900..2199).`;
  }
  if (!URI_SLUG_RE.test(normalizedNumber)) {
    return `Invalid normalized document number slug "${normalizedNumber}".`;
  }
  let lastDepth = 0;
  for (const seg of segments) {
    const m = URI_SEGMENT_RE.exec(seg);
    if (!m) {
      return `Invalid structural segment "${seg}" in Canonical URI.`;
    }
    const prefix = m[1];
    const depth = SEGMENT_DEPTH[prefix];
    if (depth <= lastDepth) {
      return `Invalid structural hierarchy order at "${seg}" (depth must strictly increase).`;
    }
    lastDepth = depth;
  }
  return null;
}

function isUriBoundaryChar(ch) {
  if (!ch) return false;
  if (ch === "/" || ch === "-" || ch === "_") return true;
  return /[\p{L}\p{N}\p{M}]/u.test(ch);
}

/**
 * Scans UTF-8 text (bounded to 2 MiB) for malformed `vn/<type>/<year>/...` Canonical URIs
 * that the extractor skips, so offline syntax audits report invalid URIs deterministically.
 */
export function findMalformedCanonicalUris(text) {
  if (!text) return [];
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
  }
  const getLineNumber = (offset) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lineStarts[mid] <= offset) lo = mid + 1;
      else hi = mid - 1;
    }
    return hi + 1;
  };

  const found = new Map();
  URI_CANDIDATE_RE.lastIndex = 0;
  let match;
  while ((match = URI_CANDIDATE_RE.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0];
    const end = start + raw.length;
    if (isUriBoundaryChar(text[start - 1]) || isUriBoundaryChar(text[end])) {
      continue;
    }
    const errReason = validateCanonicalUriSyntax(raw);
    if (!errReason) {
      continue;
    }
    const line = getLineNumber(start);
    const key = `bad-uri:${raw}`;
    const existing = found.get(key);
    if (!existing) {
      found.set(key, {
        key,
        kind: "canonical_uri",
        matchedText: raw,
        docType: "khac",
        canonicalUri: raw,
        lines: [line],
        occurrences: [{ matchedText: raw, line }],
        status: "INVALID_URI",
        invalid: true,
        warnings: [],
        modifyingEdges: [],
        error: errReason,
      });
    } else {
      existing.occurrences.push({ matchedText: raw, line });
      if (!existing.lines.includes(line)) {
        existing.lines.push(line);
      }
    }
  }
  return Array.from(found.values());
}

function getDisplayStatus(item) {
  if (item.repealed) {
    return item.status === "EXPIRED" ? "EXPIRED (REPEALED)" : `${item.status} (REPEALED)`;
  }
  if (item.replaced) {
    return `${item.status} (REPLACED)`;
  }
  return item.status;
}

function escapeMarkdownCell(value) {
  return String(value ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\|/g, "\\|")
    .replace(/`/g, "\\`")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .trim();
}

function formatCitationMessage(item) {
  const displayStatus = getDisplayStatus(item);
  const refUri = item.resolvedUri ?? item.canonicalUri;
  const parts = [`[${displayStatus}]`, `"${item.matchedText}"`];
  if (item.docNumber && !item.matchedText.includes(item.docNumber)) {
    parts.push(`(${item.docNumber})`);
  }
  if (refUri) {
    parts.push(`[${refUri}]`);
  }
  if (item.error) {
    parts.push(`— ${item.error}`);
  } else if (Array.isArray(item.warnings) && item.warnings.length > 0) {
    parts.push(`— ${item.warnings.join("; ")}`);
  } else if (item.repealed) {
    parts.push("— Repealed by a newer regulation.");
  } else if (item.replaced) {
    parts.push("— Superseded/replaced by a newer regulation.");
  } else if (item.status === "AMENDED") {
    parts.push("— Regulation amended; confirm cited clauses remain applicable.");
  }
  return parts.join(" ");
}

/**
 * Renders a concise Markdown summary table for `$GITHUB_STEP_SUMMARY`.
 */
export function renderStepSummary({
  mode,
  asOfDate,
  fileResults,
  total,
  verified,
  issues,
  fatalError,
  auditProcedures = false,
  auditHsCodes = false,
}) {
  const modeLabel =
    mode === "offline"
      ? "Offline syntax & Canonical URI extraction"
      : `Live verification (as of \`${asOfDate ?? "today"}\`)`;
  const optInModes = [];
  if (auditProcedures) optInModes.push("TTHC procedures");
  if (auditHsCodes) optInModes.push("HS tariff codes");
  const lines = [
    "### DOS Legal Citation Audit",
    "",
    `- **Mode:** ${modeLabel}`,
    ...(optInModes.length > 0 ? [`- **Opt-in modes:** ${optInModes.join(", ")}`] : []),
    `- **Files audited:** ${fileResults.length}`,
    `- **Total unique citations:** ${total} | **Verified:** ${verified} | **Issues:** ${issues}`,
    "",
  ];

  if (fatalError) {
    lines.push(`> **Error:** ${escapeMarkdownCell(fatalError)}`, "");
  }

  const rows = [];
  for (const fileRes of fileResults) {
    for (const item of fileRes.report.citations ?? []) {
      rows.push({
        file: fileRes.relPath,
        lines: Array.isArray(item.lines) && item.lines.length > 0 ? item.lines.join(", ") : "1",
        citation: item.matchedText,
        status: getDisplayStatus(item),
        detail:
          item.error ??
          item.resolvedUri ??
          item.canonicalUri ??
          item.effectivenessStatus ??
          item.docType,
      });
    }
  }

  if (rows.length === 0) {
    lines.push("_No Vietnamese legal citations detected in the audited files._", "");
  } else {
    lines.push("| File | Line(s) | Citation | Status | URI / Detail |");
    lines.push("| --- | --- | --- | --- | --- |");

    const displayed = rows.slice(0, MAX_SUMMARY_ROWS);
    for (const row of displayed) {
      lines.push(
        `| \`${escapeMarkdownCell(row.file)}\` | ${escapeMarkdownCell(row.lines)} | ${escapeMarkdownCell(row.citation)} | **${escapeMarkdownCell(row.status)}** | ${escapeMarkdownCell(row.detail)} |`
      );
    }
    if (rows.length > MAX_SUMMARY_ROWS) {
      lines.push(
        "",
        `_Showing first ${MAX_SUMMARY_ROWS} of ${rows.length} file citation entries._`
      );
    }
    lines.push("");
  }

  if (auditProcedures || auditHsCodes) {
    lines.push(
      `> **Disclaimer (EN):** ${NON_PROFESSIONAL_ADVICE_DISCLAIMER.en}`,
      ">",
      `> **Miễn trừ trách nhiệm (VI):** ${NON_PROFESSIONAL_ADVICE_DISCLAIMER.vi}`,
      ""
    );
  }

  return lines.join("\n");
}

function writeGithubOutputs(outputFile, outputs) {
  if (!outputFile) return;
  const payload = [
    `total=${outputs.total}`,
    `verified=${outputs.verified}`,
    `issues=${outputs.issues}`,
    "",
  ].join("\n");
  appendFileSync(outputFile, payload, "utf8");
}

function writeGithubSummary(summaryFile, markdown) {
  if (!summaryFile) return;
  appendFileSync(summaryFile, markdown, "utf8");
}

function executeCliCaptured({
  command,
  args,
  cwd,
  env,
  execFileSyncImpl,
  useTempStdoutFile,
}) {
  if (!useTempStdoutFile) {
    return execFileSyncImpl(command, args, {
      cwd,
      env,
      encoding: "utf8",
      maxBuffer: MAX_CLI_OUTPUT_BYTES,
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
    });
  }

  // Redirect stdout to a temp file descriptor so CLI process.exit() never truncates >64 KiB pipe output.
  const tempDir = mkdtempSync(join(tmpdir(), "dos-audit-action-out-"));
  const outPath = join(tempDir, "stdout.json");
  const outFd = openSync(outPath, "w");
  try {
    execFileSyncImpl(command, args, {
      cwd,
      env,
      maxBuffer: MAX_CLI_OUTPUT_BYTES,
      stdio: ["ignore", outFd, "pipe"],
      shell: false,
    });
    return readFileSync(outPath, "utf8");
  } finally {
    try {
      closeSync(outFd);
    } catch {
      // Ignore already-closed descriptor.
    }
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function aggregateUniqueCitations(fileResults) {
  const byKey = new Map();
  for (const fileRes of fileResults) {
    for (const item of fileRes.report.citations ?? []) {
      const existing = byKey.get(item.key);
      if (!existing) {
        byKey.set(item.key, {
          invalid: Boolean(item.invalid),
          liveVerified: fileRes.report.mode === "live" && item.status !== "EXTRACTED",
        });
      } else {
        if (item.invalid) {
          existing.invalid = true;
        }
        if (fileRes.report.mode === "live" && item.status !== "EXTRACTED") {
          existing.liveVerified = true;
        }
      }
    }
  }

  let verified = 0;
  let issues = 0;
  for (const entry of byKey.values()) {
    if (entry.invalid) {
      issues += 1;
    } else if (entry.liveVerified) {
      verified += 1;
    }
  }
  return { total: byKey.size, verified, issues };
}

/**
 * Executes the audit-citations GitHub Action workflow.
 */
export async function runAction(options = {}) {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const stdout = options.stdout ?? ((line) => console.log(line));
  const stderr = options.stderr ?? ((line) => console.error(line));
  const execCli = options.execFileSyncImpl ?? execFileSync;
  const useTempStdoutFile = !options.execFileSyncImpl;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  const secretList = [
    getInputEnv(env, "api-key"),
    env.DOS_API_KEY,
    env.DOS_LEGAL_WEBHOOK_SECRET,
  ].filter((v) => typeof v === "string" && v.trim().length > 0);
  const logOut = (line) => stdout(redactSecrets(line, secretList));
  const logErr = (line) => stderr(sanitizeSingleLineError(line, secretList));

  let inputs;
  let offline = !((getInputEnv(env, "api-key") ?? "").trim());
  let detectedAsOfDate;
  const fileResults = [];
  let counts = { total: 0, verified: 0, issues: 0 };
  let exitCode = 1;
  let fatalError = null;
  let summaryEnabled = true;
  try {
    summaryEnabled = parseBooleanInput(getInputEnv(env, "summary"), true, "summary");
  } catch {
    summaryEnabled = true;
  }

  try {
    try {
      inputs = parseActionInputs(env);
      summaryEnabled = inputs.summary;
      offline = !inputs.apiKey;
      detectedAsOfDate = inputs.asOfDate;
    } catch (err) {
      const msg = sanitizeSingleLineError(err instanceof Error ? err.message : String(err), secretList);
      fatalError = msg;
      logOut(formatAnnotation("error", msg, { title: "Citation Audit Configuration Error" }));
      logErr(msg);
      return { exitCode: 1, ...counts };
    }

    let resolved;
    try {
      const workspaceDir = env.GITHUB_WORKSPACE?.trim() || cwd;
      resolved = resolveWorkspacePaths(inputs.pathsRaw, workspaceDir);
    } catch (err) {
      const msg = sanitizeSingleLineError(err instanceof Error ? err.message : String(err), secretList);
      fatalError = msg;
      logOut(formatAnnotation("error", msg, { title: "Citation Audit Path Error" }));
      logErr(msg);
      return { exitCode: 1, ...counts };
    }

    for (const pattern of resolved.unmatchedPatterns) {
      logOut(
        formatAnnotation("warning", `No workspace files matched pattern "${pattern}".`, {
          title: "Citation Audit",
        })
      );
    }

    const invocation = resolveCliInvocation({
      ...(options.actionDir ? { actionDir: options.actionDir } : {}),
    });

    const childEnv = { ...env };
    if (offline) {
      delete childEnv.DOS_API_KEY;
    } else {
      childEnv.DOS_API_KEY = inputs.apiKey;
    }
    if (invocation.source === "npx") {
      childEnv.NPM_CONFIG_UPDATE_NOTIFIER = "false";
      childEnv.NPM_CONFIG_LOGLEVEL = "error";
    }

    const procHsCache = new Map();

    for (const file of resolved.files) {
      const cliArgs = [...invocation.baseArgs, "audit-citations", file.absPath, "--json"];
      if (offline) {
        cliArgs.push("--offline");
      } else {
        cliArgs.push("--base-url", inputs.baseUrl);
      }
      if (inputs.asOfDate) {
        cliArgs.push("--as-of", inputs.asOfDate);
      }

      let rawStdout;
      try {
        rawStdout = executeCliCaptured({
          command: invocation.command,
          args: cliArgs,
          cwd: resolved.workspaceRoot,
          env: childEnv,
          execFileSyncImpl: execCli,
          useTempStdoutFile,
        });
      } catch (err) {
        const errStderr =
          err && typeof err === "object" && "stderr" in err && err.stderr
            ? String(err.stderr)
            : "";
        const errMsg = err instanceof Error ? err.message : String(err);
        const safeErr = sanitizeSingleLineError(errStderr.trim() || errMsg, secretList);
        fatalError = `Failed to audit "${file.relPath}": ${safeErr}`;
        logOut(
          formatAnnotation("error", fatalError, {
            file: file.relPath,
            line: 1,
            title: "Citation Audit Execution Error",
          })
        );
        logErr(`Error auditing ${file.relPath}: ${safeErr}`);
        return { exitCode: 1, ...counts };
      }

      let report;
      try {
        report = JSON.parse(String(rawStdout).trim());
      } catch (err) {
        const parseMsg = `Invalid JSON output from dos-law-check for "${file.relPath}": ${
          err instanceof Error ? err.message : String(err)
        }`;
        fatalError = parseMsg;
        logOut(
          formatAnnotation("error", parseMsg, {
            file: file.relPath,
            line: 1,
            title: "Citation Audit Output Error",
          })
        );
        logErr(parseMsg);
        return { exitCode: 1, ...counts };
      }

      if (report.asOfDate && !detectedAsOfDate) {
        detectedAsOfDate = report.asOfDate;
      }

      const cliCitations = Array.isArray(report.citations) ? report.citations : [];
      const optInEnabled = inputs.auditProcedures || inputs.auditHsCodes;
      let textContent = "";
      let malformedUris = [];
      try {
        const fileStats = statSync(file.absPath);
        if (fileStats.size > MAX_AUDIT_FILE_BYTES) {
          if (optInEnabled) {
            const msg = `File "${file.relPath}" (${fileStats.size} bytes) exceeds maximum allowed size of 2 MiB (${MAX_AUDIT_FILE_BYTES} bytes) for opt-in procedure/HS-code auditing.`;
            fatalError = msg;
            logOut(
              formatAnnotation("error", msg, {
                file: file.relPath,
                line: 1,
                title: "Citation Audit File Size Error",
              })
            );
            logErr(msg);
            return { exitCode: 1, ...counts };
          }
        } else {
          textContent = readFileSync(file.absPath, "utf8");
          malformedUris = findMalformedCanonicalUris(textContent);
        }
      } catch (err) {
        if (optInEnabled) {
          const safeErr = sanitizeSingleLineError(
            err instanceof Error ? err.message : String(err),
            secretList
          );
          const msg = `Failed to read "${file.relPath}" for opt-in procedure/HS-code auditing: ${safeErr}`;
          fatalError = msg;
          logOut(
            formatAnnotation("error", msg, {
              file: file.relPath,
              line: 1,
              title: "Citation Audit Read Error",
            })
          );
          logErr(msg);
          return { exitCode: 1, ...counts };
        }
        // Ignore read failure when opt-in mode is disabled since CLI already succeeded reading the file.
      }

      let procHsItems = [];
      if (inputs.auditProcedures || inputs.auditHsCodes) {
        try {
          procHsItems = await auditProcedureAndHsCitations({
            text: textContent,
            mode: offline ? "offline" : "live",
            auditProcedures: inputs.auditProcedures,
            auditHsCodes: inputs.auditHsCodes,
            baseUrl: inputs.baseUrl,
            apiKey: inputs.apiKey,
            asOfDate: inputs.asOfDate,
            fetchImpl,
            secretList,
            cache: procHsCache,
          });
        } catch (err) {
          const safeErr = sanitizeSingleLineError(
            err instanceof Error ? err.message : String(err),
            secretList
          );
          fatalError = `Failed to audit procedures/HS codes in "${file.relPath}": ${safeErr}`;
          logOut(
            formatAnnotation("error", fatalError, {
              file: file.relPath,
              line: 1,
              title: "Citation Audit Execution Error",
            })
          );
          logErr(`Error auditing procedures/HS codes in ${file.relPath}: ${safeErr}`);
          return { exitCode: 1, ...counts };
        }
      }

      const combinedCitations = [...cliCitations, ...malformedUris, ...procHsItems];
      const augmentedReport = {
        ...report,
        citations: combinedCitations,
      };
      fileResults.push({ relPath: file.relPath, report: augmentedReport });

      for (const item of combinedCitations) {
        const line = Array.isArray(item.lines) && item.lines.length > 0 ? item.lines[0] : 1;
        const msg = redactSecrets(formatCitationMessage(item), secretList);
        const displayStatus = getDisplayStatus(item);

        if (item.invalid) {
          logOut(
            formatAnnotation(inputs.failOnError ? "error" : "warning", msg, {
              file: file.relPath,
              line,
              title: `Citation Audit (${displayStatus})`,
            })
          );
        } else if (
          item.status === "AMENDED" ||
          item.status === "DRIFT_ALERT" ||
          (Array.isArray(item.warnings) && item.warnings.length > 0)
        ) {
          logOut(
            formatAnnotation("warning", msg, {
              file: file.relPath,
              line,
              title: `Citation Audit (${displayStatus})`,
            })
          );
        }
      }

      counts = aggregateUniqueCitations(fileResults);
    }

    if (inputs.auditProcedures || inputs.auditHsCodes) {
      logOut(
        formatAnnotation("notice", NON_PROFESSIONAL_ADVICE_DISCLAIMER.en, {
          title: "Non-Professional-Advice Disclaimer",
        })
      );
    }

    counts = aggregateUniqueCitations(fileResults);
    exitCode = inputs.failOnError && counts.issues > 0 ? 1 : 0;
    return { exitCode, ...counts };
  } finally {
    try {
      writeGithubOutputs(env.GITHUB_OUTPUT, counts);
    } catch (err) {
      logErr(`Failed to write GITHUB_OUTPUT: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (summaryEnabled && env.GITHUB_STEP_SUMMARY) {
      try {
        const md = redactSecrets(
          renderStepSummary({
            mode: offline ? "offline" : "live",
            asOfDate: detectedAsOfDate,
            fileResults,
            ...counts,
            fatalError,
            auditProcedures: inputs?.auditProcedures ?? false,
            auditHsCodes: inputs?.auditHsCodes ?? false,
          }),
          secretList
        );
        writeGithubSummary(env.GITHUB_STEP_SUMMARY, md);
      } catch (err) {
        logErr(
          `Failed to write GITHUB_STEP_SUMMARY: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }
}

function isExecutedDirectly() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return (
      realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(entry))
    );
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  runAction()
    .then((res) => {
      process.exit(res.exitCode);
    })
    .catch((err) => {
      const msg = sanitizeSingleLineError(err instanceof Error ? err.message : String(err));
      console.log(formatAnnotation("error", msg, { title: "Citation Audit Fatal Error" }));
      console.error(msg);
      process.exit(1);
    });
}
