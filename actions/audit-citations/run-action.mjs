#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  lstatSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_BASE_URL = "https://api.dos.ai/v1/law";
const MAX_CLI_OUTPUT_BYTES = 16 * 1024 * 1024;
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
 * Allows HTTPS or local loopback HTTP URLs without embedded credentials.
 */
export function isAllowedEndpointUrl(raw) {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  if (parsed.protocol === "https:") {
    return true;
  }
  if (parsed.protocol === "http:") {
    const host = parsed.hostname.toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  }
  return false;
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

  if (pathsRaw.trim().length === 0) {
    throw new Error("Input 'paths' is required and must contain at least one file or glob.");
  }

  if (asOfDate && !isValidIsoDate(asOfDate)) {
    throw new Error(`Invalid 'as-of-date': expected YYYY-MM-DD, got "${asOfDate}".`);
  }

  if (!isAllowedEndpointUrl(rawBaseUrl)) {
    throw new Error(
      `Invalid 'base-url': must use https:// or local loopback http://127.0.0.1 / http://localhost without embedded credentials.`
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

function expandBraces(pattern) {
  const match = /\{([^{}]+)\}/.exec(pattern);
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

function globToRegExp(pattern) {
  const normalized = pattern.replace(/^\.\//, "");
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
  const visitedRealDirs = new Set();

  function walk(currentDir, currentRelPosix) {
    let realDir;
    try {
      realDir = realpathSync(currentDir);
    } catch {
      return;
    }
    if (!isWithinWorkspace(workspaceRoot, realDir) || visitedRealDirs.has(realDir)) {
      return;
    }
    visitedRealDirs.add(realDir);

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
        // Ignore symlinks escaping the workspace during glob walks.
        continue;
      }

      if (targetStat.isDirectory()) {
        walk(childAbs, childRel);
      } else if (targetStat.isFile() && (lstat.isFile() || lstat.isSymbolicLink())) {
        files.push({ absPath: realTarget, relPath: childRel });
      }
    }
  }

  const startRel = relative(workspaceRoot, startDir).replace(/\\/g, "/");
  walk(startDir, startRel);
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
    const rawSegments = posixRaw.split("/");
    if (rawSegments.includes("..")) {
      throw new Error(
        `Path traversal blocked for "${rawToken}": '..' segments outside or within paths are disallowed.`
      );
    }

    let workspaceRelToken;
    if (isAbsolute(rawToken) || posixRaw.startsWith("/") || /^[A-Za-z]:/.test(rawToken)) {
      const candidateAbs = resolve(rawToken);
      if (!isWithinWorkspace(workspaceRoot, candidateAbs) || candidateAbs === workspaceRoot) {
        throw new Error(
          `Path traversal blocked for "${rawToken}": path resolves outside workspace root.`
        );
      }
      workspaceRelToken = relative(workspaceRoot, candidateAbs).replace(/\\/g, "/");
    } else {
      workspaceRelToken = posixRaw.replace(/^\.\//, "").replace(/\/+$/, "");
      if (!workspaceRelToken || workspaceRelToken === ".") {
        throw new Error(`Invalid path "${rawToken}": expected a file or glob pattern.`);
      }
    }

    const patterns = expandBraces(workspaceRelToken);
    for (const pattern of patterns) {
      if (pattern.split("/").includes("..")) {
        throw new Error(`Path traversal blocked for "${rawToken}".`);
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
      const candidates = walkWorkspaceFiles(startDir, workspaceRoot, explicitAllowDir);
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

/**
 * Resolves local `sdks/typescript/dist/cli.js` when present or `npx @dos.ai/law` fallback.
 */
export function resolveCliInvocation({
  workspaceRoot,
  actionDir = dirname(fileURLToPath(import.meta.url)),
  exists = existsSync,
}) {
  const workspaceCli = resolve(workspaceRoot, "sdks/typescript/dist/cli.js");
  if (exists(workspaceCli)) {
    return {
      command: process.execPath,
      baseArgs: [workspaceCli],
      source: "workspace",
      cliPath: workspaceCli,
    };
  }

  const actionRepoCli = resolve(actionDir, "../../sdks/typescript/dist/cli.js");
  if (exists(actionRepoCli)) {
    return {
      command: process.execPath,
      baseArgs: [actionRepoCli],
      source: "action-repo",
      cliPath: actionRepoCli,
    };
  }

  return {
    command: process.platform === "win32" ? "npx.cmd" : "npx",
    baseArgs: ["--yes", "--package", "@dos.ai/law", "dos-law-check"],
    source: "npx",
    cliPath: null,
  };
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
  const refUri = item.resolvedUri ?? item.canonicalUri;
  const parts = [`[${item.status}]`, `"${item.matchedText}"`];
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
}) {
  const modeLabel =
    mode === "offline"
      ? "Offline syntax & Canonical URI extraction"
      : `Live verification (as of \`${asOfDate ?? "today"}\`)`;
  const lines = [
    "### DOS Legal Citation Audit",
    "",
    `- **Mode:** ${modeLabel}`,
    `- **Files audited:** ${fileResults.length}`,
    `- **Total citations:** ${total} | **Verified:** ${verified} | **Issues:** ${issues}`,
    "",
  ];

  const rows = [];
  for (const fileRes of fileResults) {
    for (const item of fileRes.report.citations ?? []) {
      rows.push({
        file: fileRes.relPath,
        lines: Array.isArray(item.lines) && item.lines.length > 0 ? item.lines.join(", ") : "1",
        citation: item.matchedText,
        status: item.status,
        detail:
          item.resolvedUri ??
          item.canonicalUri ??
          item.error ??
          item.effectivenessStatus ??
          item.docType,
      });
    }
  }

  if (rows.length === 0) {
    lines.push("_No Vietnamese legal citations detected in the audited files._", "");
    return lines.join("\n");
  }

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
      `_Showing first ${MAX_SUMMARY_ROWS} of ${rows.length} unique citations._`
    );
  }
  lines.push("");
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

/**
 * Executes the audit-citations GitHub Action workflow.
 */
export async function runAction(options = {}) {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const stdout = options.stdout ?? ((line) => console.log(line));
  const stderr = options.stderr ?? ((line) => console.error(line));
  const execCli = options.execFileSyncImpl ?? execFileSync;

  let inputs;
  try {
    inputs = parseActionInputs(env);
  } catch (err) {
    const msg = redactSecrets(err instanceof Error ? err.message : String(err));
    stdout(formatAnnotation("error", msg, { title: "Citation Audit Configuration Error" }));
    stderr(msg);
    return { exitCode: 1, total: 0, verified: 0, issues: 0 };
  }

  const secretList = inputs.apiKey ? [inputs.apiKey] : [];
  const logOut = (line) => stdout(redactSecrets(line, secretList));
  const logErr = (line) => stderr(redactSecrets(line, secretList));

  let resolved;
  try {
    const workspaceDir = env.GITHUB_WORKSPACE?.trim() || cwd;
    resolved = resolveWorkspacePaths(inputs.pathsRaw, workspaceDir);
  } catch (err) {
    const msg = redactSecrets(err instanceof Error ? err.message : String(err), secretList);
    logOut(formatAnnotation("error", msg, { title: "Citation Audit Path Error" }));
    logErr(msg);
    return { exitCode: 1, total: 0, verified: 0, issues: 0 };
  }

  for (const pattern of resolved.unmatchedPatterns) {
    logOut(
      formatAnnotation("warning", `No workspace files matched pattern "${pattern}".`, {
        title: "Citation Audit",
      })
    );
  }

  const offline = !inputs.apiKey;
  const invocation = resolveCliInvocation({
    workspaceRoot: resolved.workspaceRoot,
    ...(options.actionDir ? { actionDir: options.actionDir } : {}),
  });

  const childEnv = { ...env };
  if (offline) {
    delete childEnv.DOS_API_KEY;
  } else {
    childEnv.DOS_API_KEY = inputs.apiKey;
  }

  const fileResults = [];
  let total = 0;
  let verified = 0;
  let issues = 0;
  let detectedAsOfDate = inputs.asOfDate;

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
      rawStdout = execCli(invocation.command, cliArgs, {
        cwd: resolved.workspaceRoot,
        env: childEnv,
        encoding: "utf8",
        maxBuffer: MAX_CLI_OUTPUT_BYTES,
        shell: false,
      });
    } catch (err) {
      const errStderr =
        err && typeof err === "object" && "stderr" in err && err.stderr
          ? String(err.stderr)
          : "";
      const errMsg = err instanceof Error ? err.message : String(err);
      const safeErr = redactSecrets(errStderr.trim() || errMsg, secretList);
      logOut(
        formatAnnotation("error", `Failed to audit "${file.relPath}": ${safeErr}`, {
          file: file.relPath,
          line: 1,
          title: "Citation Audit Execution Error",
        })
      );
      logErr(`Error auditing ${file.relPath}: ${safeErr}`);
      return { exitCode: 1, total, verified, issues };
    }

    let report;
    try {
      report = JSON.parse(String(rawStdout).trim());
    } catch (err) {
      const parseMsg = `Invalid JSON output from dos-law-check for "${file.relPath}": ${
        err instanceof Error ? err.message : String(err)
      }`;
      logOut(
        formatAnnotation("error", parseMsg, {
          file: file.relPath,
          line: 1,
          title: "Citation Audit Output Error",
        })
      );
      logErr(parseMsg);
      return { exitCode: 1, total, verified, issues };
    }

    if (report.asOfDate && !detectedAsOfDate) {
      detectedAsOfDate = report.asOfDate;
    }

    fileResults.push({ relPath: file.relPath, report });
    const citations = Array.isArray(report.citations) ? report.citations : [];
    total += typeof report.uniqueCitations === "number" ? report.uniqueCitations : citations.length;

    for (const item of citations) {
      const line = Array.isArray(item.lines) && item.lines.length > 0 ? item.lines[0] : 1;
      const msg = redactSecrets(formatCitationMessage(item), secretList);

      if (item.invalid) {
        issues += 1;
        logOut(
          formatAnnotation(inputs.failOnError ? "error" : "warning", msg, {
            file: file.relPath,
            line,
            title: `Citation Audit (${item.status})`,
          })
        );
      } else {
        if (report.mode === "live" && item.status !== "EXTRACTED") {
          verified += 1;
        }
        if (
          item.status === "AMENDED" ||
          (Array.isArray(item.warnings) && item.warnings.length > 0)
        ) {
          logOut(
            formatAnnotation("warning", msg, {
              file: file.relPath,
              line,
              title: `Citation Audit (${item.status})`,
            })
          );
        }
      }
    }
  }

  writeGithubOutputs(env.GITHUB_OUTPUT, { total, verified, issues });

  if (inputs.summary) {
    const md = redactSecrets(
      renderStepSummary({
        mode: offline ? "offline" : "live",
        asOfDate: detectedAsOfDate,
        fileResults,
        total,
        verified,
        issues,
      }),
      secretList
    );
    writeGithubSummary(env.GITHUB_STEP_SUMMARY, md);
  }

  const exitCode = inputs.failOnError && issues > 0 ? 1 : 0;
  return { exitCode, total, verified, issues };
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
  runAction().then((res) => {
    process.exit(res.exitCode);
  });
}
