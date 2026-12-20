#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { appendFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_BASE_URL = "https://api.dos.ai/v1/law";
const ACTION_USER_AGENT = "dos-legal-watch-digest/0.19.0";
const MAX_WATCHED_URIS = 100;
const MAX_SUMMARY_ROWS = 100;
const MAX_PRECEDENT_ROWS = 50;
const IMPACT_WINDOW_DAYS = 30;
const REQUEST_TIMEOUT_MS = 20_000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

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
const CONSOLIDATED_URI_PREFIX_RE = /^vn\/vbhn\//i;
const CONSOLIDATED_DOC_NUMBER_RE = /(?:^|[\/\s-])vbhn(?:[\/\s-]|$)/i;

const VALID_EFFECTIVENESS_STATUSES = new Set([
  "effective",
  "amended",
  "expired",
  "not_yet_effective",
]);
const VALID_IMPACT_BASES = new Set([
  "mapped_obligations",
  "unmapped_text_change",
  "no_change",
]);
const VALID_CASE_LAW_STATUSES = new Set(["active", "superseded", "revoked"]);
const CASE_LAW_SOURCE_URL_PREFIX = "https://anle.toaan.gov.vn/";

/**
 * Redacts API keys, Bearer tokens, and webhook secrets from log/summary/output strings.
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

export function getTodayUtcPlus7(now = new Date()) {
  const shifted = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

export function subtractIsoDays(isoDate, days) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d - days));
  return dt.toISOString().slice(0, 10);
}

function isBlockedPrivateOrMetadataHost(normalizedHost) {
  if (
    normalizedHost === "metadata.google.internal" ||
    normalizedHost === "metadata.goog"
  ) {
    return true;
  }
  // IPv4 private, link-local (including 169.254.169.254), and unspecified ranges.
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(normalizedHost);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  // IPv6 bracketed literals: unique-local (fc00::/7), link-local (fe80::/10),
  // IPv4-mapped (::ffff:*), unspecified (::), and AWS IMDSv2 (fd00:ec2::254).
  const unbracketed =
    normalizedHost.startsWith("[") && normalizedHost.endsWith("]")
      ? normalizedHost.slice(1, -1)
      : normalizedHost;
  if (unbracketed.includes(":")) {
    if (
      unbracketed === "::" ||
      unbracketed === "::1" ||
      unbracketed.startsWith("fc") ||
      unbracketed.startsWith("fd") ||
      unbracketed.startsWith("fe8") ||
      unbracketed.startsWith("fe9") ||
      unbracketed.startsWith("fea") ||
      unbracketed.startsWith("feb") ||
      unbracketed.startsWith("::ffff:")
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Allows public HTTPS URLs or local loopback HTTP URLs without embedded credentials,
 * query strings, fragments, or private/link-local/metadata IP literals.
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
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return false;
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (parsed.protocol === "http:") {
    return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  }
  if (parsed.protocol === "https:") {
    if (host === "localhost" || isBlockedPrivateOrMetadataHost(host)) {
      return false;
    }
    return true;
  }
  return false;
}

/**
 * Parses and validates a Vietnamese Canonical ELI/AKN URI.
 * Returns `{ raw, docType, year, normalizedNumber, docUri, segments, isDocumentUri }` or `{ error }`.
 */
export function parseCanonicalUri(rawUri) {
  if (typeof rawUri !== "string") {
    return { error: "Canonical URI must be a string." };
  }
  const uri = rawUri;
  if (
    uri !== uri.trim() ||
    uri.length < 8 ||
    uri.length > 256 ||
    uri.includes("..") ||
    uri.includes("//") ||
    uri.includes("\\") ||
    uri.includes("#") ||
    uri.includes("?")
  ) {
    return { error: "Canonical URI length or path syntax is invalid." };
  }
  const parts = uri.split("/");
  if (parts.length < 4) {
    return { error: "Canonical URI must follow vn/{doc_type}/{year}/{normalized_number}." };
  }
  const [country, docType, yearStr, normalizedNumber, ...segments] = parts;
  if (country !== "vn") {
    return { error: "Canonical URI country prefix must be 'vn'." };
  }
  if (!LEGAL_DOC_TYPES.has(docType)) {
    return { error: `Unknown Canonical URI doc_type "${docType}".` };
  }
  if (!URI_YEAR_RE.test(yearStr)) {
    return { error: `Invalid Canonical URI year "${yearStr}" (expected 1900..2199).` };
  }
  if (!URI_SLUG_RE.test(normalizedNumber)) {
    return { error: `Invalid normalized document number slug "${normalizedNumber}".` };
  }
  let lastDepth = 0;
  const parsedSegments = [];
  for (const seg of segments) {
    const m = URI_SEGMENT_RE.exec(seg);
    if (!m) {
      return { error: `Invalid structural segment "${seg}" in Canonical URI.` };
    }
    const prefix = m[1];
    const id = m[2];
    const depth = SEGMENT_DEPTH[prefix];
    if (depth <= lastDepth) {
      return {
        error: `Invalid structural hierarchy order at "${seg}" (depth must strictly increase).`,
      };
    }
    lastDepth = depth;
    parsedSegments.push({ prefix, id });
  }
  const docUri = `vn/${docType}/${yearStr}/${normalizedNumber}`;
  return {
    raw: uri,
    docType,
    year: Number(yearStr),
    normalizedNumber,
    docUri,
    segments: parsedSegments,
    isDocumentUri: parsedSegments.length === 0,
  };
}

/**
 * Returns true if the URI or document number refers to a Vietnamese consolidated text (VBHN).
 */
export function isConsolidatedLegalDocRef(docUri, docNumber) {
  const trimmedUri = typeof docUri === "string" ? docUri.trim() : "";
  if (trimmedUri.length > 0) {
    if (CONSOLIDATED_URI_PREFIX_RE.test(trimmedUri)) {
      return true;
    }
    const parsed = parseCanonicalUri(trimmedUri);
    if (!parsed.error && parsed.docType === "vbhn") {
      return true;
    }
  }
  const trimmedNumber = typeof docNumber === "string" ? docNumber.trim() : "";
  if (trimmedNumber.length > 0) {
    return CONSOLIDATED_DOC_NUMBER_RE.test(trimmedNumber);
  }
  return false;
}

/**
 * Splits newline/comma-separated Canonical URIs and deduplicates while preserving order.
 */
export function parseDocUrisInput(raw) {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new Error("Input 'doc-uris' is required and must contain at least one Canonical URI.");
  }
  const tokens = raw
    .split(/[\r\n,]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (tokens.length === 0) {
    throw new Error("Input 'doc-uris' is required and must contain at least one Canonical URI.");
  }

  const unique = [];
  const seen = new Set();
  for (const token of tokens) {
    if (!seen.has(token)) {
      seen.add(token);
      unique.push(token);
    }
  }

  if (unique.length > MAX_WATCHED_URIS) {
    throw new Error(
      `Input 'doc-uris' exceeds maximum limit of ${MAX_WATCHED_URIS} unique URIs (got ${unique.length}).`
    );
  }

  const parsedList = [];
  const invalidEntries = [];
  for (const uri of unique) {
    const parsed = parseCanonicalUri(uri);
    if (parsed.error) {
      invalidEntries.push(`"${uri}" (${parsed.error})`);
    } else {
      parsedList.push(parsed);
    }
  }

  if (invalidEntries.length > 0) {
    throw new Error(`Malformed Canonical ELI/AKN URI(s): ${invalidEntries.join("; ")}`);
  }

  return parsedList;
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
  const docUrisRaw = getInputEnv(env, "doc-uris") ?? "";
  const asOfDate = (getInputEnv(env, "as-of-date") ?? "").trim();
  const includePrecedents = parseBooleanInput(
    getInputEnv(env, "include-precedents"),
    true,
    "include-precedents"
  );
  const includeImpact = parseBooleanInput(
    getInputEnv(env, "include-impact"),
    true,
    "include-impact"
  );
  const apiKey = (getInputEnv(env, "api-key") ?? "").trim();
  const rawBaseUrl = (getInputEnv(env, "base-url") ?? "").trim() || DEFAULT_BASE_URL;
  const failOnChanges = parseBooleanInput(
    getInputEnv(env, "fail-on-changes"),
    false,
    "fail-on-changes"
  );
  const summary = parseBooleanInput(getInputEnv(env, "summary"), true, "summary");
  const requireLive = parseBooleanInput(
    getInputEnv(env, "require-live"),
    false,
    "require-live"
  );

  const parsedUris = parseDocUrisInput(docUrisRaw);

  if (asOfDate && !isValidIsoDate(asOfDate)) {
    throw new Error(`Invalid 'as-of-date': expected YYYY-MM-DD, got "${asOfDate}".`);
  }

  if (!isAllowedEndpointUrl(rawBaseUrl)) {
    throw new Error(
      "Invalid 'base-url': must use public https:// or local loopback http://127.0.0.1 / http://localhost / http://[::1] without embedded credentials, query strings, or private/metadata IP literals."
    );
  }

  if (requireLive && !apiKey) {
    throw new Error(
      "Input 'require-live' is true, but 'api-key' was not provided. Failing closed without running offline fallback."
    );
  }

  return {
    parsedUris,
    asOfDate: asOfDate || undefined,
    includePrecedents,
    includeImpact,
    apiKey: apiKey || undefined,
    baseUrl: rawBaseUrl.replace(/\/+$/, ""),
    failOnChanges,
    summary,
    requireLive,
  };
}

/**
 * Separates operative amending acts from non-operative VBHN consolidated reference documents.
 */
export function separateOperativeFromConsolidated(diffSummary) {
  const operativeActs = [];
  const consolidatedRefs = [];
  const seenConsolidated = new Set();

  const pushConsolidated = (docUri, docNumber, effectiveDate) => {
    const uri = typeof docUri === "string" && docUri.trim() ? docUri.trim() : null;
    const num = typeof docNumber === "string" && docNumber.trim() ? docNumber.trim() : null;
    if (!uri && !num) return;
    const key = `${uri ?? ""}|${num ?? ""}`;
    if (seenConsolidated.has(key)) return;
    seenConsolidated.add(key);
    consolidatedRefs.push({
      doc_uri: uri,
      doc_number: num,
      effective_date:
        typeof effectiveDate === "string" && effectiveDate.trim() ? effectiveDate.trim() : null,
      non_operative_reference: true,
    });
  };

  if (diffSummary && typeof diffSummary === "object") {
    const rawActs = Array.isArray(diffSummary.operative_amending_acts)
      ? diffSummary.operative_amending_acts
      : [];
    for (const act of rawActs) {
      if (!act || typeof act !== "object") continue;
      if (isConsolidatedLegalDocRef(act.doc_uri, act.doc_number)) {
        // Fail closed: never present a VBHN as an operative amending act.
        pushConsolidated(act.doc_uri, act.doc_number, act.effective_date);
      } else {
        operativeActs.push({
          doc_uri: typeof act.doc_uri === "string" ? act.doc_uri : null,
          doc_number: typeof act.doc_number === "string" ? act.doc_number : null,
          effective_date: typeof act.effective_date === "string" ? act.effective_date : null,
          relation_type: typeof act.relation_type === "string" ? act.relation_type : null,
          affected_node_uris: Array.isArray(act.affected_node_uris) ? act.affected_node_uris : [],
        });
      }
    }

    // Fall back to optional legacy scalar amending_doc_* if operative_amending_acts was empty.
    if (
      operativeActs.length === 0 &&
      (diffSummary.amending_doc_uri || diffSummary.amending_doc_number)
    ) {
      if (isConsolidatedLegalDocRef(diffSummary.amending_doc_uri, diffSummary.amending_doc_number)) {
        pushConsolidated(
          diffSummary.amending_doc_uri,
          diffSummary.amending_doc_number,
          diffSummary.amendment_effective_date
        );
      } else {
        operativeActs.push({
          doc_uri:
            typeof diffSummary.amending_doc_uri === "string" ? diffSummary.amending_doc_uri : null,
          doc_number:
            typeof diffSummary.amending_doc_number === "string"
              ? diffSummary.amending_doc_number
              : null,
          effective_date:
            typeof diffSummary.amendment_effective_date === "string"
              ? diffSummary.amendment_effective_date
              : null,
          relation_type: null,
          affected_node_uris: [],
        });
      }
    }

    if (
      diffSummary.consolidated_source_doc_uri ||
      diffSummary.consolidated_source_doc_number
    ) {
      pushConsolidated(
        diffSummary.consolidated_source_doc_uri,
        diffSummary.consolidated_source_doc_number,
        diffSummary.consolidated_source_effective_date
      );
    }
  }

  return { operativeActs, consolidatedRefs };
}

/**
 * Validates a Supreme People's Court Precedent (Án lệ TANDTC) summary item.
 */
export function validateCaseLawPrecedent(item) {
  if (!item || typeof item !== "object") {
    throw new Error("Invalid case-law precedent item: expected JSON object.");
  }
  const sourceUrl = typeof item.source_url === "string" ? item.source_url.trim() : "";
  if (!sourceUrl.startsWith(CASE_LAW_SOURCE_URL_PREFIX)) {
    throw new Error(
      `Invalid case-law precedent source_url "${sourceUrl}": must start with "${CASE_LAW_SOURCE_URL_PREFIX}".`
    );
  }
  const status = typeof item.status === "string" ? item.status.trim() : "";
  if (!VALID_CASE_LAW_STATUSES.has(status)) {
    throw new Error(
      `Invalid case-law precedent status "${status}": expected one of active, superseded, revoked.`
    );
  }
  return {
    slug: typeof item.slug === "string" ? item.slug : "",
    precedent_number: typeof item.precedent_number === "string" ? item.precedent_number : "",
    title: typeof item.title === "string" ? item.title : "",
    status,
    domain_slug: typeof item.domain_slug === "string" ? item.domain_slug : "",
    effective_date: typeof item.effective_date === "string" ? item.effective_date : null,
    source_url: sourceUrl,
  };
}

async function fetchJson({ url, method, apiKey, body, fetchImpl, secretList }) {
  const headers = {
    Accept: "application/json",
    Authorization: `Bearer ${apiKey}`,
    "User-Agent": ACTION_USER_AGENT,
  };
  const init = {
    method,
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetchImpl(url, init);
  } catch (err) {
    const safeMsg = sanitizeSingleLineError(
      err instanceof Error ? err.message : String(err),
      secretList
    );
    throw new Error(`Request failed (${method} ${url}): ${safeMsg}`);
  }

  const rawText = await res.text();
  if (!res.ok) {
    const snippet = sanitizeSingleLineError(rawText.slice(0, 300), secretList);
    throw new Error(
      `Upstream API error ${res.status} (${method} ${url})${snippet ? `: ${snippet}` : ""}`
    );
  }

  try {
    return JSON.parse(rawText);
  } catch (err) {
    const safeMsg = sanitizeSingleLineError(
      err instanceof Error ? err.message : String(err),
      secretList
    );
    throw new Error(`Invalid JSON response from ${method} ${url}: ${safeMsg}`);
  }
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

/**
 * Renders a bilingual (EN / VI) Markdown digest table for `$GITHUB_STEP_SUMMARY`.
 */
export function renderStepSummary(report) {
  const isOffline = report.mode === "offline";
  const modeLabel = isOffline
    ? "Offline Canonical URI validation / Kiểm tra cú pháp URI ngoại tuyến"
    : `Live Legal Watch (${report.as_of_date}) / Giám sát pháp lý trực tiếp (${report.as_of_date})`;

  const lines = [
    "### DOS Legal Watch Digest / Bản tin Giám sát Pháp lý DOS",
    "",
    `- **Mode / Chế độ:** ${modeLabel}`,
  ];
  if (!isOffline && report.impact_window) {
    lines.push(
      `- **Watch Window / Khung theo dõi:** \`${report.impact_window.date_a}\` → \`${report.impact_window.date_b}\``
    );
  }
  lines.push(
    `- **Watched / Theo dõi:** ${report.watched} | **Changed / Có thay đổi:** ${report.changed} | **Precedents / Án lệ:** ${report.precedents}`,
    ""
  );

  if (report.fatal_error) {
    lines.push(`> **Error / Lỗi:** ${escapeMarkdownCell(report.fatal_error)}`, "");
  }

  const items = Array.isArray(report.items) ? report.items : [];
  if (items.length === 0) {
    lines.push("_No Canonical URIs processed / Không có Canonical URI nào được xử lý._", "");
    return lines.join("\n");
  }

  lines.push(
    "| Canonical URI | Effectiveness / Hiệu lực | Impact & Operative Acts / Tác động & VB sửa đổi | VBHN Reference (Non-operative) / Tham chiếu VBHN | Precedents / Án lệ |"
  );
  lines.push("| --- | --- | --- | --- | --- |");

  const displayed = items.slice(0, MAX_SUMMARY_ROWS);
  for (const item of displayed) {
    let effCell;
    if (item.error) {
      effCell = `**ERROR:** ${escapeMarkdownCell(item.error)}`;
    } else if (isOffline) {
      effCell = item.is_consolidated_ref ? "OFFLINE (VBHN ref)" : "OFFLINE_VALIDATED";
    } else if (item.effectiveness) {
      const recentEdges = item.effectiveness.recent_modifying_edges_count ?? 0;
      const totalEdges = item.effectiveness.modifying_edges_count ?? 0;
      const statusEscaped = escapeMarkdownCell(item.effectiveness.effectiveness_status);
      if (recentEdges > 0) {
        effCell = `**${statusEscaped}** (${recentEdges} recent / ${totalEdges} total edge(s))`;
      } else if (totalEdges > 0) {
        effCell = `**${statusEscaped}** (${totalEdges} historical edge(s))`;
      } else {
        effCell = `**${statusEscaped}**`;
      }
    } else {
      effCell = "—";
    }

    let impactCell = "—";
    let vbhnCell = "—";
    if (item.impact) {
      const basis = escapeMarkdownCell(item.impact.impact_basis ?? "unknown");
      const level = escapeMarkdownCell(item.impact.impact_level ?? "unknown");
      const opActs = (item.impact.operative_amending_acts ?? [])
        .map((a) => escapeMarkdownCell(a.doc_number || a.doc_uri))
        .filter(Boolean);
      const parts = [`${level} (\`${basis}\`)`];
      if (opActs.length > 0) {
        parts.push(`Operative: ${opActs.join(", ")}`);
      }
      if (item.impact.impact_basis === "unmapped_text_change") {
        parts.push("Review required / Cần rà soát");
      }
      impactCell = parts.join(" · ");

      const refs = (item.impact.consolidated_reference_docs ?? [])
        .map((r) => escapeMarkdownCell(r.doc_number || r.doc_uri))
        .filter(Boolean);
      if (refs.length > 0) {
        vbhnCell = `${refs.join(", ")} (VBHN ref only)`;
      }
    } else if (item.is_consolidated_ref) {
      vbhnCell = "VBHN reference URI";
    }

    const precList = Array.isArray(item.precedents) ? item.precedents : [];
    const precCell = isOffline
      ? "0 (offline)"
      : precList.length > 0
        ? escapeMarkdownCell(
            precList
              .slice(0, 3)
              .map((p) => `${p.precedent_number || p.slug} (${p.status})`)
              .join(", ") + (precList.length > 3 ? ` +${precList.length - 3}` : "")
          )
        : "0";

    lines.push(
      `| \`${escapeMarkdownCell(item.uri)}\` | ${effCell} | ${impactCell} | ${vbhnCell} | ${precCell} |`
    );
  }

  if (items.length > MAX_SUMMARY_ROWS) {
    lines.push(
      "",
      `_Showing first ${MAX_SUMMARY_ROWS} of ${items.length} watched URIs._`
    );
  }

  // Render deduplicated precedents table if any were returned in live mode.
  const uniquePrecedents = new Map();
  for (const item of items) {
    for (const p of item.precedents ?? []) {
      const key = p.slug || p.precedent_number || p.source_url;
      if (!uniquePrecedents.has(key)) {
        uniquePrecedents.set(key, p);
      }
    }
  }
  if (uniquePrecedents.size > 0) {
    lines.push(
      "",
      "#### Linked Supreme People's Court Precedents / Án lệ TANDTC liên quan",
      "",
      "| Precedent / Số án lệ | Status / Trạng thái | Domain / Lĩnh vực | Official Source / Nguồn chính thức |",
      "| --- | --- | --- | --- |"
    );
    const precRows = Array.from(uniquePrecedents.values()).slice(0, MAX_PRECEDENT_ROWS);
    for (const p of precRows) {
      lines.push(
        `| ${escapeMarkdownCell(p.precedent_number || p.slug)} — ${escapeMarkdownCell(p.title)} | **${escapeMarkdownCell(p.status)}** | \`${escapeMarkdownCell(p.domain_slug)}\` | ${escapeMarkdownCell(p.source_url)} |`
      );
    }
  }

  lines.push(
    "",
    "> **Legal Notice / Lưu ý pháp lý:** Consolidated texts (`VBHN`, `consolidated_source_doc_*`) are administrative references only and never operative amending acts. Regulatory impact outputs require qualified human legal review (`human_review_required: true`). / *Văn bản hợp nhất (VBHN) chỉ mang tính tham chiếu, không có hiệu lực sửa đổi độc lập. Kết quả đánh giá tác động cần luật sư/chuyên gia pháp chế rà soát.*",
    ""
  );
  return lines.join("\n");
}

function generateSafeDelimiter(payload) {
  for (let i = 0; i < 8; i++) {
    const candidate = `DOS_LEGAL_WATCH_EOF_${randomBytes(12).toString("hex")}`;
    if (!payload.includes(candidate)) {
      return candidate;
    }
  }
  throw new Error("Unable to generate collision-free GITHUB_OUTPUT delimiter.");
}

/**
 * Writes outputs to `$GITHUB_OUTPUT` using a random multiline delimiter for `report-json`.
 */
export function writeGithubOutputs(outputFile, outputs) {
  if (!outputFile) return;
  const jsonPayload = String(outputs.reportJson ?? "{}");
  const delimiter = generateSafeDelimiter(jsonPayload);
  const content = [
    `watched=${outputs.watched}`,
    `changed=${outputs.changed}`,
    `precedents=${outputs.precedents}`,
    `report-json<<${delimiter}`,
    jsonPayload,
    delimiter,
    "",
  ].join("\n");
  appendFileSync(outputFile, content, "utf8");
}

function writeGithubSummary(summaryFile, markdown) {
  if (!summaryFile) return;
  appendFileSync(summaryFile, markdown, "utf8");
}

function collectSecretList(env) {
  return [
    getInputEnv(env, "api-key"),
    env.DOS_API_KEY,
    env.DOS_LEGAL_WEBHOOK_SECRET,
  ].filter((v) => typeof v === "string" && v.trim().length > 0);
}

/**
 * Executes the legal-watch-digest GitHub Action workflow.
 */
export async function runAction(options = {}) {
  const env = options.env ?? process.env;
  const stdout = options.stdout ?? ((line) => console.log(line));
  const stderr = options.stderr ?? ((line) => console.error(line));
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? new Date();

  const secretList = collectSecretList(env);
  const logOut = (line) => stdout(redactSecrets(line, secretList));
  const logErr = (line) => stderr(sanitizeSingleLineError(line, secretList));

  let summaryEnabled = true;
  try {
    summaryEnabled = parseBooleanInput(getInputEnv(env, "summary"), true, "summary");
  } catch {
    summaryEnabled = true;
  }

  const report = {
    mode: "offline",
    as_of_date: null,
    impact_window: null,
    watched: 0,
    changed: 0,
    precedents: 0,
    errors: 0,
    human_review_required: true,
    items: [],
    fatal_error: null,
  };

  try {
    let inputs;
    try {
      inputs = parseActionInputs(env);
      summaryEnabled = inputs.summary;
    } catch (err) {
      const msg = sanitizeSingleLineError(
        err instanceof Error ? err.message : String(err),
        secretList
      );
      report.fatal_error = msg;
      logOut(formatAnnotation("error", msg, { title: "Legal Watch Configuration Error" }));
      logErr(msg);
      return { exitCode: 1, watched: 0, changed: 0, precedents: 0, report };
    }

    const offline = !inputs.apiKey;
    report.mode = offline ? "offline" : "live";
    report.watched = inputs.parsedUris.length;

    if (offline) {
      report.as_of_date = inputs.asOfDate ?? null;
      report.items = inputs.parsedUris.map((parsed) => {
        const isVbhn = isConsolidatedLegalDocRef(parsed.raw, null);
        return {
          uri: parsed.raw,
          doc_uri: parsed.docUri,
          is_consolidated_ref: isVbhn,
          changed: false,
          effectiveness: null,
          impact: null,
          precedents: [],
          warnings: isVbhn
            ? [
                "Watched URI is a consolidated text (VBHN) reference; VBHN is non-operative and does not independently amend or repeal statutes.",
              ]
            : [],
          error: null,
        };
      });

      logOut(
        formatAnnotation(
          "notice",
          `Offline Legal Watch Digest validated ${report.watched} Canonical ELI/AKN URI(s). Provide api-key for live effectiveness, regulatory impact, and precedent checks.`,
          { title: "Legal Watch Digest (Offline)" }
        )
      );
      return { exitCode: 0, watched: report.watched, changed: 0, precedents: 0, report };
    }

    // Live mode
    const effectiveDate = inputs.asOfDate ?? getTodayUtcPlus7(now);
    const windowDateA = subtractIsoDays(effectiveDate, IMPACT_WINDOW_DAYS);
    const windowDateB = effectiveDate;
    report.as_of_date = effectiveDate;
    report.impact_window = { date_a: windowDateA, date_b: windowDateB };

    const uniquePrecedentKeys = new Set();

    for (const parsed of inputs.parsedUris) {
      const uri = parsed.raw;
      const isVbhn = isConsolidatedLegalDocRef(uri, null);
      const itemWarnings = [];
      if (isVbhn) {
        itemWarnings.push(
          "Watched URI is a consolidated text (VBHN) reference; VBHN is non-operative."
        );
      }

      try {
        // 1. POST /effectiveness
        const effResp = await fetchJson({
          url: `${inputs.baseUrl}/effectiveness`,
          method: "POST",
          apiKey: inputs.apiKey,
          body: {
            doc_uri_or_node_uri: uri,
            as_of_date: effectiveDate,
          },
          fetchImpl,
          secretList,
        });

        const effStatus =
          effResp && typeof effResp.effectiveness_status === "string"
            ? effResp.effectiveness_status
            : "";
        if (!VALID_EFFECTIVENESS_STATUSES.has(effStatus)) {
          throw new Error(
            `Invalid effectiveness_status "${effStatus}" returned for "${uri}".`
          );
        }
        const modifyingEdges = Array.isArray(effResp.modifying_edges)
          ? effResp.modifying_edges
          : [];
        const recentModifyingEdges = modifyingEdges.filter((edge) => {
          const effFromRaw =
            edge && typeof edge.effective_from === "string" ? edge.effective_from.trim() : "";
          const effFromDate = effFromRaw.slice(0, 10);
          return (
            isValidIsoDate(effFromDate) &&
            effFromDate >= windowDateA &&
            effFromDate <= windowDateB
          );
        });
        const effWarnings = Array.isArray(effResp.warnings)
          ? effResp.warnings.map((w) => redactSecrets(String(w), secretList))
          : [];
        itemWarnings.push(...effWarnings);

        // Count effectiveness as changed when status is non-active (expired / not_yet_effective)
        // or when a modifying edge takes effect within the 30-day rolling watch window.
        const effChanged =
          effStatus === "expired" ||
          effStatus === "not_yet_effective" ||
          recentModifyingEdges.length > 0;

        const effectivenessSummary = {
          uri: typeof effResp.uri === "string" ? effResp.uri : uri,
          as_of_date: typeof effResp.as_of_date === "string" ? effResp.as_of_date : effectiveDate,
          effectiveness_status: effStatus,
          valid_range: Array.isArray(effResp.valid_range) ? effResp.valid_range : null,
          modifying_edges_count: modifyingEdges.length,
          recent_modifying_edges_count: recentModifyingEdges.length,
          modifying_edges: modifyingEdges,
        };

        // 2. POST /compliance/impact (when include-impact == true)
        let impactSummary = null;
        let impactChanged = false;
        if (inputs.includeImpact) {
          const impactPayload = {
            ...(parsed.isDocumentUri ? { doc_uri: uri } : { node_uri: uri }),
            date_a: windowDateA,
            date_b: windowDateB,
            entity_profile: { entity_type: "sme" },
          };
          const impactResp = await fetchJson({
            url: `${inputs.baseUrl}/compliance/impact`,
            method: "POST",
            apiKey: inputs.apiKey,
            body: impactPayload,
            fetchImpl,
            secretList,
          });

          const diffSummary =
            impactResp && typeof impactResp.diff_summary === "object"
              ? impactResp.diff_summary
              : null;
          const { operativeActs, consolidatedRefs } =
            separateOperativeFromConsolidated(diffSummary);

          const impactBasis =
            typeof impactResp?.impact_basis === "string" ? impactResp.impact_basis : "unknown";
          const impactLevel =
            typeof impactResp?.impact_level === "string" ? impactResp.impact_level : "unknown";
          const addedCount = Array.isArray(impactResp?.added_obligations)
            ? impactResp.added_obligations.length
            : 0;
          const modifiedCount = Array.isArray(impactResp?.modified_obligations)
            ? impactResp.modified_obligations.length
            : 0;
          const removedCount = Array.isArray(impactResp?.removed_obligations)
            ? impactResp.removed_obligations.length
            : 0;

          if (impactBasis === "unmapped_text_change") {
            itemWarnings.push(
              "Statutory text changed without mapped human_approved compliance rules (impact_basis: unmapped_text_change); escalate for qualified legal review."
            );
          } else if (!VALID_IMPACT_BASES.has(impactBasis)) {
            itemWarnings.push(
              `Unrecognized impact_basis "${impactBasis}" returned by upstream API.`
            );
          }
          if (Array.isArray(impactResp?.warnings)) {
            for (const w of impactResp.warnings) {
              itemWarnings.push(redactSecrets(String(w), secretList));
            }
          }

          impactChanged =
            Boolean(diffSummary?.changed) ||
            impactBasis === "unmapped_text_change" ||
            addedCount > 0 ||
            modifiedCount > 0 ||
            removedCount > 0;

          impactSummary = {
            target_uri: typeof impactResp?.target_uri === "string" ? impactResp.target_uri : uri,
            date_a: typeof impactResp?.date_a === "string" ? impactResp.date_a : windowDateA,
            date_b: typeof impactResp?.date_b === "string" ? impactResp.date_b : windowDateB,
            impact_level: impactLevel,
            impact_basis: impactBasis,
            changed: Boolean(diffSummary?.changed),
            added_obligations_count: addedCount,
            modified_obligations_count: modifiedCount,
            removed_obligations_count: removedCount,
            affected_rule_codes: Array.isArray(impactResp?.affected_rule_codes)
              ? impactResp.affected_rule_codes
              : [],
            source_version_ids: Array.isArray(impactResp?.source_version_ids)
              ? impactResp.source_version_ids
              : [],
            operative_amending_acts: operativeActs,
            consolidated_reference_docs: consolidatedRefs,
            human_review_required: true,
          };
        }

        // 3. GET /case-law?doc_uri=... (when include-precedents == true)
        let precedents = [];
        let caseLawError = null;
        if (inputs.includePrecedents) {
          try {
            const caseLawUrl = `${inputs.baseUrl}/case-law?doc_uri=${encodeURIComponent(parsed.docUri)}&limit=50`;
            const caseLawResp = await fetchJson({
              url: caseLawUrl,
              method: "GET",
              apiKey: inputs.apiKey,
              fetchImpl,
              secretList,
            });

            if (!caseLawResp || !Array.isArray(caseLawResp.items)) {
              throw new Error(
                `Invalid /case-law response for "${parsed.docUri}": missing items array.`
              );
            }
            precedents = caseLawResp.items.map((item) => validateCaseLawPrecedent(item));
            if (
              typeof caseLawResp.total === "number" &&
              caseLawResp.total > precedents.length
            ) {
              itemWarnings.push(
                `Precedent list truncated: showing ${precedents.length} of ${caseLawResp.total} linked precedents for ${parsed.docUri}.`
              );
            }
            for (const p of precedents) {
              uniquePrecedentKeys.add(p.slug || p.precedent_number || p.source_url);
            }
            report.precedents = uniquePrecedentKeys.size;
          } catch (clErr) {
            caseLawError = sanitizeSingleLineError(
              clErr instanceof Error ? clErr.message : String(clErr),
              secretList
            );
            report.errors += 1;
            logOut(
              formatAnnotation("error", `Failed to fetch precedents for ${uri}: ${caseLawError}`, {
                title: "Legal Watch Precedents Error",
              })
            );
            logErr(`Error fetching precedents for ${uri}: ${caseLawError}`);
          }
        }

        const itemChanged = effChanged || impactChanged;
        if (itemChanged) {
          report.changed += 1;
          logOut(
            formatAnnotation(
              inputs.failOnChanges ? "error" : "warning",
              `Legal change detected for ${uri}: effectiveness=${effStatus}${
                impactSummary
                  ? `, impact=${impactSummary.impact_level} (${impactSummary.impact_basis})`
                  : ""
              }`,
              { title: "Legal Watch Digest Change" }
            )
          );
        }

        report.items.push({
          uri,
          doc_uri: parsed.docUri,
          is_consolidated_ref: isVbhn,
          changed: itemChanged,
          effectiveness: effectivenessSummary,
          impact: impactSummary,
          precedents,
          warnings: itemWarnings,
          error: caseLawError,
        });
      } catch (itemErr) {
        const safeErr = sanitizeSingleLineError(
          itemErr instanceof Error ? itemErr.message : String(itemErr),
          secretList
        );
        report.errors += 1;
        logOut(
          formatAnnotation("error", `Failed to audit ${uri}: ${safeErr}`, {
            title: "Legal Watch Item Error",
          })
        );
        logErr(`Error auditing ${uri}: ${safeErr}`);
        report.items.push({
          uri,
          doc_uri: parsed.docUri,
          is_consolidated_ref: isVbhn,
          changed: false,
          effectiveness: null,
          impact: null,
          precedents: [],
          warnings: itemWarnings,
          error: safeErr,
        });
      }
    }

    const exitCode = report.errors > 0 || (inputs.failOnChanges && report.changed > 0) ? 1 : 0;
    return {
      exitCode,
      watched: report.watched,
      changed: report.changed,
      precedents: report.precedents,
      report,
    };
  } catch (err) {
    const msg = sanitizeSingleLineError(
      err instanceof Error ? err.message : String(err),
      secretList
    );
    report.fatal_error = msg;
    logOut(formatAnnotation("error", msg, { title: "Legal Watch Execution Error" }));
    logErr(msg);
    return {
      exitCode: 1,
      watched: report.watched,
      changed: report.changed,
      precedents: report.precedents,
      report,
    };
  } finally {
    const safeReportJson = redactSecrets(JSON.stringify(report), secretList);
    try {
      writeGithubOutputs(env.GITHUB_OUTPUT, {
        watched: report.watched,
        changed: report.changed,
        precedents: report.precedents,
        reportJson: safeReportJson,
      });
    } catch (err) {
      logErr(
        `Failed to write GITHUB_OUTPUT: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    if (summaryEnabled && env.GITHUB_STEP_SUMMARY) {
      try {
        const md = redactSecrets(renderStepSummary(report), secretList);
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
      const msg = sanitizeSingleLineError(
        err instanceof Error ? err.message : String(err),
        collectSecretList(process.env)
      );
      console.log(formatAnnotation("error", msg, { title: "Legal Watch Fatal Error" }));
      console.error(msg);
      process.exit(1);
    });
}
