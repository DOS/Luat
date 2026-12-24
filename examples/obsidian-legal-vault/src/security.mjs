/**
 * Security controls, strict URL allowlists, SSRF/redirect guards, vault path-traversal
 * & symlink guards, secret redaction, and pre-HTTP input validators for
 * `examples/obsidian-legal-vault`.
 *
 * Zero third-party runtime dependencies — Node.js built-ins only.
 *
 * @license Apache-2.0
 */

import { existsSync, lstatSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

export const DEFAULT_DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law";
export const LUAT_APP_ORIGIN_PREFIX = "https://luat.app/";
export const DVCQG_PORTAL_PREFIX = "https://dichvucong.gov.vn/";
export const USER_AGENT = "dos-law-obsidian-legal-vault/0.42.0";
export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_NOTE_BYTES = 2 * 1024 * 1024; // 2 MiB per Markdown note
export const MAX_URL_LENGTH = 2048;
export const VIETNAM_TIMEZONE = "Asia/Ho_Chi_Minh";

export const ALLOWED_DOS_HOSTS = Object.freeze(new Set(["api.dos.ai", "beta-api.dos.ai"]));
export const ALLOWED_LUAT_APP_HOSTS = Object.freeze(new Set(["luat.app"]));
export const ALLOWED_DVCQG_HOSTS = Object.freeze(new Set(["dichvucong.gov.vn"]));
export const ALLOWED_GOV_APEX_HOSTS = Object.freeze(new Set(["vbpl.vn", "quochoi.vn"]));
export const LOOPBACK_HOSTS = Object.freeze(new Set(["127.0.0.1", "localhost", "::1", "[::1]"]));

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en:
    "Not legal advice, not tax advice, and not professional advice. " +
    "Citation effectiveness, superseded-decree alerts, Administrative Procedures (TTHC), and HS/FTA tariff rates " +
    "are informational only; always verify official texts on https://luat.app/, https://dichvucong.gov.vn/, " +
    "or with Vietnam Customs / a licensed legal or tax professional before acting.",
  vi:
    "Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. " +
    "Kết quả rà soát hiệu lực trích dẫn, cảnh báo nghị định hết hiệu lực, Thủ tục hành chính (TTHC) và mã HS/FTA " +
    "chỉ mang tính tham khảo; luôn đối chiếu văn bản chính thức tại https://luat.app/, https://dichvucong.gov.vn/ " +
    "hoặc cơ quan Hải quan / luật sư, chuyên gia thuế trước khi quyết định.",
});

export const LEGAL_DOC_TYPES = Object.freeze(
  new Set([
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
  ])
);

const SEGMENT_DEPTH = Object.freeze({
  part: 1,
  app: 1,
  ch: 2,
  sec: 3,
  art: 4,
  cl: 5,
  pt: 6,
});

const ASCII_CONTROL_RE = /[\u0000-\u001F\u007F]/;
const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const URI_YEAR_RE = /^(?:19|20|21)\d{2}$/;
const URI_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const URI_SEGMENT_RE = /^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$/;
export const TTHC_PROCEDURE_CODE_RE = /^[1-9]\.\d{6}(?:\.[A-Za-z0-9]{1,12}){0,5}$/;
const HS_CODE_RAW_ALLOWED_RE = /^[0-9. ]+$/;
const HS_CODE_NORMALIZED_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;

/**
 * Formats a Date as `YYYY-MM-DD` in Vietnam time (`Asia/Ho_Chi_Minh`, UTC+7)
 * so runs before 07:00 Vietnam time evaluate today's Vietnam calendar date.
 */
export function formatVietnamIsoDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: VIETNAM_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

/**
 * Validates a strict ISO calendar date (`YYYY-MM-DD`), rejecting impossible dates like `2026-02-30`.
 */
export function validateIsoDate(rawDate, fieldName = "as_of_date") {
  if (typeof rawDate !== "string" || !ISO_DATE_RE.test(rawDate.trim())) {
    throw new Error(`${fieldName} must be an ISO date in YYYY-MM-DD format`);
  }
  const trimmed = rawDate.trim();
  const [y, m, d] = trimmed.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw new Error(`${fieldName} "${trimmed}" is not a valid calendar date`);
  }
  return trimmed;
}

/**
 * Redacts API keys, Bearer headers, webhook secrets, and caller-supplied secret literals
 * from all logs, notices, reports, and error outputs.
 */
export function redactSecrets(text, extraSecrets = []) {
  let out = String(text ?? "")
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]")
    .replace(/whsec_[A-Za-z0-9_.-]+/g, "whsec_[REDACTED]");

  const literals = Array.from(
    new Set(
      (Array.isArray(extraSecrets) ? extraSecrets : [])
        .flatMap((v) => (typeof v === "string" && v ? [v, v.trim()] : []))
        .filter((v) => v.length >= 4)
    )
  ).sort((a, b) => b.length - a.length);

  for (const secret of literals) {
    out = out.replaceAll(secret, "[REDACTED]");
  }
  return out;
}

function isPrivateIpv4Octets(a, b) {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function parseDottedIpv4(host) {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const nums = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums;
}

/**
 * Returns true if the hostname is a cloud metadata, link-local, or private RFC1918/ULA IP literal.
 */
export function isSsrfBlockedHost(hostname) {
  if (typeof hostname !== "string" || hostname.length === 0) {
    return true;
  }
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (
    normalized === "metadata.google.internal" ||
    normalized === "metadata.goog" ||
    normalized === "metadata" ||
    normalized === "instance-data"
  ) {
    return true;
  }

  // Block integer/hex/octal obfuscated IPv4 literals (e.g., 2852039166, 0x7f000001).
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(normalized)) {
    return true;
  }

  const ipv4 = parseDottedIpv4(normalized);
  if (ipv4) {
    return isPrivateIpv4Octets(ipv4[0], ipv4[1]);
  }

  if (normalized.includes(":")) {
    if (normalized === "::" || normalized === "0:0:0:0:0:0:0:0" || normalized === "::1") {
      return true;
    }
    if (
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe8") ||
      normalized.startsWith("fe9") ||
      normalized.startsWith("fea") ||
      normalized.startsWith("feb")
    ) {
      return true;
    }
    const v4MappedDotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(normalized);
    if (v4MappedDotted) {
      const mapped = parseDottedIpv4(v4MappedDotted[1]);
      return mapped ? isPrivateIpv4Octets(mapped[0], mapped[1]) : true;
    }
    const v4MappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(normalized);
    if (v4MappedHex) {
      const hi = parseInt(v4MappedHex[1], 16);
      const a = (hi >> 8) & 0xff;
      const b = hi & 0xff;
      return isPrivateIpv4Octets(a, b);
    }
  }

  return false;
}

export function isLoopbackHost(hostname) {
  const normalized = String(hostname ?? "").toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "127.0.0.1" || normalized === "localhost" || normalized === "::1";
}

function parseStrictBaseUrl(rawUrl, label) {
  if (typeof rawUrl !== "string") {
    throw new Error(`${label} must be a non-empty string`);
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    throw new Error(`${label} is empty, too long, or contains whitespace/control characters`);
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${label} is not a valid URL`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${label} must not contain embedded credentials`);
  }
  if (parsed.search || parsed.hash) {
    throw new Error(`${label} must not contain query parameters or fragments`);
  }
  if (parsed.pathname.includes("..") || trimmed.includes("..")) {
    throw new Error(`${label} must not contain path traversal segments`);
  }
  return parsed;
}

/**
 * Validates and normalizes the DOS Legal Core REST v1 base URL.
 * Strictly allows `https://api.dos.ai/v1/law` (or `beta-api.dos.ai`) on default port 443,
 * plus local loopback HTTP/HTTPS exclusively when `allowLoopback: true` for offline tests.
 */
export function validateDosLawBaseUrl(
  rawUrl = DEFAULT_DOS_LAW_BASE_URL,
  { allowLoopback = false } = {}
) {
  const parsed = parseStrictBaseUrl(rawUrl, "DOS_LAW_BASE_URL");
  const host = parsed.hostname.toLowerCase();
  const cleanPath = parsed.pathname.replace(/\/+$/, "");

  if (parsed.protocol === "https:" && ALLOWED_DOS_HOSTS.has(host)) {
    if (parsed.port && parsed.port !== "443") {
      throw new Error("DOS_LAW_BASE_URL must use default HTTPS port 443");
    }
    if (cleanPath !== "/v1/law") {
      throw new Error("DOS_LAW_BASE_URL path must be /v1/law");
    }
    return `${parsed.origin}${cleanPath}`;
  }

  if (
    allowLoopback &&
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    LOOPBACK_HOSTS.has(host)
  ) {
    if (cleanPath !== "/v1/law") {
      throw new Error("Loopback DOS_LAW_BASE_URL path must be /v1/law");
    }
    return `${parsed.origin}${cleanPath}`;
  }

  throw new Error(
    `DOS_LAW_BASE_URL host "${host}" or protocol "${parsed.protocol}" is not allowlisted (expected https://api.dos.ai/v1/law)`
  );
}

/**
 * Strictly validates a Luat.app portal URL (`https://luat.app/...`).
 * Returns normalized `href` or `null` if invalid or off-origin.
 */
export function sanitizeLuatAppUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    return null;
  }
  if (
    !ALLOWED_LUAT_APP_HOSTS.has(parsed.hostname.toLowerCase()) ||
    (parsed.port && parsed.port !== "443")
  ) {
    return null;
  }
  if (!parsed.href.startsWith(LUAT_APP_ORIGIN_PREFIX)) {
    return null;
  }
  return parsed.href;
}

/**
 * Strictly validates a DVCQG National Public Service Portal URL (`https://dichvucong.gov.vn/...`).
 * Returns normalized `href` or `null` if invalid or off-origin.
 */
export function sanitizeDvcqgUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    return null;
  }
  if (
    !ALLOWED_DVCQG_HOSTS.has(parsed.hostname.toLowerCase()) ||
    (parsed.port && parsed.port !== "443")
  ) {
    return null;
  }
  if (!parsed.href.startsWith(DVCQG_PORTAL_PREFIX)) {
    return null;
  }
  return parsed.href;
}

/**
 * Strictly validates an official legal source URL (`https://luat.app/`, `https://dichvucong.gov.vn/`,
 * `*.gov.vn`, `vbpl.vn`, `quochoi.vn`, or `https://api.dos.ai/`).
 */
export function sanitizeOfficialLegalUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    (parsed.port && parsed.port !== "443")
  ) {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (isLoopbackHost(host) || isSsrfBlockedHost(host)) {
    return null;
  }
  const isLuatApp = ALLOWED_LUAT_APP_HOSTS.has(host);
  const isDvcqg = ALLOWED_DVCQG_HOSTS.has(host);
  const isGovVn = host.endsWith(".gov.vn") && host.length > ".gov.vn".length;
  const isAllowedApex =
    ALLOWED_GOV_APEX_HOSTS.has(host) ||
    Array.from(ALLOWED_GOV_APEX_HOSTS).some((apex) => host.endsWith(`.${apex}`));
  const isDosApi = ALLOWED_DOS_HOSTS.has(host);

  if (!isLuatApp && !isDvcqg && !isGovVn && !isAllowedApex && !isDosApi) {
    return null;
  }
  return parsed.href;
}

/**
 * Validates Canonical ELI/AKN Vietnamese Legal URI syntax and returns an error reason string
 * or `null` if valid. Enforces strictly increasing structural hierarchy (`part`/`app` < `ch` < `sec` < `art` < `cl` < `pt`).
 */
export function validateCanonicalUriSyntax(rawCandidate) {
  if (typeof rawCandidate !== "string") {
    return "Canonical URI must be a non-empty string.";
  }
  const trimmed = rawCandidate.trim();
  const hashIdx = trimmed.indexOf("#");
  const uri = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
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
    const depth = SEGMENT_DEPTH[m[1]];
    if (depth <= lastDepth) {
      return `Invalid structural hierarchy order at "${seg}" (depth must strictly increase).`;
    }
    lastDepth = depth;
  }
  return null;
}

/**
 * Validates and returns a Canonical ELI/AKN URI (stripping optional `#fragment`).
 */
export function validateCanonicalUri(rawUri) {
  const err = validateCanonicalUriSyntax(rawUri);
  if (err) {
    throw new Error(`Invalid Canonical URI "${String(rawUri ?? "").slice(0, 80)}": ${err}`);
  }
  const trimmed = rawUri.trim();
  const hashIdx = trimmed.indexOf("#");
  return hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
}

/**
 * Builds an allowlisted `https://luat.app/law/<canonicalUri>` reference URL.
 */
export function buildLuatAppUriUrl(canonicalUri) {
  const valid = validateCanonicalUri(canonicalUri);
  return sanitizeLuatAppUrl(`https://luat.app/law/${valid}`);
}

/**
 * Strict pre-HTTP validator for DVCQG TTHC procedure codes (e.g., `1.001193`, `1.004602`, `2.002043.H26`).
 */
export function isValidTthcProcedureCode(raw) {
  if (typeof raw !== "string" || CONTROL_OR_SPACE_RE.test(raw)) {
    return false;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length < 8 ||
    trimmed.length > 64 ||
    trimmed.includes("..") ||
    trimmed.includes("/") ||
    trimmed.includes("\\")
  ) {
    return false;
  }
  return TTHC_PROCEDURE_CODE_RE.test(trimmed);
}

export function validateProcedureCode(raw) {
  if (!isValidTthcProcedureCode(raw)) {
    throw new Error(
      `Invalid DVCQG TTHC procedure code "${String(raw ?? "").slice(0, 64)}": expected format like 1.001193 or 2.002043.H26`
    );
  }
  return raw.trim();
}

/**
 * Normalizes a raw HS code input by trimming, stripping `.` and ASCII spaces,
 * and validating strict 2/4/6/8 ASCII digits. Returns `null` if invalid.
 */
export function normalizeHsCodeInput(raw) {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return null;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 32 ||
    trimmed.includes("..") ||
    !HS_CODE_RAW_ALLOWED_RE.test(trimmed)
  ) {
    return null;
  }
  const digits = trimmed.replace(/[. ]+/g, "");
  if (!HS_CODE_NORMALIZED_RE.test(digits)) {
    return null;
  }
  return digits;
}

export function formatHsCodeDigits(digits) {
  if (typeof digits !== "string") return "";
  if (digits.length === 8) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`;
  }
  if (digits.length === 6) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 6)}`;
  }
  return digits;
}

/**
 * Returns true if `targetPath` lies within `rootPath` (or equals it).
 */
export function isWithinVaultRoot(vaultRoot, targetPath) {
  const rel = relative(vaultRoot, targetPath);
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
 * - NUL bytes and control characters
 * - `..` path traversal segments
 * - absolute paths outside the vault
 * - existing symlinks or symlinked parent directories resolving outside `vaultRoot`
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

  if (mustExist) {
    if (!existsSync(candidateAbs)) {
      throw new Error(`Vault note not found: "${rawRelPath}"`);
    }
    const lstat = lstatSync(candidateAbs);
    const realTarget = realpathSync(candidateAbs);
    if (!isWithinVaultRoot(realVaultRoot, realTarget) || realTarget === realVaultRoot) {
      throw new Error(
        `Symlink escape blocked for "${rawRelPath}": target resolves outside vault root`
      );
    }
    if (lstat.isSymbolicLink() && !isWithinVaultRoot(realVaultRoot, realTarget)) {
      throw new Error(`Symlink escape blocked for "${rawRelPath}"`);
    }
    return {
      absPath: realTarget,
      relPath: relative(realVaultRoot, candidateAbs).replace(/\\/g, "/"),
    };
  }

  // For write targets that may not exist yet, verify the closest existing ancestor stays inside vaultRoot.
  if (existsSync(candidateAbs)) {
    const lstat = lstatSync(candidateAbs);
    if (lstat.isSymbolicLink()) {
      throw new Error(`Refusing to write through symlink inside vault: "${rawRelPath}"`);
    }
  }
  const realResolved = resolveWithExistingAncestor(candidateAbs);
  if (!isWithinVaultRoot(realVaultRoot, realResolved) || realResolved === realVaultRoot) {
    throw new Error(
      `Symlink/path traversal blocked for "${rawRelPath}": resolves outside vault root`
    );
  }

  return {
    absPath: realResolved,
    relPath: relative(realVaultRoot, realResolved).replace(/\\/g, "/"),
  };
}

async function readBoundedText(response, maxBytes) {
  const contentLengthHeader = response.headers?.get?.("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`Response exceeded maximum allowed size of ${maxBytes} bytes`);
    }
  }

  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error(`Response exceeded maximum allowed size of ${maxBytes} bytes`);
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`Response exceeded maximum allowed size of ${maxBytes} bytes`);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock?.();
  }

  return Buffer.concat(
    chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))
  ).toString("utf8");
}

/**
 * Executes a strict JSON HTTP request with:
 * - expected-origin pin & SSRF host check
 * - `redirect: "manual"` (all 3xx & opaque redirects rejected fail-closed)
 * - `AbortSignal.timeout(timeoutMs)`
 * - bounded response body size (`maxResponseBytes`)
 * - secret redaction on every error path
 */
export async function fetchJsonStrict(
  url,
  {
    method = "GET",
    headers = {},
    body = undefined,
    expectedOrigin = null,
    allowLoopback = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    secretsToRedact = [],
    fetchImpl = globalThis.fetch,
  } = {}
) {
  if (typeof fetchImpl !== "function") {
    throw new Error("Global fetch API is unavailable (requires Node.js >= 20)");
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Invalid HTTP request URL");
  }

  if (parsed.username || parsed.password) {
    throw new Error("HTTP request URL must not contain embedded credentials");
  }

  const host = parsed.hostname.toLowerCase();
  const loopback = isLoopbackHost(host);
  if (parsed.protocol === "http:") {
    if (!allowLoopback || !loopback) {
      throw new Error(`Plain http:// blocked by SSRF guard for host "${host}"`);
    }
  } else if (parsed.protocol === "https:") {
    if (!loopback && isSsrfBlockedHost(host)) {
      throw new Error(`SSRF guard blocked private, link-local, or metadata host "${host}"`);
    }
    if (loopback && !allowLoopback) {
      throw new Error(`Loopback host "${host}" is disabled unless allowLoopback is set`);
    }
  } else {
    throw new Error(`Unsupported protocol "${parsed.protocol}"`);
  }

  if (expectedOrigin && parsed.origin !== expectedOrigin) {
    throw new Error(`Origin mismatch blocked by SSRF guard: expected ${expectedOrigin}`);
  }

  const reqHeaders = {
    Accept: "application/json",
    "User-Agent": USER_AGENT,
    ...headers,
  };

  const init = {
    method,
    headers: reqHeaders,
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  };

  if (body !== undefined) {
    reqHeaders["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetchImpl(parsed.toString(), init);
  } catch (err) {
    throw new Error(
      redactSecrets(`HTTP ${method} ${parsed.origin}${parsed.pathname} failed: ${err?.message || String(err)}`, secretsToRedact)
    );
  }

  if (
    response.type === "opaqueredirect" ||
    (response.status >= 300 && response.status < 400)
  ) {
    throw new Error(
      redactSecrets(
        `HTTP ${method} ${parsed.origin}${parsed.pathname} blocked: unexpected redirect (${response.status}) is not permitted`,
        secretsToRedact
      )
    );
  }

  let rawText;
  try {
    rawText = await readBoundedText(response, maxResponseBytes);
  } catch (err) {
    throw new Error(redactSecrets(err?.message || String(err), secretsToRedact));
  }

  let data = null;
  if (rawText.trim()) {
    try {
      data = JSON.parse(rawText);
    } catch (err) {
      if (response.ok) {
        throw new Error(
          redactSecrets(
            `Invalid JSON response from ${method} ${parsed.origin}${parsed.pathname}: ${err?.message || String(err)}`,
            secretsToRedact
          )
        );
      }
      data = null;
    }
  }

  return { status: response.status, ok: response.ok, data, rawText };
}
