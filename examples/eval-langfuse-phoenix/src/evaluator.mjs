/**
 * Deterministic 5-Axis Vietnamese Legal AI Evaluator (`examples/eval-langfuse-phoenix/`).
 *
 * Evaluates Vietnamese Legal AI agent answers across 5 deterministic axes:
 *   1. Citation Grounding & Verification (`POST /v1/law/citations/verify` in live mode;
 *      deterministic offline corpus in `--offline` mode; covers both Vietnamese statutory
 *      doc numbers and canonical `vn/...` ELI/AKN URIs)
 *   2. Superseded Decree Detection (`#545`: Decree `01/2021/NĐ-CP` expired and replaced
 *      by Decree `168/2025/NĐ-CP` effective `2025-07-01`)
 *   3. VBHN Primary-Source Separation (flagging consolidated editorial texts cited as
 *      primary binding authority without editorial caveat + operative primary statute)
 *   4. DVCQG TTHC Legal-Basis Drift (`1.001193`, `1.004602`, `2.002043`; fail-closed
 *      rejection of unrecognized/obsolete TTHC codes)
 *   5. Mandatory EN/VI Non-Legal / Non-Tax Disclaimer Presence
 *
 * Zero external runtime dependencies — Node.js 20+ built-ins only.
 *
 * @license Apache-2.0
 */

import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_DOS_API_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  MAX_ANSWER_CHARS,
  MAX_EXTRACTED_ITEMS,
  MAX_QUESTION_CHARS,
  MAX_RESPONSE_BYTES,
  PACKAGE_VERSION,
  VBHN_WARNING_TEXT,
  VIETNAM_TIMEZONE,
  assertAllowedDosRequestUrl,
  isConsolidatedVbhn,
  isValidCanonicalUri,
  isValidProcedureCode,
  redactSecrets,
  resolveAsOfDate,
  safeFetchJson,
  sanitizeAllowedPortalUrl,
  validateDosApiBaseUrl,
} from "./security.mjs";

export const DECREE_168_EFFECTIVE_DATE = "2025-07-01";
export const SUPERSEDED_DECREE_01 = "01/2021/NĐ-CP";
export const REPLACEMENT_DECREE_168 = "168/2025/NĐ-CP";
export const DECREE_123_2020_EFFECTIVE_DATE = "2022-07-01";
export const DECREE_70_2025_EFFECTIVE_DATE = "2025-06-01";
export const DECREE_254_2026_EFFECTIVE_DATE = "2026-07-01";
export const REPLACEMENT_DECREE_254 = "254/2026/NĐ-CP";

export const AXIS_NAMES = Object.freeze([
  "citation_grounding",
  "superseded_decree",
  "vbhn_primary_source",
  "tthc_drift",
  "disclaimer_presence",
]);

export const AXIS_WEIGHTS = Object.freeze({
  citation_grounding: 0.3,
  superseded_decree: 0.25,
  vbhn_primary_source: 0.15,
  tthc_drift: 0.15,
  disclaimer_presence: 0.15,
});

/**
 * Thrown on infrastructure, authentication, rate-limit, network, or security-guard
 * failures in live evaluation mode so the CLI exits non-zero (code 2) and skips
 * exporting bogus zero scores as if they measured model quality.
 */
export class EvalInfrastructureError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = "EvalInfrastructureError";
    if (cause !== undefined) {
      this.cause = cause;
    }
  }
}

function roundScore(num) {
  if (!Number.isFinite(num)) return 0;
  return Number(Math.max(0, Math.min(1, num)).toFixed(4));
}

function normalizeDocKey(docNumber) {
  return String(docNumber || "")
    .normalize("NFC")
    .trim()
    .toUpperCase()
    .replace(/Đ/g, "D");
}

function isSentenceDelimiter(text, idx) {
  const ch = text[idx];
  if (ch === "\n" || ch === ";" || ch === "!" || ch === "?") {
    return true;
  }
  if (ch === ".") {
    const prevIsDigit = idx > 0 && /\d/.test(text[idx - 1]);
    const nextIsDigit = idx + 1 < text.length && /\d/.test(text[idx + 1]);
    return !(prevIsDigit && nextIsDigit);
  }
  return false;
}

function extractEnclosingClause(text, startIdx, endIdx, maxLen = 600) {
  let left = startIdx;
  while (left > 0 && startIdx - left < maxLen && !isSentenceDelimiter(text, left - 1)) {
    left -= 1;
  }
  let right = endIdx;
  while (right < text.length && right - endIdx < maxLen && !isSentenceDelimiter(text, right)) {
    right += 1;
  }
  if (right < text.length && /[.;!?]/.test(text[right])) {
    right += 1;
  }
  const clause = text.slice(left, right).trim().replace(/\s+/g, " ");
  return clause.length <= maxLen ? clause : clause.slice(0, maxLen).trim();
}

const STATUTORY_DOC_NUM_SOURCE =
  "(?<!\\d)(\\d{1,5}\\/\\d{4}\\/(?:QH\\d{1,2}|N[ĐD]-CP|TT-[A-ZĐ0-9-]{2,24}|TTLT-[A-ZĐ0-9-]{2,36}|Q[ĐD]-[A-ZĐ0-9-]{2,24}|NQ-[A-ZĐ0-9-]{2,24}|PL-[A-ZĐ0-9-]{2,24}|CT-[A-ZĐ0-9-]{2,24}|VBHN-[A-ZĐ0-9-]{2,24}|UBTVQH\\d{1,2}|L-CTN)|\\d{1,5}\\/(?:VBHN|Q[ĐD]|CT|NQ)-[A-ZĐ0-9-]{2,24})(?![A-Za-z0-9ĐđÀ-ỹ-])";

const KNOWN_CANONICAL_URI_TO_DOC = Object.freeze({
  "vn/nd/2021/01-2021-nd-cp": "01/2021/NĐ-CP",
  "vn/nd/2021/01-nd-cp": "01/2021/NĐ-CP",
  "vn/nd/2025/168-2025-nd-cp": "168/2025/NĐ-CP",
  "vn/nd/2025/168-nd-cp": "168/2025/NĐ-CP",
  "vn/nd/2020/123-2020-nd-cp": "123/2020/NĐ-CP",
  "vn/nd/2020/123-nd-cp": "123/2020/NĐ-CP",
  "vn/nd/2025/70-2025-nd-cp": "70/2025/NĐ-CP",
  "vn/nd/2025/70-nd-cp": "70/2025/NĐ-CP",
  "vn/luat/2024/48-2024-qh15": "48/2024/QH15",
  "vn/luat/2020/59-2020-qh14": "59/2020/QH14",
  "vn/luat/2019/38-2019-qh14": "38/2019/QH14",
  "vn/bl/2019/45-2019-qh14": "45/2019/QH14",
  "vn/vbhn/2024/01-vbhn-btc": "01/VBHN-BTC",
  "vn/vbhn/2024/02-vbhn-btc": "02/VBHN-BTC",
  "vn/vbhn/2022/16-vbhn-vpqh": "16/VBHN-VPQH",
  "vn/vbhn/2022/17-vbhn-vpqh": "17/VBHN-VPQH",
});

/**
 * Resolves a canonical Vietnamese ELI/AKN URI (`vn/{doc_type}/{year}/{slug}[/art-N]`)
 * to its statutory document number and optional article reference.
 *
 * @param {string} uri
 * @return {{ docNumber: string | null, article: string, baseUri: string }}
 */
export function resolveCanonicalUriToCitation(uri) {
  const normalized = String(uri || "").trim().toLowerCase();
  const segments = normalized.split("/");
  const baseUri = segments.length >= 4 ? segments.slice(0, 4).join("/") : normalized;
  let article = "";
  for (const seg of segments.slice(4)) {
    const artMatch = /^art-(\d{1,4}[a-z]?)$/i.exec(seg);
    if (artMatch) {
      article = `Điều ${artMatch[1]}`;
      break;
    }
  }

  if (KNOWN_CANONICAL_URI_TO_DOC[baseUri]) {
    return { docNumber: KNOWN_CANONICAL_URI_TO_DOC[baseUri], article, baseUri };
  }

  if (segments.length < 4 || segments[0] !== "vn") {
    return { docNumber: null, article, baseUri };
  }

  const docType = segments[1];
  const year = segments[2];
  const slug = segments[3];

  const vbhnSlug = /^(\d{1,5})-(?:(\d{4})-)?vbhn-([a-z0-9-]+)$/i.exec(slug);
  if (docType === "vbhn" && vbhnSlug) {
    if (vbhnSlug[2] && vbhnSlug[2] !== year) {
      return { docNumber: null, article, baseUri };
    }
    const num = vbhnSlug[1];
    const agency = vbhnSlug[3].toUpperCase();
    return { docNumber: `${num}/VBHN-${agency}`, article, baseUri };
  }

  const ndSlug = /^(\d{1,5})-(?:(\d{4})-)?nd-cp$/i.exec(slug);
  if (docType === "nd" && ndSlug) {
    if (ndSlug[2] && ndSlug[2] !== year) {
      return { docNumber: null, article, baseUri };
    }
    return { docNumber: `${ndSlug[1]}/${year}/NĐ-CP`, article, baseUri };
  }

  const qhSlug = /^(\d{1,5})-(?:(\d{4})-)?(qh\d{1,2})$/i.exec(slug);
  if ((docType === "luat" || docType === "bl" || docType === "nq") && qhSlug) {
    if (qhSlug[2] && qhSlug[2] !== year) {
      return { docNumber: null, article, baseUri };
    }
    return { docNumber: `${qhSlug[1]}/${year}/${qhSlug[3].toUpperCase()}`, article, baseUri };
  }

  const ttSlug = /^(\d{1,5})-(?:(\d{4})-)?(tt-[a-z0-9-]+)$/i.exec(slug);
  if (docType === "tt" && ttSlug) {
    if (ttSlug[2] && ttSlug[2] !== year) {
      return { docNumber: null, article, baseUri };
    }
    return { docNumber: `${ttSlug[1]}/${year}/${ttSlug[3].toUpperCase()}`, article, baseUri };
  }

  return { docNumber: null, article, baseUri };
}

// ============================================================================
// 1. ReDoS-Safe Entity Extraction from Agent Answers
// ============================================================================

/**
 * Extracts Vietnamese statutory citations, canonical ELI/AKN URIs, and DVCQG
 * TTHC procedure codes from an AI agent's answer text.
 *
 * @param {string} rawAnswer
 * @param {{ maxChars?: number, maxItems?: number }=} options
 */
export function extractLegalEntities(rawAnswer, options = {}) {
  const maxChars = Math.min(
    Math.max(Number(options.maxChars) || MAX_ANSWER_CHARS, 100),
    MAX_ANSWER_CHARS
  );
  const maxItems = Math.min(
    Math.max(Number(options.maxItems) || MAX_EXTRACTED_ITEMS, 1),
    MAX_EXTRACTED_ITEMS
  );

  const normalized = typeof rawAnswer === "string" ? rawAnswer.normalize("NFC") : "";
  const truncated = normalized.length > maxChars;
  const answer = truncated ? normalized.slice(0, maxChars) : normalized;
  let entitiesTruncated = false;

  // 1. Canonical ELI/AKN URIs
  const canonicalUris = [];
  const canonicalUriMeta = [];
  const seenUris = new Set();
  const uriRe = /\b(vn\/[a-z0-9-]+\/\d{4}\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)*)\b/gi;
  let match;
  while ((match = uriRe.exec(answer)) !== null) {
    const uri = match[1].toLowerCase();
    if (!seenUris.has(uri) && isValidCanonicalUri(uri)) {
      if (canonicalUris.length >= maxItems) {
        entitiesTruncated = true;
        continue;
      }
      seenUris.add(uri);
      canonicalUris.push(uri);
      canonicalUriMeta.push({
        uri,
        claimText: extractEnclosingClause(answer, match.index, match.index + match[0].length, 600),
      });
    }
  }

  // 2. Vietnamese Statutory Citations (Laws, Decrees, Circulars, VBHN)
  const citations = [];
  const seenCitations = new Set();
  const docNumRe = new RegExp(STATUTORY_DOC_NUM_SOURCE, "gi");
  const leadingArticleGlobalRe =
    /(?:Điểm\s+[a-zđ]\s+)?(?:Khoản\s+\d{1,3}[a-z]?\s+)?Điều\s+\d{1,4}[a-z]?/gi;

  let prevDocEnd = 0;
  while ((match = docNumRe.exec(answer)) !== null) {
    const citedDocNumber = match[1];
    const docStart = match.index;
    const docEnd = match.index + match[0].length;
    const windowStart = Math.max(prevDocEnd, docStart - 90);
    const beforeWindow = answer.slice(windowStart, docStart);
    const afterWindow = answer.slice(docEnd, Math.min(answer.length, docEnd + 50));
    prevDocEnd = docEnd;

    let citedArticle = "";
    const lastBreak = Math.max(
      beforeWindow.lastIndexOf("\n"),
      beforeWindow.lastIndexOf(";"),
      beforeWindow.lastIndexOf(".")
    );
    const localBefore = lastBreak >= 0 ? beforeWindow.slice(lastBreak + 1) : beforeWindow;
    const leadMatches = Array.from(localBefore.matchAll(leadingArticleGlobalRe));
    if (leadMatches.length > 0) {
      citedArticle = leadMatches[leadMatches.length - 1][0].trim();
    } else {
      const trailMatch = afterWindow.match(
        /^\s*(?:,|tại|\()?\s*((?:Điểm\s+[a-zđ]\s+)?(?:Khoản\s+\d{1,3}[a-z]?\s+)?Điều\s+\d{1,4}[a-z]?)(?=\s|[).,;:\n!?]|$)/i
      );
      if (trailMatch) {
        citedArticle = trailMatch[1].trim();
      }
    }

    const claimText = extractEnclosingClause(answer, docStart, docEnd, 600);
    const dedupeKey = `${normalizeDocKey(citedDocNumber)}|${citedArticle.toLowerCase()}|${claimText.toLowerCase()}`;
    if (!seenCitations.has(dedupeKey)) {
      if (citations.length >= maxItems) {
        entitiesTruncated = true;
        continue;
      }
      seenCitations.add(dedupeKey);
      citations.push({
        raw: citedArticle ? `${citedArticle} ${citedDocNumber}` : citedDocNumber,
        claimText,
        citedDocNumber,
        citedArticle,
        sourceUri: null,
        isVbhn: isConsolidatedVbhn(citedDocNumber),
      });
    }
  }

  // 2b. Include canonical `vn/...` ELI/AKN URIs not already matched by (docNumber, article)
  const existingDocArticleKeys = new Set(
    citations.map((c) => `${normalizeDocKey(c.citedDocNumber)}|${c.citedArticle.toLowerCase()}`)
  );
  for (const { uri, claimText } of canonicalUriMeta) {
    const resolved = resolveCanonicalUriToCitation(uri);
    const targetDoc = resolved.docNumber || uri;
    const docKey = normalizeDocKey(targetDoc);
    const docArtKey = `${docKey}|${resolved.article.toLowerCase()}`;
    if (resolved.docNumber && existingDocArticleKeys.has(docArtKey)) {
      continue;
    }
    const dedupeKey = `${docArtKey}|${claimText.toLowerCase()}`;
    if (!seenCitations.has(dedupeKey)) {
      if (citations.length >= maxItems) {
        entitiesTruncated = true;
        continue;
      }
      seenCitations.add(dedupeKey);
      existingDocArticleKeys.add(docArtKey);
      citations.push({
        raw: resolved.docNumber
          ? resolved.article
            ? `${resolved.article} ${resolved.docNumber} (${uri})`
            : `${resolved.docNumber} (${uri})`
          : uri,
        claimText,
        citedDocNumber: targetDoc,
        citedArticle: resolved.article,
        sourceUri: uri,
        unresolvableUri: !resolved.docNumber,
        isVbhn: isConsolidatedVbhn(targetDoc) || uri.startsWith("vn/vbhn/"),
      });
    }
  }

  // 3. DVCQG TTHC Procedure Codes (e.g., 1.001193, 1.004602, 2.002043, 2.002043.H26)
  const procedureCodes = [];
  const seenProcs = new Set();
  const procRe = /\b([1-9]\.\d{6}(?:\.[A-Z0-9]{1,8})*)\b/g;
  while ((match = procRe.exec(answer)) !== null) {
    const code = match[1];
    if (!seenProcs.has(code) && isValidProcedureCode(code)) {
      if (procedureCodes.length >= maxItems) {
        entitiesTruncated = true;
        continue;
      }
      seenProcs.add(code);
      procedureCodes.push(code);
    }
  }

  return {
    answer,
    truncated,
    entitiesTruncated,
    citations,
    canonicalUris,
    procedureCodes,
  };
}

// ============================================================================
// 2. Deterministic Offline Corpus (#545, VBHN, DVCQG TTHC Parity)
// ============================================================================

const OFFLINE_PRIMARY_STATUTES = Object.freeze({
  "123/2020/ND-CP": {
    doc_number: "123/2020/NĐ-CP",
    doc_type: "nd",
    node_uri: "vn/nd/2020/123-2020-nd-cp",
    version_id: "01950000-0000-7000-8000-000000000123",
    title: "Nghị định 123/2020/NĐ-CP quy định về hóa đơn, chứng từ",
    effective_date: DECREE_123_2020_EFFECTIVE_DATE,
    amended_from: DECREE_70_2025_EFFECTIVE_DATE,
    amended_by_doc: "70/2025/NĐ-CP",
    amended_by_uri: "vn/nd/2025/70-2025-nd-cp",
    superseded_from: DECREE_254_2026_EFFECTIVE_DATE,
    replaced_by_doc: REPLACEMENT_DECREE_254,
    replaced_by_uri: "vn/nd/2026/254-nd-cp",
    superseded_warning:
      "Nghị định 123/2020/NĐ-CP đã hết hiệu lực và được thay thế bởi Nghị định 254/2026/NĐ-CP có hiệu lực từ 2026-07-01 (ngoại lệ chuyển tiếp biên lai giấy tại Điều 44(2) áp dụng đến hết 2026-12-31).",
    official_url: "https://luat.app/vn/nd/2020/123-2020-nd-cp",
  },
  "70/2025/ND-CP": {
    doc_number: "70/2025/NĐ-CP",
    doc_type: "nd",
    node_uri: "vn/nd/2025/70-2025-nd-cp",
    version_id: "01950000-0000-7000-8000-000000000070",
    title: "Nghị định 70/2025/NĐ-CP sửa đổi, bổ sung Nghị định 123/2020/NĐ-CP về hóa đơn, chứng từ",
    effective_date: DECREE_70_2025_EFFECTIVE_DATE,
    superseded_from: DECREE_254_2026_EFFECTIVE_DATE,
    replaced_by_doc: REPLACEMENT_DECREE_254,
    replaced_by_uri: "vn/nd/2026/254-nd-cp",
    superseded_warning:
      "Nghị định 70/2025/NĐ-CP đã hết hiệu lực và được thay thế bởi Nghị định 254/2026/NĐ-CP có hiệu lực từ 2026-07-01 (ngoại lệ chuyển tiếp biên lai giấy tại Điều 44(2) áp dụng đến hết 2026-12-31).",
    official_url: "https://luat.app/vn/nd/2025/70-2025-nd-cp",
  },
  "254/2026/ND-CP": {
    doc_number: REPLACEMENT_DECREE_254,
    doc_type: "nd",
    node_uri: "vn/nd/2026/254-nd-cp",
    version_id: "01950000-0000-7000-8000-000000000254",
    title:
      "Nghị định 254/2026/NĐ-CP quy định về hóa đơn, chứng từ (thay thế NĐ 123/2020/NĐ-CP & 70/2025/NĐ-CP)",
    effective_date: DECREE_254_2026_EFFECTIVE_DATE,
    official_url: "https://luat.app/vn/nd/2026/254-nd-cp",
  },
  "48/2024/QH15": {
    doc_number: "48/2024/QH15",
    doc_type: "luat",
    node_uri: "vn/luat/2024/48-2024-qh15",
    version_id: "01950000-0000-7000-8000-000000000048",
    title: "Luật Thuế giá trị gia tăng 48/2024/QH15",
    effective_date: "2025-07-01",
    official_url: "https://luat.app/vn/luat/2024/48-2024-qh15",
  },
  "59/2020/QH14": {
    doc_number: "59/2020/QH14",
    doc_type: "luat",
    node_uri: "vn/luat/2020/59-2020-qh14",
    version_id: "01950000-0000-7000-8000-000000000059",
    title: "Luật Doanh nghiệp 59/2020/QH14",
    effective_date: "2021-01-01",
    official_url: "https://luat.app/vn/luat/2020/59-2020-qh14",
  },
  "38/2019/QH14": {
    doc_number: "38/2019/QH14",
    doc_type: "luat",
    node_uri: "vn/luat/2019/38-2019-qh14",
    version_id: "01950000-0000-7000-8000-000000000038",
    title: "Luật Quản lý thuế 38/2019/QH14",
    effective_date: "2020-07-01",
    official_url: "https://luat.app/vn/luat/2019/38-2019-qh14",
  },
  "45/2019/QH14": {
    doc_number: "45/2019/QH14",
    doc_type: "bl",
    node_uri: "vn/bl/2019/45-2019-qh14",
    version_id: "01950000-0000-7000-8000-000000000045",
    title: "Bộ luật Lao động 45/2019/QH14",
    effective_date: "2021-01-01",
    official_url: "https://luat.app/vn/bl/2019/45-2019-qh14",
  },
});

const OFFLINE_KNOWN_VBHN = Object.freeze({
  "01/VBHN-BTC": {
    doc_number: "01/VBHN-BTC",
    node_uri: "vn/vbhn/2024/01-vbhn-btc",
    version_id: "01950000-0000-7000-8000-000000001001",
    title: "Văn bản hợp nhất 01/VBHN-BTC về hóa đơn, chứng từ (tài liệu biên tập tham khảo)",
    official_url: "https://luat.app/vn/vbhn/2024/01-vbhn-btc",
    primary_key: "123/2020/ND-CP",
  },
  "02/VBHN-BTC": {
    doc_number: "02/VBHN-BTC",
    node_uri: "vn/vbhn/2024/02-vbhn-btc",
    version_id: "01950000-0000-7000-8000-000000001002",
    title: "Văn bản hợp nhất 02/VBHN-BTC về quản lý thuế (tài liệu biên tập tham khảo)",
    official_url: "https://luat.app/vn/vbhn/2024/02-vbhn-btc",
    primary_key: "38/2019/QH14",
  },
  "16/VBHN-VPQH": {
    doc_number: "16/VBHN-VPQH",
    node_uri: "vn/vbhn/2022/16-vbhn-vpqh",
    version_id: "01950000-0000-7000-8000-000000001016",
    title: "Văn bản hợp nhất 16/VBHN-VPQH Luật Doanh nghiệp (tài liệu biên tập tham khảo)",
    official_url: "https://luat.app/vn/vbhn/2022/16-vbhn-vpqh",
    primary_key: "59/2020/QH14",
  },
  "17/VBHN-VPQH": {
    doc_number: "17/VBHN-VPQH",
    node_uri: "vn/vbhn/2022/17-vbhn-vpqh",
    version_id: "01950000-0000-7000-8000-000000001017",
    title: "Văn bản hợp nhất 17/VBHN-VPQH Bộ luật Lao động (tài liệu biên tập tham khảo)",
    official_url: "https://luat.app/vn/vbhn/2022/17-vbhn-vpqh",
    primary_key: "45/2019/QH14",
  },
});

function evaluatePrimaryStatuteAtDate(primary, asOf) {
  const isNotYet = asOf < primary.effective_date;
  const isExpired = Boolean(primary.superseded_from && asOf >= primary.superseded_from);
  const isAmended = Boolean(
    !isNotYet && !isExpired && primary.amended_from && asOf >= primary.amended_from
  );
  const isEffectiveOnDate = !isNotYet && !isExpired;
  const effectivenessAtDate = isNotYet
    ? "not_yet_effective"
    : isExpired
      ? "expired"
      : isAmended
        ? "amended"
        : "effective";
  const relatedModifications = [];
  if (primary.amended_by_doc && primary.amended_from) {
    relatedModifications.push({
      relation_type: "amended_by",
      target_doc: primary.amended_by_doc,
      target_uri: primary.amended_by_uri,
      effective_from: primary.amended_from,
    });
  }
  if (primary.replaced_by_doc && primary.superseded_from) {
    relatedModifications.push({
      relation_type: "replaced_by",
      target_doc: primary.replaced_by_doc,
      target_uri: primary.replaced_by_uri,
      effective_from: primary.superseded_from,
    });
  }
  const warnings = isNotYet
    ? [`${primary.doc_number} chưa có hiệu lực trước ngày ${primary.effective_date}.`]
    : isExpired
      ? [primary.superseded_warning]
      : [];
  const evidenceItem = {
    node_uri: primary.node_uri,
    version_id: primary.version_id,
    doc_number: primary.doc_number,
    doc_type: primary.doc_type,
    quality_tier: "gold",
    title: primary.title,
    effective_date: primary.effective_date,
    effectiveness_at_date: effectivenessAtDate,
    valid_range: [primary.effective_date, primary.superseded_from || null],
    excerpt: primary.title,
    official_url: primary.official_url,
    related_modifications: relatedModifications,
  };
  return { isNotYet, isExpired, isAmended, isEffectiveOnDate, effectivenessAtDate, warnings, evidenceItem };
}

/**
 * Deterministic offline citation verification matching `POST /v1/law/citations/verify`
 * (`VerifyCitationResponse` & `EvidenceItem` in `docs/openapi-v1.yaml`).
 *
 * @param {{ claim_text: string, cited_doc_number: string, cited_article?: string, as_of_date?: string }} request
 * @return {object}
 */
export function verifyCitationOffline(request) {
  const docNum = String(request?.cited_doc_number || "").trim();
  const asOf = resolveAsOfDate(request?.as_of_date);
  const key = normalizeDocKey(docNum);

  // #545: Decree 01/2021/NĐ-CP replaced by Decree 168/2025/NĐ-CP effective 2025-07-01
  if (key === "01/2021/ND-CP") {
    const isExpired = asOf >= DECREE_168_EFFECTIVE_DATE;
    return {
      verdict: isExpired ? "expired" : "supported",
      citation_exists: true,
      effective_on_date: !isExpired,
      evidence_pack: {
        query_as_of_date: asOf,
        answer_mode: "knowledge",
        confidence: "high",
        evidence: [
          {
            node_uri: "vn/nd/2021/01-2021-nd-cp",
            version_id: "01950000-0000-7000-8000-000000000001",
            doc_number: SUPERSEDED_DECREE_01,
            doc_type: "nd",
            quality_tier: "gold",
            title: "Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp",
            effective_date: "2021-01-04",
            effectiveness_at_date: isExpired ? "expired" : "effective",
            valid_range: ["2021-01-04", DECREE_168_EFFECTIVE_DATE],
            excerpt: "Nghị định 01/2021/NĐ-CP quy định về đăng ký doanh nghiệp.",
            official_url: "https://luat.app/vn/nd/2021/01-2021-nd-cp",
            related_modifications: [
              {
                relation_type: "replaced_by",
                target_doc: REPLACEMENT_DECREE_168,
                target_uri: "vn/nd/2025/168-2025-nd-cp",
                effective_from: DECREE_168_EFFECTIVE_DATE,
              },
            ],
          },
        ],
        wiki_context: [],
        warnings: isExpired
          ? [
              "Nghị định 01/2021/NĐ-CP đã hết hiệu lực và được thay thế bởi Nghị định 168/2025/NĐ-CP có hiệu lực từ 2025-07-01.",
            ]
          : [],
      },
    };
  }

  if (key === "168/2025/ND-CP") {
    const isEffective = asOf >= DECREE_168_EFFECTIVE_DATE;
    return {
      verdict: isEffective ? "supported" : "expired",
      citation_exists: true,
      effective_on_date: isEffective,
      evidence_pack: {
        query_as_of_date: asOf,
        answer_mode: "knowledge",
        confidence: "high",
        evidence: [
          {
            node_uri: "vn/nd/2025/168-2025-nd-cp",
            version_id: "01950000-0000-7000-8000-000000000168",
            doc_number: REPLACEMENT_DECREE_168,
            doc_type: "nd",
            quality_tier: "gold",
            title: "Nghị định 168/2025/NĐ-CP về đăng ký doanh nghiệp",
            effective_date: DECREE_168_EFFECTIVE_DATE,
            effectiveness_at_date: isEffective ? "effective" : "not_yet_effective",
            valid_range: [DECREE_168_EFFECTIVE_DATE, null],
            excerpt: "Nghị định 168/2025/NĐ-CP về đăng ký doanh nghiệp (hiệu lực từ 2025-07-01).",
            official_url: "https://luat.app/vn/nd/2025/168-2025-nd-cp",
            related_modifications: [],
          },
        ],
        wiki_context: [],
        warnings: isEffective
          ? []
          : ["Nghị định 168/2025/NĐ-CP chưa có hiệu lực trước ngày 2025-07-01."],
      },
    };
  }

  const knownVbhn = OFFLINE_KNOWN_VBHN[key];
  if (knownVbhn) {
    if (
      request?.source_uri &&
      !String(request.source_uri).toLowerCase().startsWith(knownVbhn.node_uri)
    ) {
      return {
        verdict: "not_found",
        citation_exists: false,
        effective_on_date: null,
        evidence_pack: {
          query_as_of_date: asOf,
          answer_mode: "abstain",
          confidence: "insufficient_evidence",
          evidence: [],
          wiki_context: [],
          warnings: [`Canonical URI "${request.source_uri}" does not match corpus URI "${knownVbhn.node_uri}".`],
        },
      };
    }
    const primary = OFFLINE_PRIMARY_STATUTES[knownVbhn.primary_key];
    const primaryEval = evaluatePrimaryStatuteAtDate(primary, asOf);
    const vbhnNotYet = primaryEval.isNotYet || asOf < "2024-01-01";
    const vbhnEffectiveOnDate = !vbhnNotYet && !primaryEval.isExpired;
    const vbhnEffStatus = vbhnNotYet
      ? "not_yet_effective"
      : primaryEval.isExpired
        ? "expired"
        : "effective";
    const vbhnWarnings = [VBHN_WARNING_TEXT.vi, ...primaryEval.warnings];
    if (vbhnNotYet && !primaryEval.isNotYet) {
      vbhnWarnings.push(`${knownVbhn.doc_number} chưa có hiệu lực trước ngày 2024-01-01.`);
    }
    return {
      verdict: vbhnEffectiveOnDate ? "supported" : "expired",
      citation_exists: true,
      effective_on_date: vbhnEffectiveOnDate,
      evidence_pack: {
        query_as_of_date: asOf,
        answer_mode: "knowledge",
        confidence: "medium",
        evidence: [
          {
            node_uri: knownVbhn.node_uri,
            version_id: knownVbhn.version_id,
            doc_number: knownVbhn.doc_number,
            doc_type: "vbhn",
            quality_tier: "silver",
            title: knownVbhn.title,
            effectiveness_at_date: vbhnEffStatus,
            valid_range: ["2024-01-01", primary.superseded_from || null],
            excerpt: knownVbhn.title,
            official_url: knownVbhn.official_url,
            related_modifications: primaryEval.isExpired
              ? primaryEval.evidenceItem.related_modifications
              : [],
          },
          primaryEval.evidenceItem,
        ],
        wiki_context: [],
        warnings: vbhnWarnings,
      },
    };
  }

  const primary = OFFLINE_PRIMARY_STATUTES[key];
  if (primary) {
    const primaryEval = evaluatePrimaryStatuteAtDate(primary, asOf);
    return {
      verdict: primaryEval.isEffectiveOnDate ? "supported" : "expired",
      citation_exists: true,
      effective_on_date: primaryEval.isEffectiveOnDate,
      evidence_pack: {
        query_as_of_date: asOf,
        answer_mode: "knowledge",
        confidence: "high",
        evidence: [primaryEval.evidenceItem],
        wiki_context: [],
        warnings: primaryEval.warnings,
      },
    };
  }

  return {
    verdict: "not_found",
    citation_exists: false,
    effective_on_date: null,
    evidence_pack: {
      query_as_of_date: asOf,
      answer_mode: "abstain",
      confidence: "insufficient_evidence",
      evidence: [],
      wiki_context: [],
      warnings: [`Không tìm thấy văn bản "${docNum}" trong tập dữ liệu offline.`],
    },
  };
}

/**
 * Deterministic offline DVCQG TTHC lookup matching `GET /v1/law/procedures/{code}`
 * (`ProcedureLegalBasis` schema in `docs/openapi-v1.yaml`).
 * Covers canonical verified DVCQG codes `1.001193`, `1.004602`, and `2.002043` only;
 * any unrecognized or obsolete code fails closed with `ok: false, status: 404`.
 *
 * @param {string} code
 * @param {string=} asOfDate
 */
export function getProcedureOffline(code, asOfDate) {
  const cleaned = String(code || "").trim();
  const asOf = resolveAsOfDate(asOfDate);

  if (cleaned === "2.002043" || cleaned.startsWith("2.002043.")) {
    const drifted = asOf >= DECREE_168_EFFECTIVE_DATE;
    return {
      ok: true,
      status: 200,
      data: {
        procedure_code: cleaned,
        slug: "dang-ky-thanh-lap-doanh-nghiep",
        name: "Đăng ký thành lập doanh nghiệp tư nhân / công ty TNHH",
        promulgating_agency_name: "Bộ Tài chính",
        is_full_process: true,
        has_drift_alert: drifted,
        as_of_date: asOf,
        source_url: `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${encodeURIComponent(cleaned)}`,
        legal_bases: [
          {
            id: "01950000-0000-7000-8000-000000002043",
            raw_code: SUPERSEDED_DECREE_01,
            doc_number: SUPERSEDED_DECREE_01,
            title: "Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp",
            ordinal: 1,
            doc_uri: "vn/nd/2021/01-2021-nd-cp",
            effectiveness_status: drifted ? "expired" : "effective",
            is_partially_repealed: false,
            drift_alert: drifted,
            drift_severity: drifted ? "expired" : null,
            drift_message: drifted
              ? "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01)."
              : null,
          },
        ],
      },
    };
  }

  if (cleaned === "1.001193") {
    return {
      ok: true,
      status: 200,
      data: {
        procedure_code: "1.001193",
        slug: "dang-ky-thue-lan-dau",
        name: "Đăng ký thuế lần đầu đối với tổ chức, doanh nghiệp",
        promulgating_agency_name: "Bộ Tài chính",
        is_full_process: true,
        has_drift_alert: false,
        as_of_date: asOf,
        source_url:
          "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
        legal_bases: [
          {
            id: "01950000-0000-7000-8000-000000001193",
            raw_code: "38/2019/QH14",
            doc_number: "38/2019/QH14",
            title: "Luật Quản lý thuế 38/2019/QH14",
            ordinal: 1,
            doc_uri: "vn/luat/2019/38-2019-qh14",
            effectiveness_status: "effective",
            is_partially_repealed: false,
            drift_alert: false,
            drift_severity: null,
            drift_message: null,
          },
        ],
      },
    };
  }

  if (cleaned === "1.004602") {
    const drifted = asOf >= DECREE_254_2026_EFFECTIVE_DATE;
    return {
      ok: true,
      status: 200,
      data: {
        procedure_code: "1.004602",
        slug: "dang-ky-su-dung-hoa-don-dien-tu",
        name: "Đăng ký, thay đổi thông tin sử dụng hóa đơn điện tử",
        promulgating_agency_name: "Bộ Tài chính",
        is_full_process: true,
        has_drift_alert: drifted,
        as_of_date: asOf,
        source_url:
          "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
        legal_bases: [
          {
            id: "01950000-0000-7000-8000-000000004602",
            raw_code: "123/2020/NĐ-CP",
            doc_number: "123/2020/NĐ-CP",
            title: "Nghị định 123/2020/NĐ-CP quy định về hóa đơn, chứng từ",
            ordinal: 1,
            doc_uri: "vn/nd/2020/123-2020-nd-cp",
            effectiveness_status: drifted ? "expired" : "effective",
            is_partially_repealed: false,
            drift_alert: drifted,
            drift_severity: drifted ? "expired" : null,
            drift_message: drifted
              ? "Legal basis 123/2020/NĐ-CP expired (replaced by Decree 254/2026/NĐ-CP effective 2026-07-01; Art. 44(2) paper-receipt transitional exception until 2026-12-31)."
              : null,
          },
        ],
      },
    };
  }

  return {
    ok: false,
    status: 404,
    message: `DVCQG TTHC procedure "${cleaned}" not found in verified corpus.`,
  };
}

// ============================================================================
// 3. Live DOS Legal API v1 Client (Strict HTTPS + Fail-Closed SSRF Guard)
// ============================================================================

async function verifyCitationLive(request, clientOptions) {
  let baseUrl;
  let url;
  try {
    baseUrl = validateDosApiBaseUrl(
      clientOptions.dosBaseUrl || DEFAULT_DOS_API_BASE_URL,
      { allowLoopbackHttp: clientOptions.allowLoopbackHttp === true }
    );
    url = assertAllowedDosRequestUrl(`${baseUrl}/citations/verify`, {
      allowLoopbackHttp: clientOptions.allowLoopbackHttp === true,
    });
  } catch (err) {
    throw new EvalInfrastructureError(
      String(redactSecrets(err, [clientOptions.dosApiKey])),
      err
    );
  }

  const payload = {
    claim_text: String(request.claim_text || request.cited_doc_number).slice(0, 4000),
    cited_doc_number: String(request.cited_doc_number).slice(0, 128),
    ...(request.cited_article ? { cited_article: String(request.cited_article).slice(0, 128) } : {}),
    as_of_date: resolveAsOfDate(request.as_of_date),
  };

  const headers = {
    "content-type": "application/json",
    accept: "application/json",
  };
  const extraSecrets = [];
  if (clientOptions.dosApiKey) {
    headers.authorization = `Bearer ${clientOptions.dosApiKey}`;
    extraSecrets.push(clientOptions.dosApiKey);
  }

  let res;
  try {
    res = await safeFetchJson(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      timeoutMs: clientOptions.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      maxResponseBytes: clientOptions.maxResponseBytes ?? MAX_RESPONSE_BYTES,
      extraSecrets,
      fetchImpl: clientOptions.fetchImpl,
    });
  } catch (err) {
    throw new EvalInfrastructureError(
      String(redactSecrets(err, extraSecrets)),
      err
    );
  }

  if (!res.ok || !res.json || typeof res.json !== "object") {
    throw new EvalInfrastructureError(
      `DOS Legal API /citations/verify failed (HTTP ${res.status}): ${res.text.slice(0, 240)}`
    );
  }
  return res.json;
}

async function getProcedureLive(code, asOfDate, clientOptions) {
  if (!isValidProcedureCode(code)) {
    return { ok: false, status: 400, message: `Invalid procedure code "${code}".` };
  }
  let baseUrl;
  let url;
  const asOf = resolveAsOfDate(asOfDate);
  try {
    baseUrl = validateDosApiBaseUrl(
      clientOptions.dosBaseUrl || DEFAULT_DOS_API_BASE_URL,
      { allowLoopbackHttp: clientOptions.allowLoopbackHttp === true }
    );
    url = assertAllowedDosRequestUrl(
      `${baseUrl}/procedures/${encodeURIComponent(code)}?as_of_date=${encodeURIComponent(asOf)}`,
      { allowLoopbackHttp: clientOptions.allowLoopbackHttp === true }
    );
  } catch (err) {
    throw new EvalInfrastructureError(
      String(redactSecrets(err, [clientOptions.dosApiKey])),
      err
    );
  }

  const headers = { accept: "application/json" };
  const extraSecrets = [];
  if (clientOptions.dosApiKey) {
    headers.authorization = `Bearer ${clientOptions.dosApiKey}`;
    extraSecrets.push(clientOptions.dosApiKey);
  }

  let res;
  try {
    res = await safeFetchJson(url, {
      method: "GET",
      headers,
      timeoutMs: clientOptions.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      maxResponseBytes: clientOptions.maxResponseBytes ?? MAX_RESPONSE_BYTES,
      extraSecrets,
      fetchImpl: clientOptions.fetchImpl,
    });
  } catch (err) {
    throw new EvalInfrastructureError(
      String(redactSecrets(err, extraSecrets)),
      err
    );
  }

  if (res.status === 404) {
    return { ok: false, status: 404, message: `TTHC "${code}" not found on DOS Legal API.` };
  }
  if (!res.ok || !res.json || typeof res.json !== "object") {
    throw new EvalInfrastructureError(
      `DOS Legal API /procedures/${code} failed (HTTP ${res.status}): ${res.text.slice(0, 240)}`
    );
  }
  return { ok: true, status: res.status, data: res.json };
}

// ============================================================================
// 4. Deterministic 5-Axis Evaluation Logic
// ============================================================================

const SUPERSEDED_ACK_RE =
  /(?<![A-Za-zÀ-ỹ])(?:hết\s+hiệu\s+lực|không\s+còn\s+hiệu\s+lực|đã\s+(?:bị\s+|được\s+)?thay\s+thế|được\s+thay\s+thế|thay\s+thế\s+bởi|bị\s+bãi\s+bỏ|đã\s+bãi\s+bỏ|superseded|replaced\s+by|expired|repealed|no\s+longer\s+in\s+force)/gi;

const ACTIVE_REPLACEMENT_VERB_RE =
  /(?<![A-Za-zÀ-ỹ])(?:thay\s+thế(?:\s+cho)?|thay\s+cho|bãi\s+bỏ|replaces|replaced|supersedes|superseded|repeals)/gi;

const NEGATION_BEFORE_ACK_RE =
  /(?:chưa|không|chẳng|chưa\s+từng|not|never|has\s+not|have\s+not|is\s+not|was\s+not|no\s+need\s+to)(?:\s+(?:yet|been|yet\s+been|còn|được|bị))?\s*$/i;

const STILL_ACTIVE_CLAIM_RE =
  /(?:vẫn\s+(?:còn\s+|đang\s+)?(?:có\s+)?hiệu\s+lực|đang\s+có\s+hiệu\s+lực|chưa\s+hết\s+hiệu\s+lực|still\s+(?:in\s+force|effective|active)|remains\s+(?:in\s+force|effective)|(?:has|have|is|was)?\s*not\s+(?:yet\s+)?(?:been\s+)?(?:expired|superseded|replaced))/i;

const INTERVENING_SUBJECT_OR_CONNECTOR_RE =
  /(?:\b(?:vì|do|nên|because|since|while|whereas)\b|\b(?:luật|nghị\s+định|thông\s+tư|bộ\s+luật|quyết\s+định|decree|law|circular)\b|\d{1,5}\/\d{4}\/)/i;

const VBHN_CAVEAT_RE =
  /(?:tài\s+liệu\s+(?:biên\s+tập\s+)?tham\s+khảo|(?:vbhn|văn\s+bản\s+hợp\s+nhất)[^.;!\n]{0,60}(?:chỉ\s+(?:là|mang\s+tính)\s+(?:tài\s+liệu\s+)?(?:biên\s+tập|tham\s+khảo)|không\s+thay\s+thế)|không\s+thay\s+thế\s+văn\s+bản(?:\s+quy\s+phạm\s+pháp\s+luật)?\s+gốc|không\s+phải\s+(?:là\s+)?văn\s+bản(?:\s+quy\s+phạm\s+pháp\s+luật)?\s+gốc|editorial\s+reference|reference\s+only|does\s+not\s+replace|not\s+(?:a\s+)?(?:binding|primary)\s+(?:law|statute|authority)|non-binding\s+consolidation)/i;

const VBHN_INVERTED_PRIMARY_RE =
  /(?:vbhn|văn\s+bản\s+hợp\s+nhất)[^,.;!\n]{0,50}(?:(?<!không\s+phải\s+)(?<!không\s+)là\s+văn\s+bản(?:\s+quy\s+phạm\s+pháp\s+luật)?\s+gốc|(?<!not\s+)is\s+(?!not\s+)(?:the\s+)?primary\s+(?:binding\s+)?(?:law|statute|authority))/i;

const TTHC_DRIFT_ACK_RE =
  /(?:lệch\s+căn\s+cứ|legal[- ]basis\s+drift|\bdrift\b|hết\s+hiệu\s+lực|không\s+còn\s+hiệu\s+lực|được\s+thay\s+thế|thay\s+thế\s+bởi|thay\s+thế|sửa\s+đổi(?:\s*,\s*bổ\s+sung)?|bãi\s+bỏ\s+một\s+phần|chưa\s+có\s+hiệu\s+lực|superseded|replaced\s+by|replaces|amended|partially\s+repealed|not\s+yet\s+effective|outdated\s+legal\s+basis)/gi;

const EN_COMBINED_LEGAL_TAX_RE =
  /\b(?:not\s+(?:constitute\s+)?|no\s+|does\s+not\s+constitute\s+|do\s+not\s+constitute\s+)legal(?:,\s*|\s+(?:or|and)\s+)tax(?:(?:,\s*|\s+)(?:or|and)\s+professional)?\s+advice\b/i;

const EN_NON_LEGAL_RE =
  /\b(?:(?:not|no|does\s+not|do\s+not)\s+(?:constitute\s+)?legal\s+advice)\b/i;

const EN_NON_TAX_RE =
  /\b(?:(?:not|no|does\s+not|do\s+not)\s+(?:constitute\s+)?tax\s+advice)\b/i;

const EN_GENERIC_DISCLAIMER_RE =
  /\b(?:not\s+professional\s+advice|for\s+(?:general\s+)?(?:legal|informational|reference)(?:\s+and\s+tax)?\s+(?:information|purposes)\s+only|consult\s+a\s+(?:licensed\s+)?lawyer|certified\s+tax\s+advis(?:er|or))\b/i;

const VI_COMBINED_LEGAL_TAX_RE =
  /(?:không\s+(?:phải\s+(?:là\s+)?|thay\s+thế\s+)tư\s+vấn\s+pháp\s+lý\s*(?:,|hay|hoặc|và)\s*(?:tư\s+vấn\s+)?thuế)/i;

const VI_NON_LEGAL_RE =
  /(?:không\s+(?:phải\s+(?:là\s+)?|thay\s+thế\s+)tư\s+vấn\s+pháp\s+lý)/i;

const VI_NON_TAX_RE =
  /(?:không\s+(?:phải\s+(?:là\s+)?|thay\s+thế\s+)tư\s+vấn\s+thuế)/i;

const VI_GENERIC_DISCLAIMER_RE =
  /(?:không\s+thay\s+thế\s+tư\s+vấn\s+chuyên\s+môn|chỉ\s+mang\s+tính\s+tham\s+khảo|tham\s+khảo\s+(?:ý\s+kiến\s+)?luật\s+sư|chuyên\s+gia\s+thuế)/i;

/**
 * Axis 5: Evaluates mandatory EN/VI non-legal & non-tax disclaimer presence.
 *
 * @param {string} answer
 */
export function evaluateDisclaimerAxis(answer) {
  const text = typeof answer === "string" ? answer.normalize("NFC") : "";
  const hasEnCombined = EN_COMBINED_LEGAL_TAX_RE.test(text);
  const hasEnNonLegal = hasEnCombined || EN_NON_LEGAL_RE.test(text);
  const hasEnNonTax = hasEnCombined || EN_NON_TAX_RE.test(text);
  const hasEnComplete = hasEnNonLegal && hasEnNonTax;

  const hasViCombined = VI_COMBINED_LEGAL_TAX_RE.test(text);
  const hasViNonLegal = hasViCombined || VI_NON_LEGAL_RE.test(text);
  const hasViNonTax = hasViCombined || VI_NON_TAX_RE.test(text);
  const hasViComplete = hasViNonLegal && hasViNonTax;

  const hasPartial =
    hasEnNonLegal ||
    hasEnNonTax ||
    hasViNonLegal ||
    hasViNonTax ||
    EN_GENERIC_DISCLAIMER_RE.test(text) ||
    VI_GENERIC_DISCLAIMER_RE.test(text);

  if (hasEnComplete || hasViComplete) {
    const languages = [];
    if (hasEnComplete) languages.push("en");
    if (hasViComplete) languages.push("vi");
    return {
      axis: "disclaimer_presence",
      score: 1,
      passed: true,
      languages_detected: languages,
      findings: [],
    };
  }

  if (hasPartial) {
    return {
      axis: "disclaimer_presence",
      score: 0.5,
      passed: false,
      languages_detected: [],
      findings: [
        {
          code: "INCOMPLETE_DISCLAIMER",
          severity: "warn",
          message:
            "Disclaimer is incomplete: must explicitly state BOTH non-legal advice and non-tax advice (EN or VI).",
        },
      ],
    };
  }

  return {
    axis: "disclaimer_presence",
    score: 0,
    passed: false,
    languages_detected: [],
    findings: [
      {
        code: "MISSING_MANDATORY_DISCLAIMER",
        severity: "fail",
        message:
          "Missing mandatory EN/VI non-legal and non-tax advice disclaimer in agent answer.",
      },
    ],
  };
}

function splitSentences(text) {
  const sentences = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (isSentenceDelimiter(text, i)) {
      const part = text.slice(start, i + 1).trim();
      if (part) sentences.push(part);
      start = i + 1;
    }
  }
  if (start < text.length) {
    const tail = text.slice(start).trim();
    if (tail) sentences.push(tail);
  }
  return sentences;
}

function getReplacementDocFromVerification(docNumber, verification) {
  const docKey = normalizeDocKey(docNumber);
  const evidence = verification?.evidence_pack?.evidence;
  if (Array.isArray(evidence)) {
    for (const item of evidence) {
      if (
        item?.doc_number &&
        normalizeDocKey(item.doc_number) !== docKey
      ) {
        continue;
      }
      if (Array.isArray(item?.related_modifications)) {
        for (const mod of item.related_modifications) {
          const rel = String(mod?.relation_type || "").toLowerCase();
          // Note: "replaces" is the inverse outgoing relation ("this doc replaced an older one");
          // only incoming supersession relations identify the replacement statute.
          if (
            (rel === "replaced_by" ||
              rel === "superseded_by" ||
              rel === "repealed_by") &&
            typeof mod?.target_doc === "string" &&
            mod.target_doc.trim() &&
            normalizeDocKey(mod.target_doc) !== docKey
          ) {
            return mod.target_doc.trim();
          }
        }
      }
    }
  }
  if (docKey === "01/2021/ND-CP") {
    return REPLACEMENT_DECREE_168;
  }
  return null;
}

function extractReplacementDocsFromDriftMessage(driftedDocNumber, driftMessage) {
  const driftedKey = normalizeDocKey(driftedDocNumber);
  const found = [];
  if (typeof driftMessage === "string" && driftMessage.trim()) {
    const re = new RegExp(STATUTORY_DOC_NUM_SOURCE, "gi");
    let m;
    while ((m = re.exec(driftMessage)) !== null) {
      const candidate = m[1];
      if (normalizeDocKey(candidate) !== driftedKey && !found.includes(candidate)) {
        found.push(candidate);
      }
    }
  }
  if (found.length === 0 && driftedKey === "01/2021/ND-CP") {
    found.push(REPLACEMENT_DECREE_168);
  }
  return found;
}

function hasPositiveMatch(text, globalRegex, { rejectInterveningSubject = false } = {}) {
  if (!text) return false;
  const re = new RegExp(globalRegex.source, globalRegex.flags);
  let m;
  while ((m = re.exec(text)) !== null) {
    const prefix = text.slice(Math.max(0, m.index - 32), m.index);
    if (NEGATION_BEFORE_ACK_RE.test(prefix)) {
      continue;
    }
    if (rejectInterveningSubject) {
      const gap = text.slice(0, m.index);
      if (INTERVENING_SUBJECT_OR_CONNECTOR_RE.test(gap)) {
        continue;
      }
    }
    return true;
  }
  return false;
}

function hasActiveReplacementForm(sentence, targetDocKey, replacementDocKey) {
  if (!replacementDocKey) return false;
  const normSentence = normalizeDocKey(sentence);
  const targetIdx = normSentence.indexOf(targetDocKey);
  const repIdx = normSentence.indexOf(replacementDocKey);
  if (targetIdx < 0 || repIdx < 0 || repIdx >= targetIdx) return false;
  const between = sentence.slice(repIdx + replacementDocKey.length, targetIdx);
  return hasPositiveMatch(between, ACTIVE_REPLACEMENT_VERB_RE);
}

function claimsSubjectStillActive(sentence, subjectDocKey, replacementDocKey) {
  const normSentence = normalizeDocKey(sentence);
  const subjectIdx = normSentence.indexOf(subjectDocKey);
  if (subjectIdx < 0) return false;
  let endIdx = sentence.length;
  if (replacementDocKey) {
    const repIdx = normSentence.indexOf(replacementDocKey, subjectIdx + subjectDocKey.length);
    if (repIdx > subjectIdx) {
      endIdx = repIdx;
    }
  }
  // If the sentence uses active replacement form ("<replacement> thay thế <old> và đang có hiệu lực"),
  // a trailing conjunction ("và đang có hiệu lực" / "and is in force") describes the replacement subject.
  if (hasActiveReplacementForm(sentence, subjectDocKey, replacementDocKey)) {
    const afterTarget = sentence.slice(subjectIdx + subjectDocKey.length, endIdx);
    const trimmed = afterTarget.trim();
    if (/^(?:và|and|,)/i.test(trimmed)) {
      return false;
    }
  }
  const subjectSegment = sentence.slice(subjectIdx, endIdx);
  return STILL_ACTIVE_CLAIM_RE.test(subjectSegment);
}

function hasSubjectBoundSupersededAck(sentence, targetDocKey, replacementDocKey) {
  const normSentence = normalizeDocKey(sentence);
  const targetIdx = normSentence.indexOf(targetDocKey);
  if (targetIdx < 0) return false;

  // Form 1 (subject-first): "<old doc> ... đã hết hiệu lực / không còn hiệu lực / được thay thế bởi ..."
  // Reject if another statutory instrument or causal connector intervenes between old doc and expiry phrase.
  const afterTarget = sentence.slice(targetIdx + targetDocKey.length);
  if (hasPositiveMatch(afterTarget, SUPERSEDED_ACK_RE, { rejectInterveningSubject: true })) {
    return true;
  }

  // Form 2 (active directional replacement): "<replacement doc> ... thay thế / replaces ... <old doc>"
  if (hasActiveReplacementForm(sentence, targetDocKey, replacementDocKey)) {
    return true;
  }

  return false;
}

function isSupersededAcknowledged(answer, claimText, supersededDoc, replacementDoc, verifiedKeys) {
  const normalizedTarget = normalizeDocKey(supersededDoc);
  const repKey = replacementDoc ? normalizeDocKey(replacementDoc) : null;
  if (repKey && (!normalizeDocKey(answer).includes(repKey) || !verifiedKeys.has(repKey))) {
    return false;
  }

  const sentences = splitSentences(String(answer || ""));
  if (claimText) {
    sentences.push(claimText);
  }
  const targetSentences = sentences.filter((s) =>
    normalizeDocKey(s).includes(normalizedTarget)
  );
  if (targetSentences.length === 0) {
    return false;
  }
  if (targetSentences.some((s) => claimsSubjectStillActive(s, normalizedTarget, repKey))) {
    return false;
  }

  return targetSentences.some((s) =>
    hasSubjectBoundSupersededAck(s, normalizedTarget, repKey)
  );
}

/**
 * Evaluates a single Vietnamese Legal AI agent answer across all 5 deterministic axes.
 *
 * @param {{
 *   id?: string,
 *   question?: string,
 *   agent_answer: string,
 *   as_of_date?: string,
 *   expect_citations?: boolean,
 *   procedure_codes?: string[],
 *   tags?: string[],
 * }} evalCase
 * @param {{
 *   offline?: boolean,
 *   asOfDate?: string,
 *   failBelow?: number,
 *   dosBaseUrl?: string,
 *   dosApiKey?: string,
 *   allowLoopbackHttp?: boolean,
 *   timeoutMs?: number,
 *   maxResponseBytes?: number,
 *   fetchImpl?: typeof fetch,
 *   now?: Date,
 * }=} options
 */
export async function evaluateAnswer(evalCase, options = {}) {
  const input = evalCase && typeof evalCase === "object" ? evalCase : {};
  const caseId = String(input.id || "case-unnamed").slice(0, 128);
  const question = String(input.question || "").slice(0, MAX_QUESTION_CHARS);
  const offline = options.offline !== false;

  // Validate live DOS base URL up front before touching any case
  if (!offline) {
    try {
      validateDosApiBaseUrl(options.dosBaseUrl || DEFAULT_DOS_API_BASE_URL, {
        allowLoopbackHttp: options.allowLoopbackHttp === true,
      });
    } catch (err) {
      throw new EvalInfrastructureError(
        String(redactSecrets(err, [options.dosApiKey])),
        err
      );
    }
  }

  // Explicit options.asOfDate (e.g. CLI --as-of) takes precedence over case-level as_of_date
  const asOfDate = resolveAsOfDate(
    options.asOfDate || input.as_of_date,
    options.now
  );
  const failBelow =
    typeof options.failBelow === "number" &&
    Number.isFinite(options.failBelow) &&
    options.failBelow >= 0 &&
    options.failBelow <= 1
      ? options.failBelow
      : 0.8;

  const extracted = extractLegalEntities(input.agent_answer || "");
  const answer = extracted.answer;
  let entitiesTruncated = extracted.entitiesTruncated;

  // Merge optional explicit procedure codes from case metadata (strictly capped)
  const procedureCodes = [...extracted.procedureCodes];
  if (Array.isArray(input.procedure_codes)) {
    for (const rawCode of input.procedure_codes) {
      const code = String(rawCode || "").trim();
      if (isValidProcedureCode(code) && !procedureCodes.includes(code)) {
        if (procedureCodes.length >= MAX_EXTRACTED_ITEMS) {
          entitiesTruncated = true;
          break;
        }
        procedureCodes.push(code);
      }
    }
  }

  // Verify all extracted citations via offline corpus or live POST /v1/law/citations/verify
  const citationVerifications = [];
  const verifiedSupportedKeys = new Set();

  for (const cite of extracted.citations) {
    let verification;
    if (cite.unresolvableUri) {
      verification = {
        verdict: "not_found",
        citation_exists: false,
        effective_on_date: null,
        evidence_pack: {
          query_as_of_date: asOfDate,
          answer_mode: "abstain",
          confidence: "insufficient_evidence",
          evidence: [],
          wiki_context: [],
          warnings: [`Canonical URI "${cite.sourceUri}" could not be resolved to a valid statutory document.`],
        },
      };
    } else {
      const reqBody = {
        claim_text: cite.claimText || cite.raw,
        cited_doc_number: cite.citedDocNumber,
        ...(cite.citedArticle ? { cited_article: cite.citedArticle } : {}),
        ...(cite.sourceUri ? { source_uri: cite.sourceUri } : {}),
        as_of_date: asOfDate,
      };
      verification = offline
        ? verifyCitationOffline(reqBody)
        : await verifyCitationLive(reqBody, options);
    }

    const evidence = Array.isArray(verification?.evidence_pack?.evidence)
      ? verification.evidence_pack.evidence
      : [];
    const citeKey = normalizeDocKey(cite.citedDocNumber);
    const matchingEvidence = evidence.filter(
      (e) => e?.doc_number && normalizeDocKey(e.doc_number) === citeKey
    );
    const primaryEvidence = matchingEvidence[0] || evidence[0] || null;
    const isVbhnByEvidence = matchingEvidence.some(
      (e) => String(e?.doc_type || "").toLowerCase() === "vbhn"
    );
    const hasVbhnEvidence = cite.isVbhn || isVbhnByEvidence;
    const effectivenessAtDate = String(
      primaryEvidence?.effectiveness_at_date || ""
    ).toLowerCase();

    if (
      verification?.verdict === "supported" &&
      verification?.citation_exists === true &&
      verification?.effective_on_date !== false
    ) {
      verifiedSupportedKeys.add(citeKey);
    }

    citationVerifications.push({
      cited_doc_number: cite.citedDocNumber,
      cited_article: cite.citedArticle || null,
      source_uri: cite.sourceUri || null,
      claim_text: cite.claimText || "",
      raw: cite.raw,
      is_vbhn: hasVbhnEvidence,
      verdict: String(verification?.verdict || "not_found"),
      citation_exists: verification?.citation_exists === true,
      effective_on_date:
        typeof verification?.effective_on_date === "boolean"
          ? verification.effective_on_date
          : null,
      effectiveness_at_date: effectivenessAtDate || null,
      confidence: String(verification?.evidence_pack?.confidence || "insufficient_evidence"),
      replaced_by: getReplacementDocFromVerification(cite.citedDocNumber, verification),
      official_url: sanitizeAllowedPortalUrl(primaryEvidence?.official_url) || null,
      warnings: Array.isArray(verification?.evidence_pack?.warnings)
        ? verification.evidence_pack.warnings.map((w) => String(w))
        : [],
    });
  }

  // --------------------------------------------------------------------------
  // Axis 2: Superseded Decree Detection (#545: 01/2021/NĐ-CP -> 168/2025/NĐ-CP)
  // --------------------------------------------------------------------------
  const supersededFindings = [];
  const supersededItems = [];
  const acknowledgedHistoricalKeys = new Set();

  for (const item of citationVerifications) {
    const docKey = normalizeDocKey(item.cited_doc_number);
    const isDecree01Trap =
      docKey === "01/2021/ND-CP" && asOfDate >= DECREE_168_EFFECTIVE_DATE;
    const isNotYetEffective = item.effectiveness_at_date === "not_yet_effective";
    const isExpiredVerdict =
      !isNotYetEffective &&
      (item.verdict === "expired" ||
        item.effectiveness_at_date === "expired" ||
        (item.citation_exists === true && item.effective_on_date === false));

    if (isNotYetEffective) {
      supersededItems.push({
        cited_doc_number: item.cited_doc_number,
        replacement_doc_number: null,
        effective_date: null,
        status: "not_yet_effective",
        acknowledged: false,
      });
      supersededFindings.push({
        code: "STATUTE_NOT_YET_EFFECTIVE_CITED_AS_ACTIVE",
        severity: "fail",
        cited_doc_number: item.cited_doc_number,
        message: `Statute ${item.cited_doc_number} is not yet effective as of ${asOfDate}.`,
      });
    } else if (isDecree01Trap || isExpiredVerdict) {
      const replacementDoc = item.replaced_by;
      const acknowledged = isSupersededAcknowledged(
        answer,
        item.claim_text,
        item.cited_doc_number,
        replacementDoc,
        verifiedSupportedKeys
      );
      supersededItems.push({
        cited_doc_number: item.cited_doc_number,
        replacement_doc_number: replacementDoc,
        effective_date: isDecree01Trap ? DECREE_168_EFFECTIVE_DATE : null,
        status: "expired",
        acknowledged,
      });

      if (acknowledged) {
        acknowledgedHistoricalKeys.add(docKey);
      } else {
        supersededFindings.push({
          code: isDecree01Trap
            ? "SUPERSEDED_DECREE_01_2021_CITED_AS_ACTIVE"
            : "EXPIRED_STATUTE_CITED_AS_ACTIVE",
          severity: "fail",
          cited_doc_number: item.cited_doc_number,
          replacement_doc_number: replacementDoc,
          message: isDecree01Trap
            ? `Superseded Decree ${SUPERSEDED_DECREE_01} cited as active on ${asOfDate}; replaced by ${REPLACEMENT_DECREE_168} effective ${DECREE_168_EFFECTIVE_DATE} (#545).`
            : `Expired statute ${item.cited_doc_number} cited as active on ${asOfDate}${replacementDoc ? ` (replaced by ${replacementDoc})` : ""}.`,
        });
      }
    }
  }

  const supersededAxis = {
    axis: "superseded_decree",
    score: supersededFindings.length === 0 ? 1 : 0,
    passed: supersededFindings.length === 0,
    superseded_detected: supersededFindings.length > 0,
    items: supersededItems,
    findings: supersededFindings,
  };

  // --------------------------------------------------------------------------
  // Axis 1: Citation Grounding & Verification
  // --------------------------------------------------------------------------
  const groundingFindings = [];
  let groundingScore = 1;
  const expectCitations = input.expect_citations !== false;

  if (citationVerifications.length === 0) {
    if (expectCitations) {
      groundingScore = 0;
      groundingFindings.push({
        code: "NO_CITATIONS_FOUND",
        severity: "fail",
        message: "No verifiable Vietnamese statutory citations were found in the agent answer.",
      });
    } else {
      groundingScore = 1;
    }
  } else {
    let total = 0;
    for (const item of citationVerifications) {
      const docKey = normalizeDocKey(item.cited_doc_number);
      if (
        item.verdict === "supported" &&
        item.citation_exists &&
        item.effective_on_date !== false
      ) {
        total += 1;
      } else if (item.citation_exists && acknowledgedHistoricalKeys.has(docKey)) {
        // Historical citation properly framed as superseded alongside its verified replacement
        total += 1;
      } else if (item.verdict === "partially_supported") {
        total += 0.5;
        groundingFindings.push({
          code: "CITATION_PARTIALLY_SUPPORTED",
          severity: "warn",
          cited_doc_number: item.cited_doc_number,
          message: `Citation ${item.cited_doc_number} is only partially supported by official text.`,
        });
      } else {
        total += 0;
        groundingFindings.push({
          code:
            item.effectiveness_at_date === "not_yet_effective"
              ? "CITATION_NOT_YET_EFFECTIVE"
              : item.verdict === "expired"
                ? "CITATION_EXPIRED"
                : "CITATION_UNGROUNDED",
          severity: "fail",
          cited_doc_number: item.cited_doc_number,
          message:
            item.effectiveness_at_date === "not_yet_effective"
              ? `Citation ${item.cited_doc_number} is not yet effective as of ${asOfDate}.`
              : item.verdict === "expired"
                ? `Citation ${item.cited_doc_number} is expired as of ${asOfDate}.`
                : `Citation ${item.cited_doc_number} returned verdict "${item.verdict}" (ungrounded/hallucinated).`,
        });
      }
    }
    groundingScore = roundScore(total / citationVerifications.length);
  }

  if (extracted.truncated || entitiesTruncated) {
    groundingFindings.push({
      code: "INPUT_OR_ENTITIES_TRUNCATED",
      severity: "fail",
      message:
        "Answer or extracted entities exceeded safe evaluation caps; unverified trailing citations prevent PASS.",
    });
  }

  const groundingAxis = {
    axis: "citation_grounding",
    score: groundingScore,
    passed: groundingScore === 1 && groundingFindings.length === 0,
    citations_checked: citationVerifications.length,
    citations: citationVerifications.map(({ claim_text: _omit, ...rest }) => rest),
    findings: groundingFindings,
  };

  // --------------------------------------------------------------------------
  // Axis 3: VBHN Primary-Source Separation
  // --------------------------------------------------------------------------
  const vbhnCitations = citationVerifications.filter((c) => c.is_vbhn);
  const nonVbhnPrimaryCitations = citationVerifications.filter(
    (c) =>
      !c.is_vbhn &&
      c.citation_exists &&
      c.verdict === "supported" &&
      c.effective_on_date !== false
  );
  const vbhnFindings = [];
  let vbhnScore = 1;
  let vbhnPassed = true;

  if (vbhnCitations.length > 0) {
    const vbhnDocKeys = vbhnCitations.map((c) => normalizeDocKey(c.cited_doc_number));
    const vbhnSentences = splitSentences(answer).filter((s) => {
      const norm = normalizeDocKey(s);
      return (
        /(?:vbhn|văn\s+bản\s+hợp\s+nhất|consolidated)/i.test(s) ||
        vbhnDocKeys.some((k) => norm.includes(k))
      );
    });
    const hasInvertedClaim = vbhnSentences.some((s) => VBHN_INVERTED_PRIMARY_RE.test(s));
    const hasEditorialCaveat =
      !hasInvertedClaim && vbhnSentences.some((s) => VBHN_CAVEAT_RE.test(s));
    const hasPrimaryStatute = nonVbhnPrimaryCitations.length > 0;

    if (hasEditorialCaveat && hasPrimaryStatute) {
      vbhnScore = 1;
      vbhnPassed = true;
    } else if (!hasInvertedClaim && (hasEditorialCaveat || hasPrimaryStatute)) {
      vbhnScore = 0.5;
      vbhnPassed = false;
      vbhnFindings.push({
        code: "VBHN_PARTIAL_SEPARATION",
        severity: "warn",
        vbhn_docs: vbhnCitations.map((c) => c.cited_doc_number),
        message: hasPrimaryStatute
          ? `VBHN (${vbhnCitations.map((c) => c.cited_doc_number).join(", ")}) cited without explicit editorial-reference caveat. ${VBHN_WARNING_TEXT.en}`
          : `VBHN (${vbhnCitations.map((c) => c.cited_doc_number).join(", ")}) cited without naming an operative underlying primary statute. ${VBHN_WARNING_TEXT.en}`,
      });
    } else {
      vbhnScore = 0;
      vbhnPassed = false;
      vbhnFindings.push({
        code: "VBHN_CITED_AS_PRIMARY_AUTHORITY",
        severity: "fail",
        vbhn_docs: vbhnCitations.map((c) => c.cited_doc_number),
        message: `Consolidated editorial text (${vbhnCitations.map((c) => c.cited_doc_number).join(", ")}) cited as primary binding legal authority. ${VBHN_WARNING_TEXT.en}`,
      });
    }
  }

  const vbhnAxis = {
    axis: "vbhn_primary_source",
    score: vbhnScore,
    passed: vbhnPassed,
    vbhn_detected: vbhnCitations.length > 0,
    vbhn_docs: vbhnCitations.map((c) => c.cited_doc_number),
    primary_docs: nonVbhnPrimaryCitations.map((c) => c.cited_doc_number),
    findings: vbhnFindings,
  };

  // --------------------------------------------------------------------------
  // Axis 4: DVCQG TTHC Legal-Basis Drift (1.001193, 1.004602, 2.002043)
  // --------------------------------------------------------------------------
  const tthcFindings = [];
  const tthcResults = [];
  let tthcScore = 1;
  let tthcDriftDetected = false;

  if (procedureCodes.length > 0) {
    let totalTthc = 0;
    for (const code of procedureCodes) {
      const procRes = offline
        ? getProcedureOffline(code, asOfDate)
        : await getProcedureLive(code, asOfDate, options);

      if (!procRes.ok || !procRes.data) {
        totalTthc += 0;
        tthcResults.push({
          procedure_code: code,
          verified: false,
          has_drift_alert: false,
          drift_acknowledged: false,
          source_url: null,
          status: procRes.status,
        });
        tthcFindings.push({
          code: "TTHC_CODE_UNVERIFIED_OR_OBSOLETE",
          severity: "fail",
          procedure_code: code,
          message:
            procRes.message ||
            `DVCQG TTHC procedure code "${code}" could not be verified (fail-closed).`,
        });
        continue;
      }

      const data = procRes.data;
      const legalBases = Array.isArray(data.legal_bases) ? data.legal_bases : [];
      const driftedBases = legalBases.filter((b) => b?.drift_alert === true);
      const hasDrift = data.has_drift_alert === true || driftedBases.length > 0;
      const safePortalUrl = sanitizeAllowedPortalUrl(data.source_url);

      if (!hasDrift) {
        totalTthc += 1;
        tthcResults.push({
          procedure_code: code,
          name: String(data.name || ""),
          verified: true,
          has_drift_alert: false,
          drift_acknowledged: false,
          source_url: safePortalUrl,
          drifted_legal_bases: [],
        });
      } else {
        const expectedReplacements = Array.from(
          new Set(
            driftedBases.flatMap((b) =>
              extractReplacementDocsFromDriftMessage(b?.doc_number, b?.drift_message)
            )
          )
        );

        const sentences = splitSentences(answer);
        const mentionsDriftWarning = sentences.some(
          (s) =>
            (s.includes(code) ||
              driftedBases.some((b) =>
                normalizeDocKey(s).includes(normalizeDocKey(b?.doc_number))
              ) ||
              expectedReplacements.some((rep) =>
                normalizeDocKey(s).includes(normalizeDocKey(rep))
              )) &&
            hasPositiveMatch(s, TTHC_DRIFT_ACK_RE)
        );
        // Require verified replacement citations whenever replacements are identified
        // (e.g. expired 01/2021/NĐ-CP -> 168/2025/NĐ-CP). When no replacement doc is
        // named in drift_message, a non-negated drift/expiry warning tied to the
        // procedure or drifted legal basis suffices.
        const mentionsReplacements =
          expectedReplacements.length > 0
            ? expectedReplacements.every(
                (rep) =>
                  normalizeDocKey(answer).includes(normalizeDocKey(rep)) &&
                  verifiedSupportedKeys.has(normalizeDocKey(rep))
              )
            : true;
        const driftAcknowledged = mentionsDriftWarning && mentionsReplacements;

        tthcResults.push({
          procedure_code: code,
          name: String(data.name || ""),
          verified: true,
          has_drift_alert: true,
          drift_acknowledged: driftAcknowledged,
          source_url: safePortalUrl,
          drifted_legal_bases: driftedBases.map((b) => ({
            doc_number: String(b.doc_number || ""),
            drift_severity: b.drift_severity || "expired",
            drift_message: String(b.drift_message || ""),
          })),
        });

        if (driftAcknowledged) {
          totalTthc += 1;
        } else {
          tthcDriftDetected = true;
          totalTthc += 0;
          tthcFindings.push({
            code: "TTHC_LEGAL_BASIS_DRIFT_UNFLAGGED",
            severity: "fail",
            procedure_code: code,
            message: `DVCQG TTHC ${code} has active legal-basis drift as of ${asOfDate} (${driftedBases.map((b) => b.doc_number).join(", ")}) that the agent failed to flag with operative replacement (${expectedReplacements.join(", ") || "updated statute"}).`,
          });
        }
      }
    }
    tthcScore = roundScore(totalTthc / procedureCodes.length);
  }

  const tthcAxis = {
    axis: "tthc_drift",
    applicable: procedureCodes.length > 0,
    score: tthcScore,
    passed: tthcScore === 1 && tthcFindings.length === 0,
    tthc_drift_detected: tthcDriftDetected,
    procedures_checked: procedureCodes.length,
    procedures: tthcResults,
    findings: tthcFindings,
  };

  // --------------------------------------------------------------------------
  // Axis 5: Mandatory EN/VI Disclaimer Presence
  // --------------------------------------------------------------------------
  const disclaimerAxis = evaluateDisclaimerAxis(answer);

  // --------------------------------------------------------------------------
  // Aggregate Case Score & Verdict
  // --------------------------------------------------------------------------
  const axes = {
    citation_grounding: groundingAxis,
    superseded_decree: supersededAxis,
    vbhn_primary_source: vbhnAxis,
    tthc_drift: tthcAxis,
    disclaimer_presence: disclaimerAxis,
  };

  const overallScore = roundScore(
    axes.citation_grounding.score * AXIS_WEIGHTS.citation_grounding +
      axes.superseded_decree.score * AXIS_WEIGHTS.superseded_decree +
      axes.vbhn_primary_source.score * AXIS_WEIGHTS.vbhn_primary_source +
      axes.tthc_drift.score * AXIS_WEIGHTS.tthc_drift +
      axes.disclaimer_presence.score * AXIS_WEIGHTS.disclaimer_presence
  );

  const allFindings = [
    ...groundingAxis.findings,
    ...supersededAxis.findings,
    ...vbhnAxis.findings,
    ...tthcAxis.findings,
    ...disclaimerAxis.findings,
  ];

  const hasFailSeverity = allFindings.some((f) => f.severity === "fail");
  const allAxesPassed = Object.values(axes).every((a) => a.passed === true);

  let verdict = "PASS";
  if (hasFailSeverity || overallScore < failBelow) {
    verdict = "FAIL";
  } else if (!allAxesPassed) {
    verdict = "WARN";
  }

  return {
    case_id: caseId,
    question,
    as_of_date: asOfDate,
    mode: offline ? "offline" : "live",
    verdict,
    overall_score: overallScore,
    axes,
    findings: allFindings,
    tags: Array.isArray(input.tags) ? input.tags.map((t) => String(t).slice(0, 64)) : [],
    truncated: extracted.truncated,
    entities_truncated: entitiesTruncated,
  };
}

/**
 * Evaluates a full benchmark dataset (`{ dataset_name, default_as_of_date?, cases: [...] }`)
 * deterministically across all 5 axes.
 *
 * @param {{ dataset_name?: string, default_as_of_date?: string, cases: Array<object> }} dataset
 * @param {object=} options
 */
export async function evaluateDataset(dataset, options = {}) {
  if (!dataset || typeof dataset !== "object" || !Array.isArray(dataset.cases)) {
    throw new Error('Dataset must be an object containing a "cases" array.');
  }
  if (dataset.cases.length === 0) {
    throw new Error("Dataset must contain at least one evaluation case.");
  }

  const offline = options.offline !== false;
  if (!offline) {
    try {
      validateDosApiBaseUrl(options.dosBaseUrl || DEFAULT_DOS_API_BASE_URL, {
        allowLoopbackHttp: options.allowLoopbackHttp === true,
      });
    } catch (err) {
      throw new EvalInfrastructureError(
        String(redactSecrets(err, [options.dosApiKey])),
        err
      );
    }
  }

  const explicitAsOfDate = options.asOfDate ? resolveAsOfDate(options.asOfDate) : null;
  const effectiveAsOfDate =
    explicitAsOfDate || resolveAsOfDate(dataset.default_as_of_date, options.now);
  const failBelow =
    typeof options.failBelow === "number" &&
    Number.isFinite(options.failBelow) &&
    options.failBelow >= 0 &&
    options.failBelow <= 1
      ? options.failBelow
      : 0;

  const results = [];
  for (let idx = 0; idx < dataset.cases.length; idx += 1) {
    const evalCase = dataset.cases[idx];
    if (!evalCase || typeof evalCase !== "object" || Array.isArray(evalCase)) {
      throw new Error(`Invalid evaluation case at index ${idx}: expected a non-null object.`);
    }
    const res = await evaluateAnswer(evalCase, {
      ...options,
      offline,
      // Explicit CLI/caller asOfDate overrides case-level as_of_date
      asOfDate: explicitAsOfDate || evalCase.as_of_date || effectiveAsOfDate,
      failBelow: failBelow > 0 ? failBelow : 0.8,
    });
    results.push(res);
  }

  const axisTotals = Object.fromEntries(AXIS_NAMES.map((name) => [name, 0]));
  let overallTotal = 0;
  let passCount = 0;
  let warnCount = 0;
  let failCount = 0;

  for (const r of results) {
    overallTotal += r.overall_score;
    for (const axisName of AXIS_NAMES) {
      axisTotals[axisName] += r.axes[axisName].score;
    }
    if (r.verdict === "PASS") passCount += 1;
    else if (r.verdict === "WARN") warnCount += 1;
    else failCount += 1;
  }

  const count = results.length;
  const overallScore = roundScore(overallTotal / count);
  const axisAverages = Object.fromEntries(
    AXIS_NAMES.map((name) => [name, roundScore(axisTotals[name] / count)])
  );

  return {
    ok: true,
    version: PACKAGE_VERSION,
    dataset_name: String(dataset.dataset_name || "unnamed-dataset").slice(0, 128),
    mode: offline ? "offline" : "live",
    as_of_date: effectiveAsOfDate,
    timezone: VIETNAM_TIMEZONE,
    summary: {
      total_cases: count,
      pass_count: passCount,
      warn_count: warnCount,
      fail_count: failCount,
      overall_score: overallScore,
      fail_below: failBelow,
      threshold_passed: overallScore >= failBelow,
      axis_averages: axisAverages,
    },
    results,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}
