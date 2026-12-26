import { readFileSync, statSync } from "node:fs";
import type { Readable } from "node:stream";
import type { CliIo } from "./cli.js";
import type { ParsedCliArgs } from "./cli-query.js";
import { DEFAULT_BASE_URL, DosLawApiError, DosLawClient } from "./client.js";
import { DEFAULT_API_KEY_ENV, isAllowedEndpointUrl } from "./mcp-proxy.js";
import type {
  CheckEffectivenessResponse,
  CitationVerdict,
  EffectivenessStatus,
  LegalDocType,
  VerifyCitationResponse,
} from "./types.js";
import {
  buildNodeUri,
  normalizeDocNumber,
  parseCanonicalUri,
  type ParsedCanonicalUri,
  type StructuralSegment,
} from "./uri.js";

/** Maximum contract/document input size accepted by `audit-citations` (2 MiB). */
export const MAX_AUDIT_FILE_BYTES = 2 * 1024 * 1024;

const DEFAULT_AUDIT_CONCURRENCY = 4;
const VALID_EFFECTIVENESS_SET = new Set<EffectivenessStatus>([
  "effective",
  "amended",
  "expired",
  "not_yet_effective",
]);
const REPEAL_RELATIONS = new Set<string>(["repeals", "repealed_by"]);
const REPLACE_RELATIONS = new Set<string>(["replaces", "replaced_by"]);

export type ExtractedCitationKind = "canonical_uri" | "doc_citation";

export interface ExtractedCitationOccurrence {
  matchedText: string;
  line: number;
}

export interface ExtractedCitation {
  key: string;
  kind: ExtractedCitationKind;
  matchedText: string;
  docType: LegalDocType;
  docNumber?: string;
  canonicalUri?: string;
  fragment?: string;
  article?: string;
  claimText: string;
  lines: number[];
  occurrences: ExtractedCitationOccurrence[];
}

export type AuditCitationStatus =
  | "VALID"
  | "AMENDED"
  | "EXPIRED"
  | "NOT_YET_EFFECTIVE"
  | "UNRESOLVED"
  | "EXTRACTED";

export interface AuditModifyingEdge {
  relationType: string;
  sourceOrTargetUri?: string;
  targetDoc?: string;
  effectiveFrom?: string;
  notes?: string;
}

export interface AuditCitationItem {
  key: string;
  kind: ExtractedCitationKind;
  matchedText: string;
  docType: LegalDocType;
  docNumber?: string;
  canonicalUri?: string;
  resolvedUri?: string;
  fragment?: string;
  lines: number[];
  occurrences: ExtractedCitationOccurrence[];
  status: AuditCitationStatus;
  invalid: boolean;
  replaced?: boolean;
  repealed?: boolean;
  effectivenessStatus?: EffectivenessStatus;
  verdict?: CitationVerdict;
  validRange?: [string, string | null] | null;
  officialUrl?: string | null;
  warnings: string[];
  modifyingEdges: AuditModifyingEdge[];
  error?: string;
}

export interface AuditCitationsSummary {
  valid: number;
  amended: number;
  expired: number;
  notYetEffective: number;
  unresolved: number;
  invalid: number;
}

export interface AuditCitationsReport {
  ok: boolean;
  mode: "offline" | "live";
  source: string;
  asOfDate?: string;
  totalOccurrences: number;
  uniqueCitations: number;
  summary: AuditCitationsSummary;
  citations: AuditCitationItem[];
}

export interface AuditCitationsOptions {
  offline?: boolean;
  asOfDate?: string;
  source?: string;
  client?: Pick<DosLawClient, "verifyCitation" | "checkEffectiveness">;
  concurrency?: number;
}

export const AUDIT_CITATIONS_HELP_TEXT = `dos-law-check audit-citations — Scan contracts/memos for Vietnamese legal citations and verify effectiveness

Usage:
  dos-law-check audit-citations <file|-> [--offline | --extract-only] [--as-of <YYYY-MM-DD>] [--base-url <url>] [--api-key <key>] [--api-key-env <name>] [--json] [--fail-on-invalid] [--help]

Arguments:
  <file|->            Path to UTF-8 text/Markdown file (<= 2 MiB), or '-' to read from stdin.

Options:
  --offline           Extract citations locally without making network requests (alias: --extract-only).
  --extract-only      Alias for --offline.
  --as-of <date>      Point-in-time evaluation date in YYYY-MM-DD (default: today UTC+7).
  --base-url <url>    REST API base URL (default: ${DEFAULT_BASE_URL}; https:// or loopback only).
  --api-key <key>     API key override (prefer DOS_API_KEY env var).
  --api-key-env <var> Env var name holding API key (default: ${DEFAULT_API_KEY_ENV}).
  --json              Emit structured JSON report.
  --fail-on-invalid   Exit with code 1 if any citation is expired, repealed, amended-replaced, or unresolved.
  --help              Show this help message.`;

const AUDIT_ALLOWED_FLAGS = new Set([
  "offline",
  "extract-only",
  "as-of",
  "as-of-date",
  "base-url",
  "api-key",
  "api-key-env",
  "json",
  "fail-on-invalid",
]);

const AUDIT_BOOLEAN_FLAGS = new Set([
  "offline",
  "extract-only",
  "json",
  "fail-on-invalid",
]);

export function getAuditBooleanFlags(): ReadonlySet<string> {
  return AUDIT_BOOLEAN_FLAGS;
}

function getVietnamTodayIsoDate(): string {
  // Vietnam uses UTC+7 year-round with no DST.
  return new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function parseIsoDate(raw: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return null;
  }
  const [yRaw, mRaw, dRaw] = raw.split("-");
  const year = Number(yRaw);
  const month = Number(mRaw);
  const day = Number(dRaw);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return raw;
}

function createAuditRedactor(
  secrets: Array<string | undefined>
): (text: string) => string {
  const literals = Array.from(
    new Set(
      secrets
        .flatMap((value) => (value ? [value, value.trim()] : []))
        .filter((value) => value.length >= 4)
    )
  ).sort((a, b) => b.length - a.length);

  return (text: string): string => {
    let out = text
      .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
      .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]")
      .replace(/whsec_[A-Za-z0-9_.-]+/g, "whsec_[REDACTED]");
    for (const secret of literals) {
      out = out.replaceAll(secret, "[REDACTED]");
    }
    return out;
  };
}

function isTokenBoundaryChar(ch: string | undefined, includeUnderscore: boolean): boolean {
  if (!ch) {
    return false;
  }
  if (ch === "/" || ch === "-") {
    return true;
  }
  if (includeUnderscore && ch === "_") {
    return true;
  }
  return /[\p{L}\p{N}\p{M}]/u.test(ch);
}

function buildLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function getLineInfo(
  text: string,
  lineStarts: number[],
  offset: number
): { line: number; lineText: string } {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid]! <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const lineIndex = hi;
  const start = lineStarts[lineIndex]!;
  const nextStart =
    lineIndex + 1 < lineStarts.length ? lineStarts[lineIndex + 1]! : text.length;
  const rawLine = text.slice(start, nextStart).replace(/[\r\n]+$/, "");
  return { line: lineIndex + 1, lineText: rawLine };
}

const FRAGMENT_STRUCTURAL_RE =
  /^(?:(?:phan|part)[_-]?([a-z0-9]+))?(?:[_-]?(?:chuong|ch)[_-]?([a-z0-9]+))?(?:[_-]?(?:muc|sec)[_-]?([a-z0-9]+))?(?:[_-]?(?:dieu|art)[_-]?([a-z0-9]+))?(?:[_-]?(?:khoan|cl)[_-]?([a-z0-9]+))?(?:[_-]?(?:diem|pt)[_-]?([a-z0-9]+))?$/i;
const FRAGMENT_APPENDIX_RE = /^(?:phu[_-]?luc|phuluc|app)[_-]?([a-z0-9]+)$/i;

function resolveFragmentNodeUri(
  parsed: ParsedCanonicalUri,
  fragment: string | undefined
): string {
  if (!fragment) {
    return parsed.raw;
  }
  const extraSegments: StructuralSegment[] = [];
  const appMatch = FRAGMENT_APPENDIX_RE.exec(fragment);
  if (appMatch) {
    extraSegments.push({ prefix: "app", id: appMatch[1]!.toLowerCase() });
  } else {
    const structMatch = FRAGMENT_STRUCTURAL_RE.exec(fragment);
    if (!structMatch) {
      return parsed.raw;
    }
    const prefixes: Array<StructuralSegment["prefix"]> = [
      "part",
      "ch",
      "sec",
      "art",
      "cl",
      "pt",
    ];
    for (let i = 0; i < prefixes.length; i++) {
      const val = structMatch[i + 1];
      if (val) {
        extraSegments.push({ prefix: prefixes[i]!, id: val.toLowerCase() });
      }
    }
  }
  if (extraSegments.length === 0) {
    return parsed.raw;
  }
  try {
    return buildNodeUri(parsed.docUri, [...parsed.segments, ...extraSegments]);
  } catch {
    return parsed.raw;
  }
}

function parseFragmentArticle(fragment: string | undefined): string | undefined {
  if (!fragment) {
    return undefined;
  }
  const m = /^(?:dieu|art)[_-]?(\d+[a-z]?)(?:[_-](?:khoan|cl)[_-]?(\d+[a-z]?))?/i.exec(
    fragment
  );
  if (!m) {
    return undefined;
  }
  const art = `Điều ${m[1]}`;
  return m[2] ? `${art} Khoản ${m[2]}` : art;
}

function extractAdjacentArticle(
  text: string,
  matchStart: number
): string | undefined {
  const windowStart = Math.max(0, matchStart - 64);
  const prefix = text.slice(windowStart, matchStart);
  const lastNewline = Math.max(prefix.lastIndexOf("\n"), prefix.lastIndexOf("\r"));
  const sameLinePrefix = lastNewline >= 0 ? prefix.slice(lastNewline + 1) : prefix;
  const m =
    /(?:(?:Khoản[ \t]+\d+[a-zđ]?[ \t]+)?Điều[ \t]+\d+[a-zđ]?)(?:[ \t]*,[ \t]*Khoản[ \t]+\d+[a-zđ]?)?(?:[ \t]+của)?[ \t]+$/iu.exec(
      sameLinePrefix
    );
  if (!m) {
    return undefined;
  }
  return m[0]
    .replace(/(?:[ \t]+của)?[ \t]+$/iu, "")
    .replace(/\s+/g, " ")
    .trim();
}

interface RawCandidateMatch {
  start: number;
  end: number;
  key: string;
  kind: ExtractedCitationKind;
  matchedText: string;
  docType: LegalDocType;
  docNumber?: string;
  canonicalUri?: string;
  fragment?: string;
  article?: string;
}

const CANONICAL_URI_CANDIDATE_RE =
  /vn\/(?:hp|bl|luat|nq|pl|l|nd|qd|tt|ttlt|ct|vbhn|cv|tb|khac)\/(?:19|20|21)\d{2}\/[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*(?:#[A-Za-z0-9][A-Za-z0-9_-]*)?/g;

const TITLE_WORD_EXCLUDE =
  "(?!(?:và|hoặc|theo|tại|nhưng|của|số|luật|bộ[ \\t]+luật|nghị[ \\t]+định|nghị[ \\t]+quyết|thông[ \\t]+tư|quyết[ \\t]+định|công[ \\t]+văn|pháp[ \\t]+lệnh|chỉ[ \\t]+thị)(?=[ \\t]))";
const TITLE_WORD = `${TITLE_WORD_EXCLUDE}[^\\s\\d,.;:!?()\\[\\]{}"'«»“”‘’/\\n\\r]+`;
const ISSUER_TOKEN = "[A-ZĐ0-9][A-Za-zĐđ0-9]*(?:-[A-Za-zĐđ0-9]+)*";

const DOC_CITATION_PATTERNS: Array<{
  regex: RegExp;
  resolve: (m: RegExpExecArray) => { docType: LegalDocType; docNumber: string } | null;
}> = [
  // 1. Nghị quyết (must run before Luật/QH so "Nghị quyết số 43/2022/QH15" is "nq")
  {
    regex: new RegExp(
      `Nghị[ \\t]+quyết(?:[ \\t]+liên[ \\t]+tịch)?(?:[ \\t]+số)?[ \\t]+(\\d{1,5}[a-zA-Z]?(?:\\/(?:19|20|21)\\d{2})?\\/(?:NQ(?:LT)?-${ISSUER_TOKEN}|QH\\d{1,2}))`,
      "giu"
    ),
    resolve: (m) => ({ docType: "nq", docNumber: m[1]! }),
  },
  // 2. Bộ luật / Luật (supports optional short law name before số/docNumber)
  {
    regex: new RegExp(
      `(Bộ[ \\t]+luật|Luật)[ \\t]+(?:${TITLE_WORD}[ \\t]+){0,7}(?:số[ \\t]+)?(\\d{1,5}[a-zA-Z]?\\/(?:19|20|21)\\d{2}\\/QH\\d{1,2})`,
      "giu"
    ),
    resolve: (m) => ({
      docType: m[1]!.toLowerCase().startsWith("bộ") ? "bl" : "luat",
      docNumber: m[2]!,
    }),
  },
  // 3. Nghị định
  {
    regex: new RegExp(
      `Nghị[ \\t]+định(?:[ \\t]+số)?[ \\t]+(\\d{1,5}[a-zA-Z]?\\/(?:19|20|21)\\d{2}\\/N[ĐD]-${ISSUER_TOKEN})`,
      "giu"
    ),
    resolve: (m) => ({ docType: "nd", docNumber: m[1]! }),
  },
  // 4. Thông tư / Thông tư liên tịch
  {
    regex: new RegExp(
      `Thông[ \\t]+tư(?:[ \\t]+liên[ \\t]+tịch)?(?:[ \\t]+số)?[ \\t]+(\\d{1,5}[a-zA-Z]?(?:\\/(?:19|20|21)\\d{2})?\\/(?:TTLT|TT)-${ISSUER_TOKEN})`,
      "giu"
    ),
    resolve: (m) => {
      const docNumber = m[1]!;
      const upper = docNumber.toUpperCase();
      const docType: LegalDocType =
        upper.includes("/TTLT-") || m[0].toLowerCase().includes("liên tịch")
          ? "ttlt"
          : "tt";
      return { docType, docNumber };
    },
  },
  // 5. Quyết định
  {
    regex: new RegExp(
      `Quyết[ \\t]+định(?:[ \\t]+số)?[ \\t]+(\\d{1,5}[a-zA-Z]?(?:\\/(?:19|20|21)\\d{2})?\\/Q[ĐD]-${ISSUER_TOKEN})`,
      "giu"
    ),
    resolve: (m) => ({ docType: "qd", docNumber: m[1]! }),
  },
  // 6. Pháp lệnh
  {
    regex:
      /Pháp[ \t]+lệnh(?:[ \t]+số)?[ \t]+(\d{1,5}[a-zA-Z]?\/(?:19|20|21)\d{2}\/(?:PL-)?UBTVQH\d{1,2})/giu,
    resolve: (m) => ({ docType: "pl", docNumber: m[1]! }),
  },
  // 7. Chỉ thị
  {
    regex: new RegExp(
      `Chỉ[ \\t]+thị(?:[ \\t]+số)?[ \\t]+(\\d{1,5}[a-zA-Z]?(?:\\/(?:19|20|21)\\d{2})?\\/CT-${ISSUER_TOKEN})`,
      "giu"
    ),
    resolve: (m) => ({ docType: "ct", docNumber: m[1]! }),
  },
  // 8. Văn bản hợp nhất
  {
    regex: new RegExp(
      `Văn[ \\t]+bản[ \\t]+hợp[ \\t]+nhất(?:[ \\t]+số)?[ \\t]+(\\d{1,5}[a-zA-Z]?(?:\\/(?:19|20|21)\\d{2})?\\/VBHN-${ISSUER_TOKEN})`,
      "giu"
    ),
    resolve: (m) => ({ docType: "vbhn", docNumber: m[1]! }),
  },
  // 9. Công văn (requires uppercase letter in issuer code on original slice)
  {
    regex: new RegExp(
      `Công[ \\t]+văn(?:[ \\t]+số)?[ \\t]+(\\d{1,6}[a-zA-Z]?(?:\\/(?:19|20|21)\\d{2})?\\/${ISSUER_TOKEN})`,
      "giu"
    ),
    resolve: (m) => {
      const docNumber = m[1]!;
      const lastSlash = docNumber.lastIndexOf("/");
      const issuer = lastSlash >= 0 ? docNumber.slice(lastSlash + 1) : "";
      if (issuer.length < 2 || !/[A-ZĐ]/.test(issuer)) {
        return null;
      }
      return { docType: "cv", docNumber };
    },
  },
  // 10. Bare document numbers (case-sensitive suffix codes to avoid false positives)
  {
    regex: /\d{1,5}[a-zA-Z]?\/(?:19|20|21)\d{2}\/QH\d{1,2}/gu,
    resolve: (m) => ({ docType: "luat", docNumber: m[0] }),
  },
  {
    regex: new RegExp(
      `\\d{1,5}[a-zA-Z]?\\/(?:19|20|21)\\d{2}\\/N[ĐD]-${ISSUER_TOKEN}`,
      "gu"
    ),
    resolve: (m) => ({ docType: "nd", docNumber: m[0] }),
  },
  {
    regex: new RegExp(
      `\\d{1,5}[a-zA-Z]?(?:\\/(?:19|20|21)\\d{2})?\\/(?:TTLT|TT)-${ISSUER_TOKEN}`,
      "gu"
    ),
    resolve: (m) => ({
      docType: m[0].includes("/TTLT-") ? "ttlt" : "tt",
      docNumber: m[0],
    }),
  },
  {
    regex: new RegExp(
      `\\d{1,5}[a-zA-Z]?(?:\\/(?:19|20|21)\\d{2})?\\/Q[ĐD]-${ISSUER_TOKEN}`,
      "gu"
    ),
    resolve: (m) => ({ docType: "qd", docNumber: m[0] }),
  },
  {
    regex: new RegExp(
      `\\d{1,5}[a-zA-Z]?(?:\\/(?:19|20|21)\\d{2})?\\/NQ(?:LT)?-${ISSUER_TOKEN}`,
      "gu"
    ),
    resolve: (m) => ({ docType: "nq", docNumber: m[0] }),
  },
  {
    regex: new RegExp(
      `\\d{1,5}[a-zA-Z]?(?:\\/(?:19|20|21)\\d{2})?\\/CT-${ISSUER_TOKEN}`,
      "gu"
    ),
    resolve: (m) => ({ docType: "ct", docNumber: m[0] }),
  },
  {
    regex: new RegExp(
      `\\d{1,5}[a-zA-Z]?(?:\\/(?:19|20|21)\\d{2})?\\/VBHN-${ISSUER_TOKEN}`,
      "gu"
    ),
    resolve: (m) => ({ docType: "vbhn", docNumber: m[0] }),
  },
  {
    regex: /\d{1,5}[a-zA-Z]?\/(?:19|20|21)\d{2}\/(?:PL-)?UBTVQH\d{1,2}/gu,
    resolve: (m) => ({ docType: "pl", docNumber: m[0] }),
  },
  {
    regex: new RegExp(
      `\\d{1,6}[a-zA-Z]?\\/(?:19|20|21)\\d{2}\\/CV-${ISSUER_TOKEN}`,
      "gu"
    ),
    resolve: (m) => ({ docType: "cv", docNumber: m[0] }),
  },
];

function mergeSortedCandidates(
  accepted: readonly RawCandidateMatch[],
  passMatches: readonly RawCandidateMatch[]
): RawCandidateMatch[] {
  if (passMatches.length === 0) {
    return accepted as RawCandidateMatch[];
  }
  const merged: RawCandidateMatch[] = [];
  let i = 0;
  let j = 0;
  while (i < accepted.length && j < passMatches.length) {
    if (accepted[i]!.start <= passMatches[j]!.start) {
      merged.push(accepted[i++]!);
    } else {
      merged.push(passMatches[j++]!);
    }
  }
  while (i < accepted.length) {
    merged.push(accepted[i++]!);
  }
  while (j < passMatches.length) {
    merged.push(passMatches[j++]!);
  }
  return merged;
}

/**
 * Extracts and deduplicates Vietnamese legal citations (Canonical URIs and
 * standard Vietnamese legislative/administrative document citations) from text.
 */
export function extractCitationsFromText(text: string): ExtractedCitation[] {
  if (!text) {
    return [];
  }

  let accepted: RawCandidateMatch[] = [];

  // Pass 1: Canonical URIs (with optional #dieu_N / node fragment)
  {
    const passAccepted: RawCandidateMatch[] = [];
    let lastPassEnd = -1;
    CANONICAL_URI_CANDIDATE_RE.lastIndex = 0;
    let uriMatch: RegExpExecArray | null;
    while ((uriMatch = CANONICAL_URI_CANDIDATE_RE.exec(text)) !== null) {
      const start = uriMatch.index;
      const raw = uriMatch[0];
      const end = start + raw.length;
      if (
        start < lastPassEnd ||
        isTokenBoundaryChar(text[start - 1], true) ||
        isTokenBoundaryChar(text[end], true)
      ) {
        continue;
      }
      const hashIdx = raw.indexOf("#");
      const baseUri = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
      const fragment = hashIdx >= 0 ? raw.slice(hashIdx + 1) : undefined;
      const parsed = parseCanonicalUri(baseUri);
      if (!parsed) {
        continue;
      }
      const resolvedUri = resolveFragmentNodeUri(parsed, fragment);
      const key =
        fragment && resolvedUri === parsed.raw
          ? `uri:${parsed.raw}#${fragment}`
          : `uri:${resolvedUri}`;
      const article = parseFragmentArticle(fragment);
      passAccepted.push({
        start,
        end,
        key,
        kind: "canonical_uri",
        matchedText: raw,
        docType: parsed.docType,
        canonicalUri: resolvedUri,
        ...(fragment !== undefined ? { fragment } : {}),
        ...(article !== undefined ? { article } : {}),
      });
      lastPassEnd = end;
    }
    accepted = mergeSortedCandidates(accepted, passAccepted);
  }

  // Pass 2: Vietnamese document citations in strict priority order (O(N) sorted overlap check per pass)
  for (const spec of DOC_CITATION_PATTERNS) {
    const passAccepted: RawCandidateMatch[] = [];
    let acceptedIdx = 0;
    let lastPassEnd = -1;
    spec.regex.lastIndex = 0;
    let docMatch: RegExpExecArray | null;
    while ((docMatch = spec.regex.exec(text)) !== null) {
      const start = docMatch.index;
      const raw = docMatch[0];
      const end = start + raw.length;
      if (
        start < lastPassEnd ||
        isTokenBoundaryChar(text[start - 1], false) ||
        isTokenBoundaryChar(text[end], false)
      ) {
        continue;
      }
      while (acceptedIdx < accepted.length && accepted[acceptedIdx]!.end <= start) {
        acceptedIdx++;
      }
      if (acceptedIdx < accepted.length && accepted[acceptedIdx]!.start < end) {
        continue;
      }
      const resolved = spec.resolve(docMatch);
      if (!resolved) {
        continue;
      }
      const normalizedKey = normalizeDocNumber(resolved.docNumber);
      if (!normalizedKey) {
        continue;
      }
      const article = extractAdjacentArticle(text, start);
      passAccepted.push({
        start,
        end,
        key: `doc:${normalizedKey}`,
        kind: "doc_citation",
        matchedText: raw,
        docType: resolved.docType,
        docNumber: resolved.docNumber,
        ...(article !== undefined ? { article } : {}),
      });
      lastPassEnd = end;
    }
    accepted = mergeSortedCandidates(accepted, passAccepted);
  }

  const lineStarts = buildLineStarts(text);
  const grouped = new Map<
    string,
    {
      citation: ExtractedCitation;
      lineSet: Set<number>;
      articles: Set<string>;
    }
  >();

  for (const item of accepted) {
    const { line, lineText } = getLineInfo(text, lineStarts, item.start);
    const trimmedLine = lineText.trim();
    const claimSource = trimmedLine.length > 0 ? trimmedLine : item.matchedText;
    const claimText =
      claimSource.length > 500 ? `${claimSource.slice(0, 497)}...` : claimSource;

    const existing = grouped.get(item.key);
    if (!existing) {
      const lineSet = new Set<number>([line]);
      const articles = new Set<string>(item.article ? [item.article] : []);
      grouped.set(item.key, {
        lineSet,
        articles,
        citation: {
          key: item.key,
          kind: item.kind,
          matchedText: item.matchedText,
          docType: item.docType,
          ...(item.docNumber !== undefined ? { docNumber: item.docNumber } : {}),
          ...(item.canonicalUri !== undefined
            ? { canonicalUri: item.canonicalUri }
            : {}),
          ...(item.fragment !== undefined ? { fragment: item.fragment } : {}),
          ...(item.article !== undefined ? { article: item.article } : {}),
          claimText,
          lines: [line],
          occurrences: [{ matchedText: item.matchedText, line }],
        },
      });
    } else {
      existing.citation.occurrences.push({ matchedText: item.matchedText, line });
      if (!existing.lineSet.has(line)) {
        existing.lineSet.add(line);
        existing.citation.lines.push(line);
      }
      if (item.article) {
        existing.articles.add(item.article);
      }
      // If multiple occurrences cite different articles of the same document,
      // avoid narrowing verifyCitation to only the first occurrence's article.
      if (existing.articles.size > 1) {
        delete existing.citation.article;
      } else if (existing.articles.size === 1 && !existing.citation.article) {
        existing.citation.article = [...existing.articles][0];
      }
    }
  }

  return Array.from(grouped.values(), (entry) => entry.citation);
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) {
    return [];
  }
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.max(1, Math.min(concurrency, items.length));

  const runWorker = async (): Promise<void> => {
    while (true) {
      const current = nextIndex++;
      if (current >= items.length) {
        return;
      }
      results[current] = await worker(items[current]!, current);
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

function isActiveEdge(effectiveFrom: string | undefined, asOfDate: string): boolean {
  if (!effectiveFrom) {
    return true;
  }
  return effectiveFrom <= asOfDate;
}

function evaluateEffectivenessPayload(
  citation: ExtractedCitation,
  eff: CheckEffectivenessResponse,
  asOfDate: string,
  extra?: {
    resolvedUri?: string;
    verdict?: CitationVerdict;
    officialUrl?: string | null;
    extraWarnings?: string[];
  }
): AuditCitationItem {
  const edges: AuditModifyingEdge[] = (eff.modifying_edges ?? []).map((edge) => ({
    relationType: edge.relation_type,
    sourceOrTargetUri: edge.source_node_uri,
    effectiveFrom: edge.effective_from,
    ...(typeof edge.notes === "string" && edge.notes.length > 0
      ? { notes: edge.notes }
      : {}),
  }));

  // In CheckEffectivenessResponse.modifying_edges, edges point from modifying
  // `source_node_uri` onto the checked `uri` (`repeals`/`replaces`).
  const hasActiveRepeal = edges.some(
    (e) =>
      REPEAL_RELATIONS.has(e.relationType) &&
      isActiveEdge(e.effectiveFrom, asOfDate)
  );
  const hasActiveReplace = edges.some(
    (e) =>
      REPLACE_RELATIONS.has(e.relationType) &&
      isActiveEdge(e.effectiveFrom, asOfDate)
  );

  const warnings = Array.from(
    new Set([...(eff.warnings ?? []), ...(extra?.extraWarnings ?? [])])
  );

  let status: AuditCitationStatus;
  let invalid: boolean;

  if (eff.effectiveness_status === "expired" || hasActiveRepeal) {
    status = "EXPIRED";
    invalid = true;
  } else if (eff.effectiveness_status === "not_yet_effective") {
    status = "NOT_YET_EFFECTIVE";
    invalid = true;
  } else if (eff.effectiveness_status === "amended") {
    status = "AMENDED";
    invalid = hasActiveReplace || hasActiveRepeal;
  } else {
    status = "VALID";
    invalid = hasActiveReplace || hasActiveRepeal;
  }

  return {
    key: citation.key,
    kind: citation.kind,
    matchedText: citation.matchedText,
    docType: citation.docType,
    ...(citation.docNumber !== undefined ? { docNumber: citation.docNumber } : {}),
    ...(citation.canonicalUri !== undefined
      ? { canonicalUri: citation.canonicalUri }
      : {}),
    resolvedUri: extra?.resolvedUri ?? eff.uri ?? citation.canonicalUri,
    ...(citation.fragment !== undefined ? { fragment: citation.fragment } : {}),
    lines: citation.lines,
    occurrences: citation.occurrences,
    status,
    invalid,
    ...(hasActiveReplace ? { replaced: true } : {}),
    ...(hasActiveRepeal ? { repealed: true } : {}),
    effectivenessStatus: eff.effectiveness_status,
    ...(extra?.verdict !== undefined ? { verdict: extra.verdict } : {}),
    validRange: eff.valid_range ?? null,
    ...(extra?.officialUrl !== undefined ? { officialUrl: extra.officialUrl } : {}),
    warnings,
    modifyingEdges: edges,
  };
}

function evaluateVerifyCitationOnly(
  citation: ExtractedCitation,
  verifyRes: VerifyCitationResponse,
  asOfDate: string
): AuditCitationItem {
  const primary = verifyRes.evidence_pack?.evidence?.[0];
  const resolvedUri = primary?.node_uri || undefined;
  const officialUrl = primary?.official_url ?? null;
  const warnings = [...(verifyRes.evidence_pack?.warnings ?? [])];

  const edges: AuditModifyingEdge[] = (primary?.related_modifications ?? []).map(
    (mod) => ({
      relationType: mod.relation_type,
      targetDoc: mod.target_doc,
      ...(mod.target_uri !== undefined ? { sourceOrTargetUri: mod.target_uri } : {}),
      effectiveFrom: mod.effective_from,
    })
  );

  // In EvidenceItem.related_modifications, outgoing `repeals`/`replaces` mean this
  // instrument modified an older one; only inverse `repealed_by`/`replaced_by`
  // indicate this cited instrument itself was revoked or superseded.
  const hasActiveRepeal = edges.some(
    (e) =>
      e.relationType === "repealed_by" &&
      isActiveEdge(e.effectiveFrom, asOfDate)
  );
  const hasActiveReplace = edges.some(
    (e) =>
      e.relationType === "replaced_by" &&
      isActiveEdge(e.effectiveFrom, asOfDate)
  );

  if (!verifyRes.citation_exists || verifyRes.verdict === "not_found") {
    return {
      key: citation.key,
      kind: citation.kind,
      matchedText: citation.matchedText,
      docType: citation.docType,
      ...(citation.docNumber !== undefined ? { docNumber: citation.docNumber } : {}),
      ...(resolvedUri !== undefined ? { resolvedUri } : {}),
      lines: citation.lines,
      occurrences: citation.occurrences,
      status: "UNRESOLVED",
      invalid: true,
      verdict: verifyRes.verdict,
      officialUrl,
      warnings,
      modifyingEdges: edges,
      error: "Citation could not be resolved in DOS Legal Core.",
    };
  }

  const effStatus = primary?.effectiveness_at_date;
  let status: AuditCitationStatus;
  let invalid: boolean;
  let resolvedEffStatus: EffectivenessStatus | undefined =
    effStatus && VALID_EFFECTIVENESS_SET.has(effStatus) ? effStatus : undefined;

  if (
    verifyRes.verdict === "expired" ||
    effStatus === "expired" ||
    hasActiveRepeal
  ) {
    status = "EXPIRED";
    invalid = true;
    resolvedEffStatus = resolvedEffStatus ?? "expired";
  } else if (effStatus === "not_yet_effective") {
    status = "NOT_YET_EFFECTIVE";
    invalid = true;
  } else if (effStatus === "amended") {
    status = "AMENDED";
    invalid = hasActiveReplace || hasActiveRepeal;
  } else if (effStatus === "effective" || verifyRes.effective_on_date === true) {
    status = "VALID";
    invalid = hasActiveReplace || hasActiveRepeal;
    resolvedEffStatus = resolvedEffStatus ?? "effective";
  } else if (verifyRes.effective_on_date === false) {
    status = "EXPIRED";
    invalid = true;
    resolvedEffStatus = "expired";
  } else {
    status = "UNRESOLVED";
    invalid = true;
  }

  return {
    key: citation.key,
    kind: citation.kind,
    matchedText: citation.matchedText,
    docType: citation.docType,
    ...(citation.docNumber !== undefined ? { docNumber: citation.docNumber } : {}),
    ...(resolvedUri !== undefined ? { resolvedUri } : {}),
    lines: citation.lines,
    occurrences: citation.occurrences,
    status,
    invalid,
    ...(hasActiveReplace ? { replaced: true } : {}),
    ...(hasActiveRepeal ? { repealed: true } : {}),
    ...(resolvedEffStatus !== undefined
      ? { effectivenessStatus: resolvedEffStatus }
      : {}),
    verdict: verifyRes.verdict,
    ...(primary?.valid_range !== undefined ? { validRange: primary.valid_range } : {}),
    officialUrl,
    warnings,
    modifyingEdges: edges,
    ...(status === "UNRESOLVED"
      ? { error: "Effectiveness status could not be determined." }
      : {}),
  };
}

function isPerCitationNotFoundError(err: unknown): err is DosLawApiError {
  return (
    err instanceof DosLawApiError &&
    (err.status === 404 || err.code === "NOT_FOUND" || err.code === "INVALID_URI")
  );
}

async function verifySingleCitation(
  citation: ExtractedCitation,
  client: Pick<DosLawClient, "verifyCitation" | "checkEffectiveness">,
  asOfDate: string
): Promise<AuditCitationItem> {
  if (citation.kind === "canonical_uri" && citation.canonicalUri) {
    try {
      const eff = await client.checkEffectiveness({
        doc_uri_or_node_uri: citation.canonicalUri,
        as_of_date: asOfDate,
      });
      return evaluateEffectivenessPayload(citation, eff, asOfDate);
    } catch (err) {
      if (isPerCitationNotFoundError(err)) {
        return {
          key: citation.key,
          kind: citation.kind,
          matchedText: citation.matchedText,
          docType: citation.docType,
          canonicalUri: citation.canonicalUri,
          ...(citation.fragment !== undefined ? { fragment: citation.fragment } : {}),
          lines: citation.lines,
          occurrences: citation.occurrences,
          status: "UNRESOLVED",
          invalid: true,
          warnings: [],
          modifyingEdges: [],
          error: err.message,
        };
      }
      throw err;
    }
  }

  const citedDocNumber = (citation.docNumber ?? citation.matchedText).slice(0, 128);
  let verifyRes: VerifyCitationResponse;
  try {
    verifyRes = await client.verifyCitation({
      claim_text: citation.claimText,
      cited_doc_number: citedDocNumber,
      ...(citation.article !== undefined
        ? { cited_article: citation.article.slice(0, 128) }
        : {}),
      as_of_date: asOfDate,
    });
  } catch (err) {
    if (isPerCitationNotFoundError(err)) {
      return {
        key: citation.key,
        kind: citation.kind,
        matchedText: citation.matchedText,
        docType: citation.docType,
        ...(citation.docNumber !== undefined ? { docNumber: citation.docNumber } : {}),
        lines: citation.lines,
        occurrences: citation.occurrences,
        status: "UNRESOLVED",
        invalid: true,
        warnings: [],
        modifyingEdges: [],
        error: err.message,
      };
    }
    throw err;
  }

  const primary = verifyRes.evidence_pack?.evidence?.[0];
  const resolvedUri = primary?.node_uri || undefined;
  const effAlreadyReturned =
    verifyRes.verdict === "expired" ||
    (primary?.effectiveness_at_date !== undefined &&
      VALID_EFFECTIVENESS_SET.has(primary.effectiveness_at_date)) ||
    verifyRes.effective_on_date === true;

  if (
    verifyRes.citation_exists &&
    verifyRes.verdict !== "not_found" &&
    resolvedUri &&
    !effAlreadyReturned
  ) {
    try {
      const eff = await client.checkEffectiveness({
        doc_uri_or_node_uri: resolvedUri,
        as_of_date: asOfDate,
      });
      return evaluateEffectivenessPayload(citation, eff, asOfDate, {
        resolvedUri,
        verdict: verifyRes.verdict,
        officialUrl: primary?.official_url ?? null,
        extraWarnings: verifyRes.evidence_pack?.warnings ?? [],
      });
    } catch (err) {
      if (!isPerCitationNotFoundError(err)) {
        throw err;
      }
      // Fall back to verifyCitation fields if /effectiveness returned 404.
    }
  }

  return evaluateVerifyCitationOnly(citation, verifyRes, asOfDate);
}

/**
 * Extracts and optionally verifies Vietnamese legal citations in `text`.
 */
export async function auditCitationsText(
  text: string,
  options: AuditCitationsOptions = {}
): Promise<AuditCitationsReport> {
  const source = options.source ?? "<input>";
  const offline = options.offline === true;
  const extracted = extractCitationsFromText(text);
  const totalOccurrences = extracted.reduce(
    (sum, item) => sum + item.occurrences.length,
    0
  );

  if (offline) {
    const items: AuditCitationItem[] = extracted.map((citation) => ({
      key: citation.key,
      kind: citation.kind,
      matchedText: citation.matchedText,
      docType: citation.docType,
      ...(citation.docNumber !== undefined ? { docNumber: citation.docNumber } : {}),
      ...(citation.canonicalUri !== undefined
        ? { canonicalUri: citation.canonicalUri }
        : {}),
      ...(citation.fragment !== undefined ? { fragment: citation.fragment } : {}),
      lines: citation.lines,
      occurrences: citation.occurrences,
      status: "EXTRACTED",
      invalid: false,
      warnings: [],
      modifyingEdges: [],
    }));
    return {
      ok: true,
      mode: "offline",
      source,
      ...(options.asOfDate !== undefined ? { asOfDate: options.asOfDate } : {}),
      totalOccurrences,
      uniqueCitations: items.length,
      summary: {
        valid: 0,
        amended: 0,
        expired: 0,
        notYetEffective: 0,
        unresolved: 0,
        invalid: 0,
      },
      citations: items,
    };
  }

  if (!options.client) {
    throw new Error("auditCitationsText requires options.client in live mode.");
  }

  const asOfDate = options.asOfDate ?? getVietnamTodayIsoDate();
  const concurrency = options.concurrency ?? DEFAULT_AUDIT_CONCURRENCY;
  const items = await mapWithConcurrency(extracted, concurrency, (citation) =>
    verifySingleCitation(citation, options.client!, asOfDate)
  );

  const summary: AuditCitationsSummary = {
    valid: items.filter((i) => i.status === "VALID").length,
    amended: items.filter((i) => i.status === "AMENDED").length,
    expired: items.filter((i) => i.status === "EXPIRED").length,
    notYetEffective: items.filter((i) => i.status === "NOT_YET_EFFECTIVE").length,
    unresolved: items.filter((i) => i.status === "UNRESOLVED").length,
    invalid: items.filter((i) => i.invalid).length,
  };

  return {
    ok: summary.invalid === 0,
    mode: "live",
    source,
    asOfDate,
    totalOccurrences,
    uniqueCitations: items.length,
    summary,
    citations: items,
  };
}

/**
 * Formats an `AuditCitationsReport` into a concise human-readable terminal report.
 */
export function formatAuditReport(report: AuditCitationsReport): string {
  const headerPrefix =
    report.mode === "offline"
      ? "Citation Audit (offline)"
      : `Citation Audit (as of ${report.asOfDate})`;
  const lines: string[] = [
    `${headerPrefix} — ${report.source} | ${report.uniqueCitations} unique citation(s) (${report.totalOccurrences} occurrence(s))`,
  ];

  if (report.citations.length === 0) {
    lines.push("", "No Vietnamese legal citations found.");
    return lines.join("\n");
  }

  lines.push("", "Citations:");
  report.citations.forEach((item, index) => {
    const lineList = item.lines.join(", ");
    lines.push(
      `  ${index + 1}. [${item.status}] ${item.matchedText} | lines: ${lineList}`
    );

    const meta: string[] = [];
    meta.push(`Type: ${item.docType}`);
    if (item.docNumber) {
      meta.push(`Doc: ${item.docNumber}`);
    }
    const displayUri = item.resolvedUri ?? item.canonicalUri;
    if (displayUri) {
      meta.push(`URI: ${displayUri}`);
    }
    if (item.fragment) {
      meta.push(`Fragment: #${item.fragment}`);
    }
    if (item.effectivenessStatus) {
      meta.push(`Effectiveness: ${item.effectivenessStatus}`);
    }
    if (item.verdict) {
      meta.push(`Verdict: ${item.verdict}`);
    }
    if (item.validRange && item.validRange.length >= 2) {
      meta.push(`Valid: ${item.validRange[0]} .. ${item.validRange[1] ?? "present"}`);
    }
    if (meta.length > 0) {
      lines.push(`     ${meta.join(" | ")}`);
    }

    if (item.modifyingEdges.length > 0) {
      const edgeSummaries = item.modifyingEdges.slice(0, 3).map((edge) => {
        const target = edge.targetDoc ?? edge.sourceOrTargetUri ?? "related";
        return edge.effectiveFrom
          ? `${edge.relationType} ${target} (${edge.effectiveFrom})`
          : `${edge.relationType} ${target}`;
      });
      const extraCount = item.modifyingEdges.length - edgeSummaries.length;
      const suffix = extraCount > 0 ? `, +${extraCount} more` : "";
      lines.push(`     Modifications: ${edgeSummaries.join("; ")}${suffix}`);
    }
    if (item.warnings.length > 0) {
      lines.push(`     Warnings: ${item.warnings.join("; ")}`);
    }
    if (item.officialUrl) {
      lines.push(`     Official URL: ${item.officialUrl}`);
    }
    if (item.error) {
      lines.push(`     Note: ${item.error}`);
    }
  });

  lines.push("");
  if (report.mode === "offline") {
    lines.push(
      `Summary: ${report.uniqueCitations} unique citation(s) extracted across ${report.totalOccurrences} occurrence(s) (offline mode, no network checks performed).`
    );
  } else {
    const parts = [
      `${report.summary.valid} valid`,
      `${report.summary.amended} amended`,
      `${report.summary.expired} expired`,
    ];
    if (report.summary.notYetEffective > 0) {
      parts.push(`${report.summary.notYetEffective} not_yet_effective`);
    }
    parts.push(`${report.summary.unresolved} unresolved`);
    if (report.summary.invalid > 0) {
      parts.push(`${report.summary.invalid} invalid`);
    }
    lines.push(`Summary: ${parts.join(", ")}`);
  }

  return lines.join("\n");
}

function decodeUtf8Bounded(raw: Buffer): string | null {
  if (raw.byteLength > MAX_AUDIT_FILE_BYTES) {
    return null;
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const decoded = decoder.decode(raw);
  return decoded.startsWith("\uFEFF") ? decoded.slice(1) : decoded;
}

async function readStdinBounded(stdin: Readable): Promise<{
  text?: string;
  error?: string;
}> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of stdin) {
    const buf =
      typeof chunk === "string"
        ? Buffer.from(chunk, "utf8")
        : Buffer.isBuffer(chunk)
          ? chunk
          : Buffer.from(chunk as Uint8Array);
    totalBytes += buf.byteLength;
    if (totalBytes > MAX_AUDIT_FILE_BYTES) {
      return {
        error: `Error: stdin exceeds maximum allowed size of 2 MiB (${MAX_AUDIT_FILE_BYTES} bytes).`,
      };
    }
    chunks.push(buf);
  }

  const combined = Buffer.concat(chunks);
  try {
    const text = decodeUtf8Bounded(combined);
    if (text === null) {
      return {
        error: `Error: stdin exceeds maximum allowed size of 2 MiB (${MAX_AUDIT_FILE_BYTES} bytes).`,
      };
    }
    return { text };
  } catch {
    return { error: "Error: stdin input is not valid UTF-8 text." };
  }
}

function readFileBounded(filePath: string): { text?: string; error?: string } {
  let stats;
  try {
    stats = statSync(filePath);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: `Error: unable to access file "${filePath}": ${msg}` };
  }

  if (stats.isDirectory()) {
    return { error: `Error: "${filePath}" is a directory, expected a file.` };
  }

  if (stats.size > MAX_AUDIT_FILE_BYTES) {
    return {
      error: `Error: file "${filePath}" (${stats.size} bytes) exceeds maximum allowed size of 2 MiB (${MAX_AUDIT_FILE_BYTES} bytes).`,
    };
  }

  let raw: Buffer;
  try {
    raw = readFileSync(filePath);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: `Error: unable to read file "${filePath}": ${msg}` };
  }

  if (raw.byteLength > MAX_AUDIT_FILE_BYTES) {
    return {
      error: `Error: file "${filePath}" (${raw.byteLength} bytes) exceeds maximum allowed size of 2 MiB (${MAX_AUDIT_FILE_BYTES} bytes).`,
    };
  }

  try {
    const text = decodeUtf8Bounded(raw);
    if (text === null) {
      return {
        error: `Error: file "${filePath}" exceeds maximum allowed size of 2 MiB (${MAX_AUDIT_FILE_BYTES} bytes).`,
      };
    }
    return { text };
  } catch {
    return { error: `Error: file "${filePath}" is not valid UTF-8 text.` };
  }
}

function formatAuditApiError(err: unknown): string {
  if (err instanceof DosLawApiError) {
    const meta: string[] = [`HTTP ${err.status}`];
    if (err.code) {
      meta.push(String(err.code));
    }
    if (err.errorType) {
      meta.push(err.errorType);
    }
    const suffix: string[] = [];
    if (err.requestId) {
      suffix.push(`request_id=${err.requestId}`);
    }
    if (err.retryAfterSeconds !== undefined) {
      suffix.push(`retry_after=${err.retryAfterSeconds}s`);
    }
    const suffixText = suffix.length > 0 ? ` [${suffix.join(", ")}]` : "";
    return `Error: audit-citations failed (${meta.join(", ")}): ${err.message}${suffixText}`;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return `Error: audit-citations failed: ${msg}`;
}

/**
 * Executes the `dos-law-check audit-citations <file>` CLI subcommand.
 */
export async function runAuditCitationsCommand(
  parsed: ParsedCliArgs,
  io: CliIo
): Promise<number> {
  const rawApiKeyEnv = parsed.flags["api-key-env"];
  const flagApiKey = !parsed.missingValueFlags.has("api-key")
    ? parsed.flags["api-key"]
    : undefined;
  const envApiKey =
    rawApiKeyEnv && !parsed.missingValueFlags.has("api-key-env")
      ? io.env[rawApiKeyEnv.trim()]
      : undefined;
  const redact = createAuditRedactor([
    flagApiKey,
    envApiKey,
    io.env[DEFAULT_API_KEY_ENV],
  ]);

  const stdout = (line: string): void => {
    io.stdout(redact(line));
  };
  const stderr = (line: string): void => {
    io.stderr(redact(line));
  };

  for (const key of Object.keys(parsed.flags)) {
    if (!AUDIT_ALLOWED_FLAGS.has(key)) {
      stderr(`Error: unknown option --${key} for audit-citations.`);
      return 1;
    }
  }

  for (const missing of parsed.missingValueFlags) {
    stderr(`Error: --${missing} requires a value.`);
    return 1;
  }

  for (const boolFlag of AUDIT_BOOLEAN_FLAGS) {
    const rawVal = parsed.flags[boolFlag];
    if (rawVal !== undefined && rawVal !== "true" && rawVal !== "false") {
      stderr(`Error: --${boolFlag} does not accept a value ("${rawVal}").`);
      return 1;
    }
  }

  for (const pos of parsed.positional) {
    if (pos !== "-" && pos.startsWith("-")) {
      stderr(`Error: unknown option ${pos} for audit-citations.`);
      return 1;
    }
  }

  if (parsed.positional.length === 0) {
    stderr(
      "Error: audit-citations requires a <file> path or '-' for stdin. Run with --help for usage."
    );
    return 1;
  }

  if (parsed.positional.length > 1) {
    stderr(
      `Error: unexpected argument "${parsed.positional[1]}" for audit-citations.`
    );
    return 1;
  }

  const targetFile = parsed.positional[0]!;
  if (targetFile.trim().length === 0) {
    stderr("Error: audit-citations requires a non-empty <file> path or '-'.");
    return 1;
  }

  const rawAsOf = parsed.flags["as-of"] ?? parsed.flags["as-of-date"];
  let asOfDate: string | undefined;
  if (rawAsOf !== undefined) {
    const parsedDate = parseIsoDate(rawAsOf);
    if (!parsedDate) {
      stderr(`Error: --as-of must be a valid YYYY-MM-DD date (got "${rawAsOf}").`);
      return 1;
    }
    asOfDate = parsedDate;
  }

  const rawBaseUrl = parsed.flags["base-url"] ?? DEFAULT_BASE_URL;
  if (rawBaseUrl.trim().length === 0 || !isAllowedEndpointUrl(rawBaseUrl)) {
    stderr(
      "Error: --base-url must use https:// or local loopback http://127.0.0.1 / http://localhost."
    );
    return 1;
  }
  const baseUrl = rawBaseUrl.replace(/\/+$/, "");

  if (rawApiKeyEnv !== undefined && rawApiKeyEnv.trim().length === 0) {
    stderr("Error: --api-key-env requires a non-empty environment variable name.");
    return 1;
  }
  const apiKeyEnv = rawApiKeyEnv?.trim() || DEFAULT_API_KEY_ENV;

  if (flagApiKey !== undefined && flagApiKey.trim().length === 0) {
    stderr("Error: --api-key requires a non-empty API key.");
    return 1;
  }

  const offline =
    parsed.flags["offline"] === "true" || parsed.flags["extract-only"] === "true";
  const jsonOutput = parsed.flags["json"] === "true";
  const failOnInvalid = parsed.flags["fail-on-invalid"] === "true";

  let client: DosLawClient | undefined;
  if (!offline) {
    const rawKey = flagApiKey?.trim() ?? io.env[apiKeyEnv]?.trim();
    if (!rawKey) {
      stderr(
        `Error: API key is required in live mode. Set ${apiKeyEnv}, pass --api-key <key>, or pass --offline.`
      );
      return 1;
    }
    client = new DosLawClient({
      apiKey: rawKey,
      baseUrl,
      ...(io.fetch ? { fetch: io.fetch } : {}),
    });
  }

  const loaded =
    targetFile === "-"
      ? await readStdinBounded(io.stdin ?? process.stdin)
      : readFileBounded(targetFile);
  if (loaded.error !== undefined || loaded.text === undefined) {
    stderr(loaded.error ?? "Error: failed to read input.");
    return 1;
  }

  const sourceLabel = targetFile === "-" ? "<stdin>" : targetFile;

  try {
    const report = await auditCitationsText(loaded.text, {
      offline,
      source: sourceLabel,
      ...(asOfDate !== undefined ? { asOfDate } : {}),
      ...(client !== undefined ? { client } : {}),
    });

    stdout(jsonOutput ? JSON.stringify(report, null, 2) : formatAuditReport(report));
    if (!offline && failOnInvalid && report.summary.invalid > 0) {
      return 1;
    }
    return 0;
  } catch (err) {
    stderr(formatAuditApiError(err));
    return 1;
  }
}
