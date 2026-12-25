#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, posix, relative, resolve, sep, win32 } from "node:path";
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
} from "../actions/audit-citations/procedure-hs-audit.mjs";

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
export const PINNED_FALLBACK_PACKAGE_SPEC = "@dos.ai/law@0.50.0";
export const MAX_AUDIT_FILE_BYTES = 2 * 1024 * 1024;
const MAX_CLI_OUTPUT_BYTES = 16 * 1024 * 1024;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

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
const ENV_VAR_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const URI_CANDIDATE_RE = /\bvn\/[^\s"'`<>()[\]{},;!?]*\/[^\s"'`<>()[\]{},;!?]*/gi;

export const HELP_TEXT = `dos-law-audit-citations — Pre-commit hook auditing Vietnamese legal citations & Canonical URIs

Usage:
  scripts/precommit-audit-citations.mjs [options] [--] <file>...

Options:
  --live               Require live verification via DOS_API_KEY (fails closed if missing)
  --offline            Force offline Canonical URI & citation syntax audit (cannot combine with --strict or --live)
  --strict             Fail closed on invalid, expired, repealed, replaced, unresolved, or unverified citations
  --as-of <YYYY-MM-DD> Point-in-time evaluation date in live mode
  --base-url <url>     DOS Legal Core REST v1 base URL (default: ${DEFAULT_BASE_URL})
  --api-key-env <var>  Environment variable holding DOS API key (default: DOS_API_KEY)
  --audit-procedures   Opt-in audit of DVCQG TTHC procedure codes (1.00xxxx) & https://dichvucong.gov.vn/ URLs
  --audit-hs-codes     Opt-in audit of Vietnam HS tariff codes (2/4/6/8-digit)
  --json               Emit structured JSON summary to stdout
  --help, -h           Show this help message`;

/**
 * Redacts API keys, Bearer tokens, and webhook secrets from log strings.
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

function sanitizeSingleLineError(text, extraSecrets = []) {
  return redactSecrets(String(text ?? ""), extraSecrets)
    .replace(/[\r\n]+/g, " ")
    .trim();
}

export function isValidIsoDate(raw) {
  if (typeof raw !== "string" || !ISO_DATE_RE.test(raw)) {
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

/**
 * Parses CLI flags and staged filenames safely without shell expansion.
 */
export function parsePrecommitArgs(argv, env = process.env) {
  let strict = false;
  let forceLive = false;
  let forceOffline = false;
  let auditProcedures = false;
  let auditHsCodes = false;
  let json = false;
  let help = false;
  let asOfDate;
  let baseUrl = (env.DOS_LAW_BASE_URL ?? "").trim() || DEFAULT_BASE_URL;
  let apiKeyEnv = "DOS_API_KEY";
  const files = [];

  let endOfFlags = false;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!endOfFlags && token === "--") {
      endOfFlags = true;
      continue;
    }
    if (!endOfFlags && token.startsWith("-")) {
      if (token === "--help" || token === "-h") {
        help = true;
        continue;
      }
      if (token === "--strict") {
        strict = true;
        continue;
      }
      if (token === "--live") {
        forceLive = true;
        continue;
      }
      if (token === "--offline") {
        forceOffline = true;
        continue;
      }
      if (token === "--audit-procedures") {
        auditProcedures = true;
        continue;
      }
      if (token === "--audit-hs-codes") {
        auditHsCodes = true;
        continue;
      }
      if (token === "--json") {
        json = true;
        continue;
      }
      const eqIdx = token.indexOf("=");
      const flagName = eqIdx === -1 ? token : token.slice(0, eqIdx);
      const readValue = () => {
        if (eqIdx !== -1) {
          return token.slice(eqIdx + 1);
        }
        const next = argv[i + 1];
        if (next === undefined || next.startsWith("--")) {
          throw new Error(`Option ${flagName} requires a value.`);
        }
        i += 1;
        return next;
      };

      if (flagName === "--as-of" || flagName === "--as-of-date") {
        asOfDate = readValue().trim();
        continue;
      }
      if (flagName === "--base-url") {
        baseUrl = readValue().trim();
        continue;
      }
      if (flagName === "--api-key-env") {
        apiKeyEnv = readValue().trim();
        if (!ENV_VAR_NAME_RE.test(apiKeyEnv)) {
          throw new Error(
            `Invalid --api-key-env "${apiKeyEnv}": expected an environment variable name matching [A-Za-z_][A-Za-z0-9_]*.`
          );
        }
        continue;
      }
      throw new Error(`Unknown option "${token}".`);
    }

    files.push(token);
  }

  if (help) {
    return {
      help: true,
      strict,
      forceLive,
      forceOffline,
      auditProcedures,
      auditHsCodes,
      json,
      asOfDate,
      baseUrl: baseUrl.replace(/\/+$/, ""),
      apiKeyEnv,
      files,
      mode: "offline",
      apiKey: undefined,
    };
  }

  if (forceLive && forceOffline) {
    throw new Error("Cannot combine --live and --offline.");
  }
  if (strict && forceOffline) {
    throw new Error("Cannot combine --strict and --offline: strict mode requires live verification.");
  }
  if (asOfDate !== undefined && !isValidIsoDate(asOfDate)) {
    throw new Error(`Invalid --as-of date "${asOfDate}": expected YYYY-MM-DD.`);
  }
  if (!isAllowedEndpointUrl(baseUrl)) {
    throw new Error(
      "Invalid --base-url: must use https:// or local loopback http://127.0.0.1 / http://localhost without embedded credentials."
    );
  }

  const rawEnvKey =
    Object.hasOwn(env, apiKeyEnv) && typeof env[apiKeyEnv] === "string" ? env[apiKeyEnv] : "";
  const apiKey = rawEnvKey.trim();
  if (strict && !apiKey) {
    throw new Error(
      `Strict mode (--strict) requires ${apiKeyEnv} for live citation verification; failing closed.`
    );
  }
  if (forceLive && !apiKey) {
    throw new Error(`Live mode (--live) requires ${apiKeyEnv} to be set.`);
  }

  const mode = strict || forceLive || (!forceOffline && apiKey.length > 0) ? "live" : "offline";

  return {
    help: false,
    strict,
    forceLive,
    forceOffline,
    auditProcedures,
    auditHsCodes,
    json,
    asOfDate,
    baseUrl: baseUrl.replace(/\/+$/, ""),
    apiKeyEnv,
    files,
    mode,
    apiKey: mode === "live" ? apiKey : undefined,
  };
}

function isWithinRoot(repoRoot, targetPath) {
  const rel = relative(repoRoot, targetPath);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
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

/**
 * Resolves repository-bounded file paths while blocking `..` traversal,
 * out-of-repo absolute paths, and symlinks escaping `repoRoot`.
 */
export function resolveRepoFilePaths(rawFiles, repoRootDir, options = {}) {
  const strict = options.strict === true;
  const repoRoot = realpathSync(resolve(repoRootDir));
  const resolvedMap = new Map();
  const skippedLargeFiles = [];

  for (const rawFile of rawFiles) {
    if (typeof rawFile !== "string" || rawFile.trim().length === 0 || rawFile.includes("\0") || rawFile === "-") {
      throw new Error(`Invalid file path "${String(rawFile)}": expected a repository file path.`);
    }

    const posixRaw = rawFile.replace(/\\/g, "/");
    if (posixRaw.split("/").includes("..")) {
      throw new Error(
        `Path traversal blocked for "${rawFile}": '..' segments are disallowed.`
      );
    }

    let candidateAbs;
    if (isAbsolute(rawFile) || posixRaw.startsWith("/") || /^[A-Za-z]:/.test(rawFile)) {
      const normalizedTarget = resolveWithExistingAncestor(rawFile);
      if (!isWithinRoot(repoRoot, normalizedTarget) || normalizedTarget === repoRoot) {
        throw new Error(
          `Path traversal blocked for "${rawFile}": path resolves outside repository root.`
        );
      }
      candidateAbs = normalizedTarget;
    } else {
      const cleanRel = posixRaw
        .split("/")
        .filter((s) => s.length > 0 && s !== ".")
        .join("/");
      if (!cleanRel) {
        throw new Error(`Invalid file path "${rawFile}": expected a repository file path.`);
      }
      candidateAbs = resolve(repoRoot, cleanRel);
      if (!isWithinRoot(repoRoot, candidateAbs) || candidateAbs === repoRoot) {
        throw new Error(
          `Path traversal blocked for "${rawFile}": path resolves outside repository root.`
        );
      }
    }

    if (!existsSync(candidateAbs)) {
      throw new Error(`File not found in repository: "${rawFile}".`);
    }

    const lstat = lstatSync(candidateAbs);
    const realTarget = realpathSync(candidateAbs);
    if (!isWithinRoot(repoRoot, realTarget) || realTarget === repoRoot) {
      throw new Error(
        `Path traversal blocked for "${rawFile}": symlink resolves outside repository root.`
      );
    }

    const targetStat = statSync(realTarget);
    if (!targetStat.isFile() || (!lstat.isFile() && !lstat.isSymbolicLink())) {
      throw new Error(`Path "${rawFile}" is not a regular file.`);
    }
    const relPath = relative(repoRoot, candidateAbs).replace(/\\/g, "/");
    if (targetStat.size > MAX_AUDIT_FILE_BYTES) {
      if (strict) {
        throw new Error(
          `File "${rawFile}" (${targetStat.size} bytes) exceeds maximum allowed size of 2 MiB (${MAX_AUDIT_FILE_BYTES} bytes).`
        );
      }
      skippedLargeFiles.push({ relPath, size: targetStat.size });
      continue;
    }

    if (!resolvedMap.has(relPath)) {
      resolvedMap.set(relPath, { absPath: realTarget, relPath });
    }
  }

  return {
    repoRoot,
    files: Array.from(resolvedMap.values()).sort((a, b) => a.relPath.localeCompare(b.relPath)),
    skippedLargeFiles,
  };
}

/**
 * Resolves the trusted CLI strictly from this hook repository checkout
 * (`sdks/typescript/dist/cli.js` relative to `scriptDir`), never from untrusted consumer
 * workspace files, falling back to pinned `npx @dos.ai/law@0.50.0`.
 */
export function resolvePrecommitCliInvocation({
  scriptDir = dirname(fileURLToPath(import.meta.url)),
  exists = existsSync,
  execPath = process.execPath,
  platform = process.platform,
  packageSpec,
} = {}) {
  const trustedRepoCli = resolve(scriptDir, "../sdks/typescript/dist/cli.js");
  if (exists(trustedRepoCli)) {
    return {
      command: execPath,
      baseArgs: [trustedRepoCli],
      source: "trusted-repo",
      cliPath: trustedRepoCli,
    };
  }

  const resolvedPkg = packageSpec ?? PINNED_FALLBACK_PACKAGE_SPEC;
  const npxArgs = ["--yes", "--package", resolvedPkg, "dos-law-check"];

  const pathImpl = platform === "win32" ? win32 : posix;
  const execDir = pathImpl.dirname(execPath);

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

  if (platform === "win32") {
    throw new Error(
      `Could not locate npm's npx-cli.js alongside "${execPath}" on Windows (shell execution of npx.cmd is disabled for security). Build sdks/typescript first or install Node.js with bundled npm.`
    );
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
  if (ch === "/" || ch === "-" || ch === "_" || ch === ".") return true;
  return /[\p{L}\p{N}\p{M}]/u.test(ch);
}

/**
 * Scans UTF-8 text for malformed `vn/<type>/<year>/...` Canonical URIs so offline
 * syntax checks fail deterministically on broken ELI/AKN references.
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
    let raw = match[0];
    while (raw.endsWith(":") || (raw.endsWith(".") && !raw.endsWith(".."))) {
      raw = raw.slice(0, -1);
    }
    if (!raw || isUriBoundaryChar(text[start - 1])) {
      continue;
    }
    const line = getLineNumber(start);
    const prefixSlice = text.slice(lineStarts[line - 1], start);
    const tokenBefore = prefixSlice.match(/[^\s"'`<>()[\]{},;!?]*$/)?.[0] ?? "";
    if (tokenBefore.length > 0) {
      continue;
    }
    const errReason = validateCanonicalUriSyntax(raw);
    if (!errReason) {
      continue;
    }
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

function executeCliCaptured({
  command,
  args,
  cwd,
  env,
  execFileSyncImpl,
  useTempStdoutFile,
  timeoutMs = 120_000,
}) {
  if (!useTempStdoutFile) {
    return execFileSyncImpl(command, args, {
      cwd,
      env,
      encoding: "utf8",
      maxBuffer: MAX_CLI_OUTPUT_BYTES,
      timeout: timeoutMs,
      killSignal: "SIGKILL",
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
    });
  }

  const tempDir = mkdtempSync(join(tmpdir(), "dos-precommit-out-"));
  const outPath = join(tempDir, "stdout.json");
  const outFd = openSync(outPath, "w");
  try {
    execFileSyncImpl(command, args, {
      cwd,
      env,
      maxBuffer: MAX_CLI_OUTPUT_BYTES,
      timeout: timeoutMs,
      killSignal: "SIGKILL",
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

export function isCitationFailure(item, strict) {
  if (
    item.invalid === true ||
    item.status === "INVALID_URI" ||
    item.status === "INVALID_PROCEDURE_CODE" ||
    item.status === "INVALID_DVCQG_URL" ||
    item.status === "INVALID_HS_CODE" ||
    item.status === "UNRESOLVED" ||
    item.status === "EXPIRED"
  ) {
    return true;
  }
  if (!strict) {
    return false;
  }
  if (item.kind === "procedure_code") {
    return (
      (item.status !== "VALID" && item.status !== "DRIFT_ALERT") ||
      item.verified !== true
    );
  }
  if (item.kind === "dvcqg_url") {
    return item.status !== "VALID";
  }
  if (item.kind === "hs_code") {
    return item.status !== "VALID" || item.verified !== true;
  }
  if (item.status !== "VALID" && item.status !== "AMENDED") {
    return true;
  }
  if (
    item.verdict === "contradicted" ||
    item.verdict === "not_found" ||
    item.verdict === "expired"
  ) {
    return true;
  }
  if (item.kind === "canonical_uri") {
    return (
      item.effectivenessStatus !== "effective" &&
      item.effectivenessStatus !== "amended"
    );
  }
  if (item.kind === "doc_citation") {
    return (
      item.verdict !== "supported" &&
      item.verdict !== "partially_supported"
    );
  }
  return true;
}

function formatItemSummary(relPath, item) {
  const line = Array.isArray(item.lines) && item.lines.length > 0 ? item.lines[0] : 1;
  const status = item.repealed
    ? `${item.status} (REPEALED)`
    : item.replaced
      ? `${item.status} (REPLACED)`
      : item.status;
  const uri = item.resolvedUri ?? item.canonicalUri;
  const detail = item.error ?? (Array.isArray(item.warnings) ? item.warnings.join("; ") : "");
  return `${relPath}:${line} [${status}] "${item.matchedText}"${uri ? ` (${uri})` : ""}${detail ? ` — ${detail}` : ""}`;
}

/**
 * Runs the pre-commit Vietnamese legal citation audit over the provided staged files.
 */
export async function runPrecommitAudit(options = {}) {
  const argv = options.argv ?? process.argv.slice(2);
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const stdout = options.stdout ?? ((line) => console.log(line));
  const stderr = options.stderr ?? ((line) => console.error(line));
  const execCli = options.execFileSyncImpl ?? execFileSync;
  const useTempStdoutFile = !options.execFileSyncImpl;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  const secretList = [
    env.DOS_API_KEY,
    env.DOS_LEGAL_WEBHOOK_SECRET,
    ...Object.values(env).filter(
      (v) => typeof v === "string" && (v.includes("dos_sk_") || v.includes("whsec_"))
    ),
  ].filter((v) => typeof v === "string" && v.trim().length > 0);

  let parsed;
  try {
    parsed = parsePrecommitArgs(argv, env);
  } catch (err) {
    const msg = sanitizeSingleLineError(err instanceof Error ? err.message : String(err), secretList);
    stderr(msg);
    return { exitCode: 1, filesAudited: 0, total: 0, issues: 0, error: msg };
  }

  if (parsed.apiKey) {
    secretList.push(parsed.apiKey);
  }
  const logOut = (line) => stdout(redactSecrets(line, secretList));
  const logErr = (line) => stderr(sanitizeSingleLineError(line, secretList));

  if (parsed.help) {
    logOut(HELP_TEXT);
    return { exitCode: 0, filesAudited: 0, total: 0, issues: 0 };
  }

  if (parsed.files.length === 0) {
    if (parsed.json) {
      logOut(
        JSON.stringify(
          {
            ok: true,
            mode: parsed.mode,
            strict: parsed.strict,
            filesAudited: 0,
            total: 0,
            issues: 0,
            failures: [],
          },
          null,
          2
        )
      );
    } else {
      logOut(`dos-law-audit-citations (${parsed.mode}): no matching files to audit.`);
    }
    return { exitCode: 0, filesAudited: 0, total: 0, issues: 0 };
  }

  let resolved;
  try {
    resolved = resolveRepoFilePaths(parsed.files, cwd, { strict: parsed.strict });
  } catch (err) {
    const msg = sanitizeSingleLineError(err instanceof Error ? err.message : String(err), secretList);
    logErr(msg);
    return { exitCode: 1, filesAudited: 0, total: 0, issues: 0, error: msg };
  }

  const invocation = resolvePrecommitCliInvocation({
    ...(options.scriptDir ? { scriptDir: options.scriptDir } : {}),
  });

  const childEnv = { ...env };
  if (parsed.mode === "offline") {
    delete childEnv.DOS_API_KEY;
    delete childEnv[parsed.apiKeyEnv];
  } else {
    childEnv[parsed.apiKeyEnv] = parsed.apiKey;
  }
  let isolatedNpxDir = null;
  if (invocation.source === "npx") {
    childEnv.NPM_CONFIG_UPDATE_NOTIFIER = "false";
    childEnv.NPM_CONFIG_LOGLEVEL = "error";
    childEnv.NPM_CONFIG_IGNORE_SCRIPTS = "true";
    // Isolate fallback npx cwd from untrusted consumer .npmrc and local node_modules.
    isolatedNpxDir = mkdtempSync(join(tmpdir(), "dos-precommit-npx-"));
  }

  const fileReports = [];
  const failures = [];
  const warnings = resolved.skippedLargeFiles.map(
    (entry) => `${entry.relPath}:1 [SKIPPED] Exceeds 2 MiB limit (${entry.size} bytes) in non-strict mode`
  );
  let totalCitations = 0;
  const procHsCache = new Map();

  try {
    for (const file of resolved.files) {
      const cliArgs = [...invocation.baseArgs, "audit-citations", file.absPath, "--json"];
      if (parsed.mode === "offline") {
        cliArgs.push("--offline");
      } else {
        cliArgs.push("--base-url", parsed.baseUrl, "--api-key-env", parsed.apiKeyEnv);
      }
      if (parsed.asOfDate) {
        cliArgs.push("--as-of", parsed.asOfDate);
      }

      let rawStdout;
      try {
        rawStdout = executeCliCaptured({
          command: invocation.command,
          args: cliArgs,
          cwd: isolatedNpxDir ?? resolved.repoRoot,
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
        const msg = `Failed to audit "${file.relPath}": ${safeErr}`;
        logErr(msg);
        return { exitCode: 1, filesAudited: fileReports.length, total: totalCitations, issues: failures.length, error: msg };
      }

      let report;
      try {
        report = JSON.parse(String(rawStdout).trim());
      } catch (err) {
        const msg = `Invalid JSON output from dos-law-check for "${file.relPath}": ${
          err instanceof Error ? err.message : String(err)
        }`;
        logErr(msg);
        return { exitCode: 1, filesAudited: fileReports.length, total: totalCitations, issues: failures.length, error: msg };
      }

      if (parsed.mode === "live" && report.mode !== "live") {
        const msg = `Live mode rejected non-live audit result (${String(report.mode ?? "unknown")}) for "${file.relPath}".`;
        logErr(msg);
        return { exitCode: 1, filesAudited: fileReports.length, total: totalCitations, issues: failures.length + 1, error: msg };
      }

      const textContent = readFileSync(file.absPath, "utf8");
      const cliCitations = Array.isArray(report.citations) ? report.citations : [];
      const seenCliUris = new Set(
        cliCitations.flatMap((c) => [c?.canonicalUri, c?.matchedText].filter(Boolean))
      );
      const malformedUris = findMalformedCanonicalUris(textContent).filter(
        (m) => !seenCliUris.has(m.canonicalUri) && !seenCliUris.has(m.matchedText)
      );
      let procHsItems = [];
      if (parsed.auditProcedures || parsed.auditHsCodes) {
        try {
          procHsItems = await auditProcedureAndHsCitations({
            text: textContent,
            mode: parsed.mode,
            auditProcedures: parsed.auditProcedures,
            auditHsCodes: parsed.auditHsCodes,
            baseUrl: parsed.baseUrl,
            apiKey: parsed.apiKey,
            asOfDate: parsed.asOfDate,
            fetchImpl,
            secretList,
            cache: procHsCache,
          });
        } catch (err) {
          const safeErr = sanitizeSingleLineError(
            err instanceof Error ? err.message : String(err),
            secretList
          );
          const msg = `Failed to audit procedures/HS codes in "${file.relPath}": ${safeErr}`;
          logErr(msg);
          return {
            exitCode: 1,
            filesAudited: fileReports.length,
            total: totalCitations,
            issues: failures.length,
            error: msg,
          };
        }
      }
      const combinedCitations = [...cliCitations, ...malformedUris, ...procHsItems];
      totalCitations += combinedCitations.length;

      fileReports.push({
        file: file.relPath,
        mode: report.mode ?? parsed.mode,
        citations: combinedCitations,
      });

      for (const item of combinedCitations) {
        if (isCitationFailure(item, parsed.strict)) {
          failures.push(formatItemSummary(file.relPath, item));
        } else if (
          item.status === "AMENDED" ||
          item.status === "DRIFT_ALERT" ||
          (Array.isArray(item.warnings) && item.warnings.length > 0)
        ) {
          warnings.push(formatItemSummary(file.relPath, item));
        }
      }
    }
  } finally {
    if (isolatedNpxDir) {
      rmSync(isolatedNpxDir, { recursive: true, force: true });
    }
  }

  const ok = failures.length === 0;
  const includeDisclaimer = parsed.auditProcedures || parsed.auditHsCodes;
  if (parsed.json) {
    logOut(
      JSON.stringify(
        {
          ok,
          mode: parsed.mode,
          strict: parsed.strict,
          ...(includeDisclaimer
            ? {
                auditProcedures: parsed.auditProcedures,
                auditHsCodes: parsed.auditHsCodes,
                disclaimer: NON_PROFESSIONAL_ADVICE_DISCLAIMER,
              }
            : {}),
          filesAudited: fileReports.length,
          total: totalCitations,
          issues: failures.length,
          warnings,
          failures,
          files: fileReports,
        },
        null,
        2
      )
    );
  } else {
    for (const warn of warnings) {
      logOut(`WARN: ${warn}`);
    }
    for (const fail of failures) {
      logErr(`FAIL: ${fail}`);
    }
    logOut(
      `dos-law-audit-citations (${parsed.mode}${parsed.strict ? ", strict" : ""}): ${fileReports.length} file(s), ${totalCitations} citation(s), ${failures.length} issue(s).`
    );
    if (includeDisclaimer) {
      logOut(`Disclaimer: ${NON_PROFESSIONAL_ADVICE_DISCLAIMER.en}`);
      logOut(`Miễn trừ trách nhiệm: ${NON_PROFESSIONAL_ADVICE_DISCLAIMER.vi}`);
    }
  }

  return {
    exitCode: ok ? 0 : 1,
    filesAudited: fileReports.length,
    total: totalCitations,
    issues: failures.length,
    warnings,
    failures,
  };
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
  runPrecommitAudit()
    .then((res) => {
      process.exitCode = res.exitCode;
    })
    .catch((err) => {
      console.error(sanitizeSingleLineError(err instanceof Error ? err.message : String(err)));
      process.exitCode = 1;
    });
}
