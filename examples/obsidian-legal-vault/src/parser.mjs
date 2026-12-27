/**
 * Zero-dependency, runtime-agnostic Obsidian Markdown parser for Vietnamese legal citations
 * (`vn/...`), superseded decrees (`01/2021/NĐ-CP` -> `168/2025/NĐ-CP`), DVCQG TTHC procedure
 * codes (`1.001193`, `1.004602`, `2.002043`), Vietnam HS tariff codes, and allowlisted
 * `https://luat.app/` & `https://dichvucong.gov.vn/` links.
 *
 * Preserves exact 1-based line numbers, handles UTF-8 BOM and empty YAML frontmatter,
 * and masks well-formed `<!-- dos-law-audit:start --> ... <!-- dos-law-audit:end -->`
 * callouts and `dos_law_*` frontmatter keys so re-auditing notes is strictly idempotent.
 *
 * @license Apache-2.0
 */

import {
  formatHsCodeDigits,
  isValidTthcProcedureCode,
  normalizeHsCodeInput,
  sanitizeDvcqgUrl,
  sanitizeLuatAppUrl,
  validateCanonicalUriSyntax,
} from "./core-security.mjs";

export const AUDIT_BLOCK_START = "<!-- dos-law-audit:start -->";
export const AUDIT_BLOCK_END = "<!-- dos-law-audit:end -->";
export const VAULT_REPORT_MARKER = "<!-- dos-law-vault-report -->";

/**
 * Matches leading YAML frontmatter, including empty frontmatter (`---\n---`).
 * Caller should strip any leading UTF-8 BOM (`\uFEFF`) before matching.
 */
export const FRONTMATTER_RE =
  /^---\r?\n(?:---(?:\r?\n|$)|([\s\S]*?)\r?\n---(?:\r?\n|$))/;

/**
 * Known superseded Vietnamese legal decrees tracked deterministically for offline
 * and pre-flight drift detection (aligned with DOS/Luat #545).
 */
export const SUPERSEDED_DECREES = Object.freeze([
  Object.freeze({
    docNumber: "01/2021/NĐ-CP",
    canonicalUri: "vn/nd/2021/01-nd-cp",
    uriAliases: Object.freeze(["vn/nd/2021/01-nd-cp", "vn/nd/2021/01-2021-nd-cp"]),
    pattern: /0?1\/2021\/N[ĐD]-CP/giu,
    replacementDocNumber: "168/2025/NĐ-CP",
    replacementUri: "vn/nd/2025/168-nd-cp",
    effectiveStartDate: "2021-01-04",
    supersededEffectiveDate: "2025-07-01",
    driftSeverity: "expired",
    messageEn:
      "Decree 01/2021/NĐ-CP expired and was replaced by Decree 168/2025/NĐ-CP on enterprise registration (effective 2025-07-01).",
    messageVi:
      "Nghị định 01/2021/NĐ-CP đã hết hiệu lực và được thay thế bởi Nghị định 168/2025/NĐ-CP về đăng ký doanh nghiệp (hiệu lực từ 2025-07-01).",
  }),
  Object.freeze({
    docNumber: "123/2020/NĐ-CP",
    canonicalUri: "vn/nd/2020/123-nd-cp",
    uriAliases: Object.freeze(["vn/nd/2020/123-nd-cp", "vn/nd/2020/123-2020-nd-cp"]),
    pattern: /123\/2020\/N[ĐD]-CP/giu,
    replacementDocNumber: "254/2026/NĐ-CP",
    replacementUri: "vn/nd/2026/254-nd-cp",
    effectiveStartDate: "2022-07-01",
    supersededEffectiveDate: "2026-07-01",
    driftSeverity: "expired",
    messageEn:
      "Decree 123/2020/NĐ-CP expired and was replaced by Decree 254/2026/NĐ-CP on e-invoices and e-vouchers (effective 2026-07-01; Art. 44(2) paper-receipt transitional exception applies through 2026-12-31).",
    messageVi:
      "Nghị định 123/2020/NĐ-CP đã hết hiệu lực và được thay thế bởi Nghị định 254/2026/NĐ-CP về hóa đơn, chứng từ điện tử (hiệu lực từ 2026-07-01; ngoại lệ chuyển tiếp biên lai giấy tại Điều 44(2) đến hết 2026-12-31).",
  }),
  Object.freeze({
    docNumber: "70/2025/NĐ-CP",
    canonicalUri: "vn/nd/2025/70-nd-cp",
    uriAliases: Object.freeze(["vn/nd/2025/70-nd-cp", "vn/nd/2025/70-2025-nd-cp"]),
    pattern: /70\/2025\/N[ĐD]-CP/giu,
    replacementDocNumber: "254/2026/NĐ-CP",
    replacementUri: "vn/nd/2026/254-nd-cp",
    effectiveStartDate: "2025-06-01",
    supersededEffectiveDate: "2026-07-01",
    driftSeverity: "expired",
    messageEn:
      "Decree 70/2025/NĐ-CP expired and was replaced by Decree 254/2026/NĐ-CP on e-invoices and e-vouchers (effective 2026-07-01; Art. 44(2) paper-receipt transitional exception applies through 2026-12-31).",
    messageVi:
      "Nghị định 70/2025/NĐ-CP đã hết hiệu lực và được thay thế bởi Nghị định 254/2026/NĐ-CP về hóa đơn, chứng từ điện tử (hiệu lực từ 2026-07-01; ngoại lệ chuyển tiếp biên lai giấy tại Điều 44(2) đến hết 2026-12-31).",
  }),
]);

const URI_CANDIDATE_RE =
  /vn\/[a-z0-9_-]+\/[0-9]{4}\/[a-z0-9][a-z0-9-]*(?:\/[a-z0-9_-]+)*(?:#[A-Za-z0-9_-]+)?/g;
const URL_TOKEN_RE = /https?:\/\/[^\s"'`<>()[\]{},;!*|~\\“”‘’«»…–—]+/gi;

const HS_EDITION_YEARS_NON_HEADING = new Set([
  "1988",
  "1992",
  "1996",
  "2012",
  "2017",
  "2022",
  "2027",
  "2028",
]);
const HS_AMBIGUOUS_EDITION_YEARS = new Set(["2002", "2007"]);
const EDITION_CONTEXT_RE = /(?:danh\s+mục|phiên\s+bản|edition|version|nomenclature)/iu;
const DIGIT_COUNT_SUFFIX_RE =
  /^(?:[^\S\r\n]+|-)(?:(?:chữ[^\S\r\n]+)?số|digits?)(?![\p{L}\p{N}_])/iu;
const DIGIT_COUNT_LIST_SUFFIX_RE =
  /^(?:(?:[^\S\r\n]*[,/][^\S\r\n]*(?:(?:và|hoặc|and|or)[^\S\r\n]+)?|[^\S\r\n]+(?:và|hoặc|and|or)[^\S\r\n]+)[2468])+[^\S\r\n]+(?:(?:chữ[^\S\r\n]+)?số|digits?)(?![\p{L}\p{N}_])/iu;
const DIGIT_COUNT_TOKEN_RE = /^\d+(?:\/\d+)*-(?:digits?|(?:chữ-?)?số)$/iu;
const LEGAL_DOC_NUMBER_RE = /^\d+\/(?:19|20)\d{2}\//;
const DIGIT_COUNT_CANDIDATE_RE = /^(?:\d{1,2}|[2468](?:[/-][2468])+)$/;
const QUANTITY_UNIT_SUFFIX_RE =
  /^(?:[^\S\r\n]*[%$]|[^\S\r\n]+(?:chiếc|cái|bộ(?![^\S\r\n]+(?:phận|nhớ|xử|nguồn))|con|lô|ngày|tháng|năm|kg|g|tấn|lít|mét|thùng|hộp|gói|chỗ|container|cont|kiện|pallet|đồng(?![^\S\r\n]+(?:thau|đỏ|hồ|bộ))|đ|triệu|tỷ|ngàn|nghìn|usd|vnd|vnđ|eur|pcs|units?|sản[^\S\r\n]+phẩm)(?![\p{L}\p{N}_]))/iu;
const UNAMBIGUOUS_HS_CODE_RE = /^(?:\d{4}\.\d{2}(?:\.\d{2})?|\d{4}[ ]+\d{2}[ ]+\d{2})$/;
const THOUSANDS_GROUPED_RE = /^\d{1,3}(?:\.\d{3})+$/;
const CANONICAL_468_HS_RE = /^(?:\d{4}(?:\.\d{2}){0,2}|\d{6}|\d{8})$/;
const CANONICAL_HS_CONTINUATION_RE =
  /^(?:\d{4}\.\d{2}(?:\.\d{2})?|\d{4}[ ]+\d{2}(?:[ ]+\d{2})?|\d{6}|\d{8})$/;
const CELL_DECORATION_CHARS = new Set(["*", "_", "`", '"', "'", "[", "]", " ", "\t"]);

function maskPreservingNewlines(segment) {
  return segment.replace(/[^\r\n]/g, " ");
}

/**
 * Masks well-formed `<!-- dos-law-audit:start --> ... <!-- dos-law-audit:end -->` blocks
 * and `dos_law_*` frontmatter metadata lines while preserving exact line numbers.
 * Never masks to EOF if an end marker is missing, so citations after a broken marker remain audited.
 */
export function maskGeneratedAuditRegions(markdown) {
  const raw = String(markdown ?? "");
  const hasBom = raw.startsWith("\uFEFF");
  let out = hasBom ? raw.slice(1) : raw;

  // 1. Mask `dos_law_*` lines inside top YAML frontmatter so generated metadata is never re-parsed.
  const fmMatch = FRONTMATTER_RE.exec(out);
  if (fmMatch) {
    const fmRaw = fmMatch[0];
    const maskedFm = fmRaw
      .split(/\r?\n/)
      .map((line) => (/^dos_law_[a-z0-9_]+\s*:/i.test(line) ? maskPreservingNewlines(line) : line))
      .join("\n");
    out = maskedFm + out.slice(fmRaw.length);
  }

  // 2. Mask ONLY properly closed callout blocks without an orphaned inner start marker.
  let cursor = 0;
  while (cursor < out.length) {
    const startIdx = out.indexOf(AUDIT_BLOCK_START, cursor);
    if (startIdx === -1) break;
    const afterStart = startIdx + AUDIT_BLOCK_START.length;
    const endIdx = out.indexOf(AUDIT_BLOCK_END, afterStart);
    if (endIdx === -1) {
      // Unclosed marker: do NOT mask through EOF.
      break;
    }
    const nestedStart = out.indexOf(AUDIT_BLOCK_START, afterStart);
    if (nestedStart !== -1 && nestedStart < endIdx) {
      // Orphaned earlier start marker before a complete block: leave [startIdx, nestedStart) unmasked.
      cursor = nestedStart;
      continue;
    }
    const sliceEnd = endIdx + AUDIT_BLOCK_END.length;
    out =
      out.slice(0, startIdx) +
      maskPreservingNewlines(out.slice(startIdx, sliceEnd)) +
      out.slice(sliceEnd);
    cursor = sliceEnd;
  }

  return hasBom ? `\uFEFF${out}` : out;
}

/**
 * Parses leading YAML frontmatter (`--- ... ---`), handling UTF-8 BOM and empty frontmatter.
 */
export function extractFrontmatter(markdown) {
  const raw = String(markdown ?? "");
  const hasBom = raw.startsWith("\uFEFF");
  const text = hasBom ? raw.slice(1) : raw;
  const match = FRONTMATTER_RE.exec(text);
  if (!match) {
    return { hasFrontmatter: false, hasBom, raw: "", fields: {}, bodyStartOffset: hasBom ? 1 : 0 };
  }
  const fmBody = match[1] ?? "";
  const fields = {};
  for (const line of fmBody.split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (kv) {
      fields[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, "");
    }
  }
  return {
    hasFrontmatter: true,
    hasBom,
    raw: fmBody,
    fields,
    bodyStartOffset: match[0].length + (hasBom ? 1 : 0),
  };
}

function buildLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function getLineNumber(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi + 1;
}

function stripTrailingPunctuation(raw) {
  let out = raw;
  while (
    out.length > 0 &&
    (out.endsWith(":") ||
      out.endsWith(";") ||
      out.endsWith(",") ||
      out.endsWith(")") ||
      out.endsWith("]") ||
      out.endsWith("`") ||
      out.endsWith('"') ||
      out.endsWith("'") ||
      out.endsWith("*") ||
      out.endsWith("_") ||
      out.endsWith("~") ||
      out.endsWith("|") ||
      out.endsWith("."))
  ) {
    out = out.slice(0, -1);
  }
  return out;
}

function extractAuthorityPortion(rawUrl) {
  const schemeEnd = rawUrl.indexOf("://");
  if (schemeEnd === -1) return "";
  const rest = rawUrl.slice(schemeEnd + 3);
  const slashIdx = rest.search(/[/?#]/);
  return (slashIdx === -1 ? rest : rest.slice(0, slashIdx)).toLowerCase();
}

function isUriBoundaryChar(ch) {
  if (!ch) return false;
  if (ch === "/" || ch === "-" || ch === "_") return true;
  return /[\p{L}\p{N}\p{M}]/u.test(ch);
}

function isLeadingCodeBoundaryChar(ch) {
  if (!ch) return false;
  if (ch === "/" || ch === "." || ch === "_" || ch === "-") return true;
  return /[\p{L}\p{N}\p{M}]/u.test(ch);
}

function isTrailingCodeBoundaryChar(text, endIdx) {
  const ch = text[endIdx];
  if (!ch) return false;
  if (ch === "/" || ch === "_" || ch === "-") return true;
  if (ch === ".") {
    const next = text[endIdx + 1];
    return Boolean(next && (next === "." || /[\p{L}\p{N}\p{M}]/u.test(next)));
  }
  return /[\p{L}\p{N}\p{M}]/u.test(ch);
}

function upsertFoundItem(map, key, createItem, matchedText, line) {
  const existing = map.get(key);
  if (!existing) {
    const created = createItem();
    Object.defineProperty(created, "_lineSet", {
      value: new Set(created.lines),
      enumerable: false,
    });
    map.set(key, created);
    return;
  }
  existing.occurrences.push({ matchedText, line });
  if (!existing._lineSet.has(line)) {
    existing._lineSet.add(line);
    existing.lines.push(line);
  }
}

/**
 * Looks up whether a Canonical URI matches a known superseded decree (including sub-article URIs
 * like `vn/nd/2021/01-nd-cp/art-24`).
 */
export function matchSupersededDecreeByUri(canonicalUri) {
  if (typeof canonicalUri !== "string") return null;
  for (const entry of SUPERSEDED_DECREES) {
    const aliases = entry.uriAliases || [entry.canonicalUri];
    for (const alias of aliases) {
      if (canonicalUri === alias || canonicalUri.startsWith(`${alias}/`)) {
        return entry;
      }
    }
  }
  return null;
}

/**
 * Extracts Canonical Vietnamese Legal URIs (`vn/...`), `luat.app` portal URLs (flagging
 * off-origin/insecure `luat.app` links), and known superseded decree mentions (`01/2021/NĐ-CP`).
 */
export function findLegalCitations(text) {
  if (!text) return [];
  const lineStarts = buildLineStarts(text);
  const found = new Map();
  const consumed = new Uint8Array(text.length);
  const markConsumed = (start, end) => {
    const hi = Math.min(end, consumed.length);
    for (let i = Math.max(0, start); i < hi; i += 1) {
      consumed[i] = 1;
    }
  };

  // 1. Inspect `luat.app` URLs first so malformed/off-origin links are flagged and valid ones extract URIs.
  URL_TOKEN_RE.lastIndex = 0;
  let match;
  while ((match = URL_TOKEN_RE.exec(text)) !== null) {
    const start = match.index;
    let rawUrl = stripTrailingPunctuation(match[0]);
    while (rawUrl.endsWith("?")) rawUrl = rawUrl.slice(0, -1);
    if (!rawUrl) continue;
    const authority = extractAuthorityPortion(rawUrl);
    if (!authority.includes("luat.app")) {
      continue;
    }
    const end = start + rawUrl.length;
    markConsumed(start, end);
    const line = getLineNumber(lineStarts, start);

    const safeUrl = sanitizeLuatAppUrl(rawUrl);
    if (!safeUrl) {
      const key = `bad-luat-url:${rawUrl}`;
      upsertFoundItem(
        found,
        key,
        () => ({
          key,
          kind: "luat_app_url",
          matchedText: rawUrl,
          sourceUrl: rawUrl,
          lines: [line],
          occurrences: [{ matchedText: rawUrl, line }],
          status: "INVALID_LUAT_APP_URL",
          invalid: true,
          warnings: [],
          error:
            "Luat.app URL must use exact https://luat.app/ origin on default port 443 without credentials.",
        }),
        rawUrl,
        line
      );
      continue;
    }

    const parsed = new URL(safeUrl);
    const pathMatch = /^\/(?:law\/)?(vn\/.+)$/.exec(parsed.pathname);
    if (pathMatch) {
      const uriCandidate = pathMatch[1].replace(/\/+$/, "");
      const errReason = validateCanonicalUriSyntax(uriCandidate);
      if (errReason) {
        const key = `bad-uri:${uriCandidate}`;
        upsertFoundItem(
          found,
          key,
          () => ({
            key,
            kind: "canonical_uri",
            matchedText: uriCandidate,
            canonicalUri: uriCandidate,
            sourceUrl: safeUrl,
            lines: [line],
            occurrences: [{ matchedText: uriCandidate, line }],
            status: "INVALID_URI",
            invalid: true,
            warnings: [],
            error: errReason,
          }),
          uriCandidate,
          line
        );
      } else {
        const cleanUri = uriCandidate.split("#")[0];
        const key = `uri:${cleanUri}`;
        upsertFoundItem(
          found,
          key,
          () => ({
            key,
            kind: "canonical_uri",
            matchedText: cleanUri,
            canonicalUri: cleanUri,
            sourceUrl: safeUrl,
            lines: [line],
            occurrences: [{ matchedText: cleanUri, line }],
            status: "EXTRACTED",
            invalid: false,
            warnings: [],
          }),
          cleanUri,
          line
        );
      }
    }
  }

  // 2. Scan bare `vn/...` Canonical URI candidates (valid and malformed).
  URI_CANDIDATE_RE.lastIndex = 0;
  while ((match = URI_CANDIDATE_RE.exec(text)) !== null) {
    const start = match.index;
    // Trim trailing `_` that belongs to Markdown emphasis (`_vn/.../art-24_`, `_vn/...#frag_`, `__vn/...__`).
    let raw = match[0];
    while (raw.endsWith("_")) {
      raw = raw.slice(0, -1);
    }
    if (!raw) continue;
    const end = start + raw.length;
    if (consumed[start] === 1) continue;

    // Count balanced runs of 1-3 leading/trailing `_` emphasis delimiters.
    let leadUnderscores = 0;
    while (leadUnderscores < 3 && text[start - 1 - leadUnderscores] === "_") {
      leadUnderscores += 1;
    }
    let trailUnderscores = 0;
    while (trailUnderscores < 3 && text[end + trailUnderscores] === "_") {
      trailUnderscores += 1;
    }
    const isPairedEmphasis =
      leadUnderscores > 0 &&
      leadUnderscores === trailUnderscores &&
      !isUriBoundaryChar(text[start - 1 - leadUnderscores]) &&
      !isUriBoundaryChar(text[end + trailUnderscores]);

    const prevCh = text[start - 1];
    const nextCh = text[end];
    const isSingleTrailingSlash = nextCh === "/" && !isUriBoundaryChar(text[end + 1]);
    if (
      (!isPairedEmphasis && isUriBoundaryChar(prevCh)) ||
      (!isPairedEmphasis && !isSingleTrailingSlash && isUriBoundaryChar(nextCh))
    ) {
      continue;
    }
    markConsumed(start, isSingleTrailingSlash ? end + 1 : end);
    const line = getLineNumber(lineStarts, start);
    const errReason = validateCanonicalUriSyntax(raw);
    if (errReason) {
      const key = `bad-uri:${raw}`;
      upsertFoundItem(
        found,
        key,
        () => ({
          key,
          kind: "canonical_uri",
          matchedText: raw,
          canonicalUri: raw,
          lines: [line],
          occurrences: [{ matchedText: raw, line }],
          status: "INVALID_URI",
          invalid: true,
          warnings: [],
          error: errReason,
        }),
        raw,
        line
      );
    } else {
      const cleanUri = raw.split("#")[0];
      const key = `uri:${cleanUri}`;
      upsertFoundItem(
        found,
        key,
        () => ({
          key,
          kind: "canonical_uri",
          matchedText: cleanUri,
          canonicalUri: cleanUri,
          lines: [line],
          occurrences: [{ matchedText: cleanUri, line }],
          status: "EXTRACTED",
          invalid: false,
          warnings: [],
        }),
        cleanUri,
        line
      );
    }
  }

  // 3. Scan prose Vietnamese superseded decree numbers (e.g., `01/2021/NĐ-CP`).
  // Check boundaries in JS instead of regex lookbehind for iOS < 16.4 / Safari WebView compatibility.
  for (const decree of SUPERSEDED_DECREES) {
    decree.pattern.lastIndex = 0;
    while ((match = decree.pattern.exec(text)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      if (consumed[start] === 1) continue;
      const prevChar = text[start - 1];
      const nextChar = text[end];
      if ((prevChar && /[0-9/]/.test(prevChar)) || (nextChar && /[A-Za-z0-9/-]/.test(nextChar))) {
        continue;
      }
      const line = getLineNumber(lineStarts, start);
      const key = `uri:${decree.canonicalUri}`;
      upsertFoundItem(
        found,
        key,
        () => ({
          key,
          kind: "canonical_uri",
          matchedText: match[0],
          docNumber: decree.docNumber,
          canonicalUri: decree.canonicalUri,
          lines: [line],
          occurrences: [{ matchedText: match[0], line }],
          status: "EXTRACTED",
          invalid: false,
          warnings: [],
        }),
        match[0],
        line
      );
    }
  }

  return Array.from(found.values());
}

/**
 * Extracts DVCQG TTHC procedure codes (`1.001193`, `1.004602`, `2.002043.H26`),
 * malformed labeled codes, and non-allowlisted `dichvucong.gov.vn` URLs.
 */
export function findProcedureCitations(text) {
  if (!text) return [];
  const lineStarts = buildLineStarts(text);
  const found = new Map();
  const consumed = new Uint8Array(text.length);
  const markConsumed = (start, end) => {
    const hi = Math.min(end, consumed.length);
    for (let i = Math.max(0, start); i < hi; i += 1) {
      consumed[i] = 1;
    }
  };
  const isInsideConsumed = (idx) => idx >= 0 && idx < consumed.length && consumed[idx] === 1;

  // 1. Scan `dichvucong.gov.vn` URLs.
  URL_TOKEN_RE.lastIndex = 0;
  let match;
  while ((match = URL_TOKEN_RE.exec(text)) !== null) {
    const start = match.index;
    let rawUrl = stripTrailingPunctuation(match[0]);
    while (rawUrl.endsWith("?")) rawUrl = rawUrl.slice(0, -1);
    if (!rawUrl) continue;
    const authority = extractAuthorityPortion(rawUrl);
    if (!authority.includes("dichvucong.gov.vn")) continue;

    const end = start + rawUrl.length;
    markConsumed(start, end);
    const line = getLineNumber(lineStarts, start);

    const safeUrl = sanitizeDvcqgUrl(rawUrl);
    if (!safeUrl) {
      const key = `bad-dvcqg-url:${rawUrl}`;
      upsertFoundItem(
        found,
        key,
        () => ({
          key,
          kind: "dvcqg_url",
          matchedText: rawUrl,
          sourceUrl: rawUrl,
          lines: [line],
          occurrences: [{ matchedText: rawUrl, line }],
          status: "INVALID_DVCQG_URL",
          invalid: true,
          warnings: [],
          error:
            "DVCQG URL must use exact https://dichvucong.gov.vn/ origin on default port 443 without credentials.",
        }),
        rawUrl,
        line
      );
      continue;
    }

    const parsed = new URL(safeUrl);
    const maThuTuc = parsed.searchParams.get("ma_thu_tuc");
    if (maThuTuc !== null) {
      const trimmedCode = maThuTuc.trim();
      const nextChar = text[end];
      if (trimmedCode === "" && (nextChar === "{" || nextChar === "<")) {
        continue;
      }
      if (isValidTthcProcedureCode(trimmedCode)) {
        const key = `tthc:${trimmedCode}`;
        upsertFoundItem(
          found,
          key,
          () => ({
            key,
            kind: "procedure_code",
            matchedText: trimmedCode,
            procedureCode: trimmedCode,
            sourceUrl: safeUrl,
            lines: [line],
            occurrences: [{ matchedText: trimmedCode, line }],
            status: "EXTRACTED",
            invalid: false,
            warnings: [],
          }),
          trimmedCode,
          line
        );
      } else {
        const key = `bad-tthc:${trimmedCode}`;
        upsertFoundItem(
          found,
          key,
          () => ({
            key,
            kind: "procedure_code",
            matchedText: trimmedCode || rawUrl,
            procedureCode: trimmedCode,
            sourceUrl: safeUrl,
            lines: [line],
            occurrences: [{ matchedText: trimmedCode || rawUrl, line }],
            status: "INVALID_PROCEDURE_CODE",
            invalid: true,
            warnings: [],
            error: `Invalid DVCQG TTHC procedure code "${trimmedCode}": expected format like 1.001193 or 2.002043.H26.`,
          }),
          trimmedCode || rawUrl,
          line
        );
      }
    }
  }

  const recordCandidate = (rawCandidate, tokenOffset, line) => {
    markConsumed(tokenOffset, tokenOffset + rawCandidate.length);
    if (isValidTthcProcedureCode(rawCandidate)) {
      const key = `tthc:${rawCandidate}`;
      upsertFoundItem(
        found,
        key,
        () => ({
          key,
          kind: "procedure_code",
          matchedText: rawCandidate,
          procedureCode: rawCandidate,
          lines: [line],
          occurrences: [{ matchedText: rawCandidate, line }],
          status: "EXTRACTED",
          invalid: false,
          warnings: [],
        }),
        rawCandidate,
        line
      );
    } else {
      const key = `bad-tthc:${rawCandidate}`;
      upsertFoundItem(
        found,
        key,
        () => ({
          key,
          kind: "procedure_code",
          matchedText: rawCandidate,
          procedureCode: rawCandidate,
          lines: [line],
          occurrences: [{ matchedText: rawCandidate, line }],
          status: "INVALID_PROCEDURE_CODE",
          invalid: true,
          warnings: [],
          error: `Invalid DVCQG TTHC procedure code "${rawCandidate}": expected format like 1.001193 or 2.002043.H26.`,
        }),
        rawCandidate,
        line
      );
    }
  };

  // 2. Labeled TTHC codes (`Mã TTHC: 1.001193`, `procedure_code: 1.004602`, `TTHC 2.002043`).
  const labeledProcRe =
    /(?:^|[^\p{L}\p{N}_*`"'])[*_`"']{0,4}((?:procedure_code|procedure-code|ma_thu_tuc)|(?:mã[^\S\r\n]+(?:số[^\S\r\n]+)?(?:TTHC|thủ[^\S\r\n]+tục(?:[^\S\r\n]+hành[^\S\r\n]+chính)?)|procedure[^\S\r\n]+code)|TTHC)[*_`"']{0,4}([^\S\r\n]*[:=#][*_`"']{0,4}[^\S\r\n]*[*_`"']{0,4}|[^\S\r\n]+[*_`"']{0,4})([0-9][^\s"'`<>()[\]{},;!*|~\\?&“”‘’«»…–—]*)/giu;
  const procContinuationRe =
    /^(?:[*_`"']{0,4}(?:[^\S\r\n]*[,;][^\S\r\n]*|[^\S\r\n]+(?:và|and)[^\S\r\n]+)[*_`"']{0,4})([0-9][^\s"'`<>()[\]{},;!*|~\\?&“”‘’«»…–—]*)/iu;

  while ((match = labeledProcRe.exec(text)) !== null) {
    const labelText = (match[1] ?? "").trim().toLowerCase();
    const isBareTthc = labelText === "tthc";
    const separator = match[2] ?? "";
    const hasExplicitSep = /[:=#]/.test(separator);
    const rawCandidate = stripTrailingPunctuation(match[3]);
    if (!rawCandidate) continue;
    const tokenOffset = match.index + match[0].lastIndexOf(match[3]);
    if (isInsideConsumed(tokenOffset)) continue;

    if (isBareTthc) {
      if (!/^\d+\.\d{3,}/.test(rawCandidate) || /^\d{1,3}(?:\.\d{3})+$/.test(rawCandidate)) {
        continue;
      }
    } else if (!hasExplicitSep && !rawCandidate.includes(".") && !rawCandidate.includes("/")) {
      continue;
    }

    const line = getLineNumber(lineStarts, tokenOffset);
    recordCandidate(rawCandidate, tokenOffset, line);

    let cursor = match.index + match[0].length;
    while (cursor < text.length) {
      const rest = text.slice(cursor);
      const cont = procContinuationRe.exec(rest);
      if (!cont) break;
      const nextRaw = stripTrailingPunctuation(cont[1]);
      if (
        !nextRaw ||
        /^\d{1,3}(?:\.\d{3})+$/.test(nextRaw) ||
        (!isValidTthcProcedureCode(nextRaw) && !/^\d+\.\d{3,}/.test(nextRaw))
      ) {
        break;
      }
      const nextOffset = cursor + cont[0].lastIndexOf(cont[1]);
      if (!isInsideConsumed(nextOffset)) {
        recordCandidate(nextRaw, nextOffset, line);
      }
      cursor += cont[0].length;
    }
  }

  // 3. Standalone valid DVCQG TTHC codes (`[1-9].0xxxxx`, e.g., in Obsidian tables/lists).
  const standaloneProcRe = /[1-9]\.0\d{5}(?:\.[A-Za-z0-9]{1,12}){0,5}/g;
  while ((match = standaloneProcRe.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0];
    const end = start + raw.length;
    if (isInsideConsumed(start)) continue;
    if (isLeadingCodeBoundaryChar(text[start - 1]) || isTrailingCodeBoundaryChar(text, end)) {
      continue;
    }
    if (!isValidTthcProcedureCode(raw)) continue;
    const line = getLineNumber(lineStarts, start);
    const key = `tthc:${raw}`;
    upsertFoundItem(
      found,
      key,
      () => ({
        key,
        kind: "procedure_code",
        matchedText: raw,
        procedureCode: raw,
        lines: [line],
        occurrences: [{ matchedText: raw, line }],
        status: "EXTRACTED",
        invalid: false,
        warnings: [],
      }),
      raw,
      line
    );
  }

  return Array.from(found.values());
}

function isSplitableHsList(parts) {
  return (
    parts.every((p) => CANONICAL_468_HS_RE.test(p)) || parts.every((p) => /^\d{2}$/.test(p))
  );
}

function recordHsCandidate(found, rawCandidate, line) {
  const normalized = normalizeHsCodeInput(rawCandidate);
  if (normalized !== null) {
    const formatted = formatHsCodeDigits(normalized);
    const key = `hs:${normalized}`;
    upsertFoundItem(
      found,
      key,
      () => ({
        key,
        kind: "hs_code",
        matchedText: rawCandidate,
        hsCode: normalized,
        codeFormatted: formatted,
        lines: [line],
        occurrences: [{ matchedText: rawCandidate, line }],
        status: "EXTRACTED",
        invalid: false,
        warnings: [],
      }),
      rawCandidate,
      line
    );
  } else {
    const key = `bad-hs:${rawCandidate}`;
    upsertFoundItem(
      found,
      key,
      () => ({
        key,
        kind: "hs_code",
        matchedText: rawCandidate,
        hsCode: rawCandidate,
        lines: [line],
        occurrences: [{ matchedText: rawCandidate, line }],
        status: "INVALID_HS_CODE",
        invalid: true,
        warnings: [],
        error: `Invalid HS tariff code "${rawCandidate}": expected 2, 4, 6, or 8 ASCII digits (optional '.' or space separators).`,
      }),
      rawCandidate,
      line
    );
  }
}

function recordHsToken(found, rawCandidate, line) {
  if (rawCandidate.endsWith("-")) {
    const withoutTrail = rawCandidate.slice(0, -1);
    if (CANONICAL_468_HS_RE.test(withoutTrail)) {
      recordHsCandidate(found, withoutTrail, line);
      return;
    }
  }
  if (/^[0-9.]+(?:[/-][0-9.]+)+$/.test(rawCandidate)) {
    const parts = rawCandidate.split(/[/-]/);
    if (isSplitableHsList(parts)) {
      for (const part of parts) {
        recordHsCandidate(found, part, line);
      }
      return;
    }
  }
  recordHsCandidate(found, rawCandidate, line);
}

function isProseHsNonCode(rawCandidate, afterText, hasExplicitSep, beforeText = "") {
  if (
    (DIGIT_COUNT_CANDIDATE_RE.test(rawCandidate) && DIGIT_COUNT_SUFFIX_RE.test(afterText)) ||
    DIGIT_COUNT_TOKEN_RE.test(rawCandidate) ||
    (/^[2468]$/.test(rawCandidate) && DIGIT_COUNT_LIST_SUFFIX_RE.test(afterText))
  ) {
    return true;
  }
  if (!hasExplicitSep) {
    if (/^(?:2\/4(?:\/6(?:\/8)?)?|4\/6(?:\/8)?|6\/8)$/.test(rawCandidate)) {
      return true;
    }
    const isEditionYear = (y) =>
      HS_EDITION_YEARS_NON_HEADING.has(y) ||
      /^20[1-9]\d$/.test(y) ||
      (HS_AMBIGUOUS_EDITION_YEARS.has(y) && EDITION_CONTEXT_RE.test(beforeText));
    if (
      isEditionYear(rawCandidate) ||
      (/^\d{4}(?:[/-]\d{4})+$/.test(rawCandidate) &&
        rawCandidate.split(/[/-]/).every((p) => isEditionYear(p)))
    ) {
      return true;
    }
    if (
      LEGAL_DOC_NUMBER_RE.test(rawCandidate) ||
      rawCandidate === "24/7" ||
      /^\d{1,2}\/\d{1,2}\/(?:19|20)\d{2}$/.test(rawCandidate) ||
      /^(?:19|20)\d{2}-\d{2}-\d{2}$/.test(rawCandidate) ||
      /^\d+(?:[.,]\d+)?%$/.test(rawCandidate) ||
      (/^\d{1,3}$/.test(rawCandidate) && QUANTITY_UNIT_SUFFIX_RE.test(afterText))
    ) {
      return true;
    }
  }
  return false;
}

function stripParentheticalsLinear(str) {
  let out = "";
  let depth = 0;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (ch === "(") {
      depth += 1;
      continue;
    }
    if (ch === ")") {
      if (depth > 0) {
        depth -= 1;
        out += " ";
      }
      continue;
    }
    if (depth === 0) out += ch;
  }
  return out;
}

function trimCellDecorationsLinear(str) {
  let start = 0;
  let end = str.length;
  while (start < end && CELL_DECORATION_CHARS.has(str[start])) start += 1;
  while (end > start && CELL_DECORATION_CHARS.has(str[end - 1])) end -= 1;
  return str.slice(start, end);
}

function splitMarkdownTableRow(line) {
  // Strip leading Obsidian callout / blockquote prefixes (`> `) so tables inside callouts are parsed.
  const trimmed = line.replace(/^(?:[ \t]*>[ \t]?)+/, "").trim();
  if (!trimmed || !trimmed.includes("|")) return null;
  const start = trimmed.startsWith("|") ? 1 : 0;
  let end = trimmed.length;
  if (end > start && trimmed[end - 1] === "|" && trimmed[end - 2] !== "\\") {
    end -= 1;
  }
  const cells = [];
  let current = "";
  let sawUnescapedPipe = trimmed.startsWith("|");
  for (let i = start; i < end; i += 1) {
    if (trimmed[i] === "\\" && i + 1 < end && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (trimmed[i] === "|") {
      sawUnescapedPipe = true;
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += trimmed[i];
  }
  if (!sawUnescapedPipe) return null;
  cells.push(current.trim());
  return cells;
}

function splitTableCellSegmentsLinear(cell) {
  const withoutParens = stripParentheticalsLinear(cell).replace(/[ \t]+/g, " ");
  return withoutParens
    .replace(/<br\s*\/?>/gi, "\u0000")
    .replace(/[,;]/g, "\u0000")
    .replace(/ \/ /g, "\u0000")
    .replace(/ (?:và|and) /gi, "\u0000")
    .split("\u0000");
}

function isCanonicalHsContinuation(nextRaw, firstNormalizedLen, nextAfter) {
  if (UNAMBIGUOUS_HS_CODE_RE.test(nextRaw)) return true;
  if (THOUSANDS_GROUPED_RE.test(nextRaw) || QUANTITY_UNIT_SUFFIX_RE.test(nextAfter)) return false;
  if (CANONICAL_HS_CONTINUATION_RE.test(nextRaw)) return true;
  if (
    (firstNormalizedLen === 2 || firstNormalizedLen === 4) &&
    /^(?:\d{2}|\d{4})$/.test(nextRaw) &&
    nextRaw.length === firstNormalizedLen
  ) {
    return true;
  }
  return false;
}

function isCodeShapedHsToken(raw) {
  if (/^[0-9.]+$/.test(raw)) return true;
  if (/^[0-9.]+(?:[/-][0-9.]+)+$/.test(raw)) {
    return isSplitableHsList(raw.split(/[/-]/));
  }
  return false;
}

/**
 * Extracts labeled HS tariff codes and Markdown table columns headed `Mã HS` / `HS Code`,
 * skipping prose false positives (`HS 2022`, `mã HS 8 số`, `10 chiếc`).
 */
export function findHsCodeCitations(text) {
  if (!text) return [];
  const lineStarts = buildLineStarts(text);
  const found = new Map();

  // 1. Same-line labeled HS codes.
  const labeledHsRe =
    /(?:^|[^\p{L}\p{N}_*`"'])[*_`"']{0,4}(?:(?:hs_codes?|hs-codes?)|(?:mã[^\S\r\n]+(?:số[^\S\r\n]+)?HS|HS(?:[^\S\r\n]+codes?)?))[*_`"']{0,4}([^\S\r\n]*[:=#][*_`"']{0,4}[^\S\r\n]*(?:\[[^\S\r\n]*)?[*_`"']{0,4}|[^\S\r\n]+[*_`"']{0,4})(\d{4}(?:[ ]+\d{2}){1,2}(?![0-9A-Za-z/_-]|\.[0-9A-Za-z.])|[0-9][^\s"'`<>()[\]{},;!*|~\\?&“”‘’«»…–—]*)/giu;
  const hsContinuationRe =
    /^(?:[*_`"']{0,4}(?:[^\S\r\n]*[,;][^\S\r\n]*|[^\S\r\n]+\/[^\S\r\n]+|[^\S\r\n]+(?:và|hoặc|and|or)[^\S\r\n]+)[*_`"']{0,4})(\d{4}(?:[ ]+\d{2}){1,2}(?![0-9A-Za-z/_-]|\.[0-9A-Za-z.])|[0-9][^\s"'`<>()[\]{},;!*|~\\?&“”‘’«»…–—]*)/iu;

  let match;
  while ((match = labeledHsRe.exec(text)) !== null) {
    const separator = match[1] ?? "";
    const hasExplicitSep = /[:=#]/.test(separator);
    let rawCandidate = stripTrailingPunctuation(match[2]);
    if (!rawCandidate) continue;
    const tokenOffset = match.index + match[0].lastIndexOf(match[2]);
    let tokenEnd = tokenOffset + rawCandidate.length;
    let afterText = text.slice(tokenEnd, tokenEnd + 32);
    const beforeText = text.slice(Math.max(0, match.index - 40), match.index);

    if (/^\d{4}[ ]+\d{2}$/.test(rawCandidate) && QUANTITY_UNIT_SUFFIX_RE.test(afterText)) {
      rawCandidate = rawCandidate.slice(0, 4);
      tokenEnd = tokenOffset + 4;
      afterText = text.slice(tokenEnd, tokenEnd + 32);
    }

    if (isProseHsNonCode(rawCandidate, afterText, hasExplicitSep, beforeText)) {
      continue;
    }

    const line = getLineNumber(lineStarts, tokenOffset);
    recordHsToken(found, rawCandidate, line);
    const firstNormalized = normalizeHsCodeInput(rawCandidate);
    const firstNormalizedLen = firstNormalized ? firstNormalized.length : 0;

    let cursor = tokenEnd;
    while (cursor < text.length) {
      const rest = text.slice(cursor);
      const cont = hsContinuationRe.exec(rest);
      if (!cont) break;
      const nextRaw = stripTrailingPunctuation(cont[1]);
      if (!nextRaw) break;
      const nextEnd = cursor + cont[0].lastIndexOf(cont[1]) + nextRaw.length;
      const nextAfter = text.slice(nextEnd, nextEnd + 32);
      if (isProseHsNonCode(nextRaw, nextAfter, hasExplicitSep, beforeText)) {
        cursor += cont[0].length;
        continue;
      }
      const unambiguous = UNAMBIGUOUS_HS_CODE_RE.test(nextRaw);
      const isBare1or2Digit = /^\d{1,2}$/.test(nextRaw);
      const allowedBareChapter = firstNormalizedLen === 2 && /^\d{2}$/.test(nextRaw);
      if (
        !unambiguous &&
        (THOUSANDS_GROUPED_RE.test(nextRaw) ||
          QUANTITY_UNIT_SUFFIX_RE.test(nextAfter) ||
          (isBare1or2Digit && !allowedBareChapter))
      ) {
        cursor += cont[0].length;
        continue;
      }
      if (unambiguous || isCanonicalHsContinuation(nextRaw, firstNormalizedLen, nextAfter)) {
        recordHsToken(found, nextRaw, line);
      } else if (hasExplicitSep && isCodeShapedHsToken(nextRaw)) {
        recordHsToken(found, nextRaw, line);
      } else {
        break;
      }
      cursor += cont[0].length;
    }
  }

  // 2. Markdown table columns headed by `Mã HS` / `HS Code`.
  const lines = text.split(/\r?\n/);
  const hsHeaderPartRe =
    /^[*_`"']{0,4}(?:mã\s+(?:số\s+)?hs|hs(?:\s+codes?|\s*-\s*codes?)?|hs_codes?)[*_`"']{0,4}$/i;
  const isHsTableHeader = (cell) =>
    stripParentheticalsLinear(cell)
      .split("/")
      .some((part) => hsHeaderPartRe.test(trimCellDecorationsLinear(part)));
  const separatorCellRe = /^:?-+:?$/;
  const cellLeadingCodeRe =
    /^(\d{4}(?:[ ]+\d{2}){1,2}(?![0-9A-Za-z/_-]|\.[0-9A-Za-z.])|[0-9][^\s"'`<>()[\]{},;!*|~\\?&“”‘’«»…–—]*)/;

  for (let i = 0; i < lines.length - 1; i += 1) {
    const headerCells = splitMarkdownTableRow(lines[i]);
    const sepCells = splitMarkdownTableRow(lines[i + 1]);
    if (
      !headerCells ||
      !sepCells ||
      headerCells.length === 0 ||
      sepCells.length !== headerCells.length ||
      !sepCells.every((c) => separatorCellRe.test(c))
    ) {
      continue;
    }
    const hsColIndices = [];
    for (let col = 0; col < headerCells.length; col += 1) {
      if (isHsTableHeader(headerCells[col])) hsColIndices.push(col);
    }
    if (hsColIndices.length === 0) continue;

    let rowIdx = i + 2;
    while (rowIdx < lines.length) {
      const rowCells = splitMarkdownTableRow(lines[rowIdx]);
      if (!rowCells) break;
      for (const col of hsColIndices) {
        const segments = splitTableCellSegmentsLinear(rowCells[col] ?? "");
        let cellCodeCount = 0;
        let cellFirstLen = 0;
        for (const seg of segments) {
          const trimmedSeg = trimCellDecorationsLinear(seg);
          if (!trimmedSeg || !/^[0-9]/.test(trimmedSeg)) continue;
          const leading = cellLeadingCodeRe.exec(trimmedSeg);
          if (!leading) continue;
          const cleaned = stripTrailingPunctuation(leading[1]);
          if (!cleaned) continue;
          const afterToken = trimmedSeg.slice(leading[1].length);
          if (isProseHsNonCode(cleaned, afterToken, true)) continue;
          const isBare1or2 = /^\d{1,2}$/.test(cleaned);
          const allowedBareChap = cellFirstLen === 2 && /^\d{2}$/.test(cleaned);
          if (
            cellCodeCount > 0 &&
            !UNAMBIGUOUS_HS_CODE_RE.test(cleaned) &&
            (THOUSANDS_GROUPED_RE.test(cleaned) ||
              QUANTITY_UNIT_SUFFIX_RE.test(afterToken) ||
              (isBare1or2 && !allowedBareChap) ||
              !isCodeShapedHsToken(cleaned))
          ) {
            continue;
          }
          recordHsToken(found, cleaned, rowIdx + 1);
          if (cellCodeCount === 0) {
            const firstNorm = normalizeHsCodeInput(cleaned);
            cellFirstLen = firstNorm ? firstNorm.length : 0;
          }
          cellCodeCount += 1;
        }
      }
      rowIdx += 1;
    }
    i = rowIdx - 1;
  }

  return Array.from(found.values());
}

/**
 * Extracts all legal citations (`vn/...`, superseded decrees, TTHC codes, HS codes,
 * and `luat.app` / `dichvucong.gov.vn` link checks) from an Obsidian Markdown note.
 */
export function parseNoteCitations(markdown) {
  const frontmatter = extractFrontmatter(markdown);
  const masked = maskGeneratedAuditRegions(markdown);
  const legal = findLegalCitations(masked);
  const procedures = findProcedureCitations(masked);
  const hsCodes = findHsCodeCitations(masked);

  return {
    frontmatter,
    citations: [...legal, ...procedures, ...hsCodes],
    counts: {
      legal: legal.length,
      procedures: procedures.length,
      hsCodes: hsCodes.length,
      total: legal.length + procedures.length + hsCodes.length,
    },
  };
}
