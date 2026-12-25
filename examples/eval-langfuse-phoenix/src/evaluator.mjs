/**
 * Deterministic 5-Axis Vietnamese Legal AI Evaluator (`examples/eval-langfuse-phoenix/`).
 *
 * Evaluates Vietnamese Legal AI agent answers across 5 deterministic axes:
 *   1. Citation Grounding & Verification (`POST /v1/law/citations/verify` in live mode;
 *      deterministic offline corpus in `--offline` mode)
 *   2. Superseded Decree Detection (`#545`: Decree `01/2021/NĐ-CP` expired and replaced
 *      by Decree `168/2025/NĐ-CP` effective `2025-07-01`)
 *   3. VBHN Primary-Source Separation (flagging consolidated editorial texts cited as
 *      primary binding authority without editorial caveat + underlying primary statute)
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
  isValidIsoDate,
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

// ============================================================================
// 1. ReDoS-Safe Entity Extraction from Agent Answers
// ============================================================================

/**
 * Extracts Vietnamese statutory citations, canonical ELI/AKN URIs, and DVCQG
 * TTHC procedure codes from an AI agent's answer text.
 *
 * @param {string} rawAnswer
 * @param {{ maxChars?: number, maxItems?: number }=} options
 * @return {{
 *   answer: string,
 *   truncated: boolean,
 *   entitiesTruncated: boolean,
 *   citations: Array<{ raw: string, claimText: string, citedDocNumber: string, citedArticle: string, isVbhn: boolean }>,
 *   canonicalUris: string[],
 *   procedureCodes: string[],
 * }}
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
    }
  }

  // 2. Vietnamese Statutory Citations (Laws, Decrees, Circulars, VBHN)
  const citations = [];
  const seenCitations = new Set();
  const docNumRe =
    /(?<!\d)(\d{1,5}\/\d{4}\/(?:QH\d{1,2}|N[ĐD]-CP|TT-[A-ZĐ0-9-]{2,24}|TTLT-[A-ZĐ0-9-]{2,36}|Q[ĐD]-[A-ZĐ0-9-]{2,24}|NQ-[A-ZĐ0-9-]{2,24}|PL-[A-ZĐ0-9-]{2,24}|CT-[A-ZĐ0-9-]{2,24}|VBHN-[A-ZĐ0-9-]{2,24}|UBTVQH\d{1,2}|L-CTN)|\d{1,5}\/(?:VBHN|Q[ĐD]|CT|NQ)-[A-ZĐ0-9-]{2,24})(?![A-Za-z0-9ĐđÀ-ỹ-])/gi;
  const leadingArticleRe =
    /(?:Điểm\s+[a-zđ]\s+)?(?:Khoản\s+\d{1,3}[a-z]?\s+)?Điều\s+\d{1,4}[a-z]?/i;

  while ((match = docNumRe.exec(answer)) !== null) {
    const citedDocNumber = match[1];
    const docStart = match.index;
    const docEnd = match.index + match[0].length;
    const beforeWindow = answer.slice(Math.max(0, docStart - 90), docStart);
    const afterWindow = answer.slice(docEnd, Math.min(answer.length, docEnd + 50));

    let citedArticle = "";
    const lastBreak = Math.max(
      beforeWindow.lastIndexOf("\n"),
      beforeWindow.lastIndexOf(";"),
      beforeWindow.lastIndexOf(".")
    );
    const localBefore = lastBreak >= 0 ? beforeWindow.slice(lastBreak + 1) : beforeWindow;
    const leadMatch = localBefore.match(leadingArticleRe);
    if (leadMatch) {
      citedArticle = leadMatch[0].trim();
    } else {
      const trailMatch = afterWindow.match(
        /^\s*(?:,|tại|\()?\s*((?:Điểm\s+[a-zđ]\s+)?(?:Khoản\s+\d{1,3}[a-z]?\s+)?Điều\s+\d{1,4}[a-z]?)(?=\s|[).,;:\n!?]|$)/i
      );
      if (trailMatch) {
        citedArticle = trailMatch[1].trim();
      }
    }

    const claimText = extractEnclosingClause(answer, docStart, docEnd, 600);
    const dedupeKey = `${normalizeDocKey(citedDocNumber)}|${citedArticle.toLowerCase()}`;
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
        isVbhn: isConsolidatedVbhn(citedDocNumber),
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
    title: "Nghị định 123/2020/NĐ-CP quy định về hóa đơn, chứng từ",
    effective_date: "2022-07-01",
    official_url: "https://luat.app/vn/nd/2020/123-2020-nd-cp",
  },
  "70/2025/ND-CP": {
    doc_number: "70/2025/NĐ-CP",
    doc_type: "nd",
    node_uri: "vn/nd/2025/70-2025-nd-cp",
    title: "Nghị định 70/2025/NĐ-CP sửa đổi, bổ sung Nghị định 123/2020/NĐ-CP về hóa đơn, chứng từ",
    effective_date: "2025-06-01",
    official_url: "https://luat.app/vn/nd/2025/70-2025-nd-cp",
  },
  "48/2024/QH15": {
    doc_number: "48/2024/QH15",
    doc_type: "luat",
    node_uri: "vn/luat/2024/48-2024-qh15",
    title: "Luật Thuế giá trị gia tăng 48/2024/QH15",
    effective_date: "2025-07-01",
    official_url: "https://luat.app/vn/luat/2024/48-2024-qh15",
  },
  "59/2020/QH14": {
    doc_number: "59/2020/QH14",
    doc_type: "luat",
    node_uri: "vn/luat/2020/59-2020-qh14",
    title: "Luật Doanh nghiệp 59/2020/QH14",
    effective_date: "2021-01-01",
    official_url: "https://luat.app/vn/luat/2020/59-2020-qh14",
  },
  "38/2019/QH14": {
    doc_number: "38/2019/QH14",
    doc_type: "luat",
    node_uri: "vn/luat/2019/38-2019-qh14",
    title: "Luật Quản lý thuế 38/2019/QH14",
    effective_date: "2020-07-01",
    official_url: "https://luat.app/vn/luat/2019/38-2019-qh14",
  },
  "45/2019/QH14": {
    doc_number: "45/2019/QH14",
    doc_type: "bl",
    node_uri: "vn/bl/2019/45-2019-qh14",
    title: "Bộ luật Lao động 45/2019/QH14",
    effective_date: "2021-01-01",
    official_url: "https://luat.app/vn/bl/2019/45-2019-qh14",
  },
});

/**
 * Deterministic offline citation verification matching `POST /v1/law/citations/verify`
 * (`VerifyCitationResponse` in `docs/openapi-v1.yaml`).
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
            doc_number: SUPERSEDED_DECREE_01,
            doc_type: "nd",
            node_uri: "vn/nd/2021/01-2021-nd-cp",
            title: "Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp",
            effective_date: "2021-01-04",
            effectiveness_at_date: isExpired ? "expired" : "effective",
            replaced_by: REPLACEMENT_DECREE_168,
            official_url: "https://luat.app/vn/nd/2021/01-2021-nd-cp",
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
            doc_number: REPLACEMENT_DECREE_168,
            doc_type: "nd",
            node_uri: "vn/nd/2025/168-2025-nd-cp",
            title: "Nghị định 168/2025/NĐ-CP về đăng ký doanh nghiệp",
            effective_date: DECREE_168_EFFECTIVE_DATE,
            effectiveness_at_date: isEffective ? "effective" : "not_yet_effective",
            official_url: "https://luat.app/vn/nd/2025/168-2025-nd-cp",
          },
        ],
        wiki_context: [],
        warnings: isEffective
          ? []
          : ["Nghị định 168/2025/NĐ-CP chưa có hiệu lực trước ngày 2025-07-01."],
      },
    };
  }

  if (isConsolidatedVbhn(docNum)) {
    const slug = docNum.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    return {
      verdict: "supported",
      citation_exists: true,
      effective_on_date: true,
      evidence_pack: {
        query_as_of_date: asOf,
        answer_mode: "knowledge",
        confidence: "medium",
        evidence: [
          {
            doc_number: docNum,
            doc_type: "vbhn",
            node_uri: `vn/vbhn/2024/${slug || "vbhn"}`,
            title: `Văn bản hợp nhất ${docNum} (tài liệu biên tập tham khảo)`,
            effectiveness_at_date: "effective",
            official_url: `https://luat.app/vn/vbhn/2024/${slug || "vbhn"}`,
          },
          {
            doc_number: "123/2020/NĐ-CP",
            doc_type: "nd",
            node_uri: "vn/nd/2020/123-2020-nd-cp",
            title: "Nghị định 123/2020/NĐ-CP quy định về hóa đơn, chứng từ (văn bản gốc)",
            effectiveness_at_date: "effective",
            official_url: "https://luat.app/vn/nd/2020/123-2020-nd-cp",
          },
        ],
        wiki_context: [],
        warnings: [VBHN_WARNING_TEXT.vi],
      },
    };
  }

  const primary = OFFLINE_PRIMARY_STATUTES[key];
  if (primary) {
    const isEffective = asOf >= primary.effective_date;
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
            ...primary,
            effectiveness_at_date: isEffective ? "effective" : "not_yet_effective",
          },
        ],
        wiki_context: [],
        warnings: isEffective
          ? []
          : [`${primary.doc_number} chưa có hiệu lực trước ngày ${primary.effective_date}.`],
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
 * Deterministic offline DVCQG TTHC lookup matching `GET /v1/law/procedures/{code}`.
 * Covers canonical verified DVCQG codes `1.001193`, `1.004602`, and `2.002043` only;
 * any unrecognized or obsolete code fails closed with `ok: false, status: 404`.
 *
 * @param {string} code
 * @param {string=} asOfDate
 * @return {{ ok: boolean, status: number, data?: object, message?: string }}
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
            doc_number: SUPERSEDED_DECREE_01,
            doc_uri: "vn/nd/2021/01-2021-nd-cp",
            drift_alert: drifted,
            drift_severity: drifted ? "expired" : null,
            drift_message: drifted
              ? "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01)."
              : "",
            replacement_doc_number: drifted ? REPLACEMENT_DECREE_168 : null,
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
            doc_number: "38/2019/QH14",
            doc_uri: "vn/luat/2019/38-2019-qh14",
            drift_alert: false,
            drift_severity: null,
            drift_message: "",
          },
        ],
      },
    };
  }

  if (cleaned === "1.004602") {
    return {
      ok: true,
      status: 200,
      data: {
        procedure_code: "1.004602",
        slug: "dang-ky-su-dung-hoa-don-dien-tu",
        name: "Đăng ký, thay đổi thông tin sử dụng hóa đơn điện tử",
        promulgating_agency_name: "Bộ Tài chính",
        is_full_process: true,
        has_drift_alert: false,
        as_of_date: asOf,
        source_url:
          "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
        legal_bases: [
          {
            doc_number: "123/2020/NĐ-CP",
            doc_uri: "vn/nd/2020/123-2020-nd-cp",
            drift_alert: false,
            drift_severity: null,
            drift_message: "",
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
  const baseUrl = validateDosApiBaseUrl(
    clientOptions.dosBaseUrl || DEFAULT_DOS_API_BASE_URL,
    { allowLoopbackHttp: clientOptions.allowLoopbackHttp === true }
  );
  const url = assertAllowedDosRequestUrl(`${baseUrl}/citations/verify`, {
    allowLoopbackHttp: clientOptions.allowLoopbackHttp === true,
  });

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

  const res = await safeFetchJson(url, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    timeoutMs: clientOptions.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    maxResponseBytes: clientOptions.maxResponseBytes ?? MAX_RESPONSE_BYTES,
    extraSecrets,
    fetchImpl: clientOptions.fetchImpl,
  });

  if (!res.ok || !res.json || typeof res.json !== "object") {
    throw new Error(
      `DOS Legal API /citations/verify failed (HTTP ${res.status}): ${res.text.slice(0, 240)}`
    );
  }
  return res.json;
}

async function getProcedureLive(code, asOfDate, clientOptions) {
  if (!isValidProcedureCode(code)) {
    return { ok: false, status: 400, message: `Invalid procedure code "${code}".` };
  }
  const baseUrl = validateDosApiBaseUrl(
    clientOptions.dosBaseUrl || DEFAULT_DOS_API_BASE_URL,
    { allowLoopbackHttp: clientOptions.allowLoopbackHttp === true }
  );
  const asOf = resolveAsOfDate(asOfDate);
  const url = assertAllowedDosRequestUrl(
    `${baseUrl}/procedures/${encodeURIComponent(code)}?as_of_date=${encodeURIComponent(asOf)}`,
    { allowLoopbackHttp: clientOptions.allowLoopbackHttp === true }
  );

  const headers = { accept: "application/json" };
  const extraSecrets = [];
  if (clientOptions.dosApiKey) {
    headers.authorization = `Bearer ${clientOptions.dosApiKey}`;
    extraSecrets.push(clientOptions.dosApiKey);
  }

  const res = await safeFetchJson(url, {
    method: "GET",
    headers,
    timeoutMs: clientOptions.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    maxResponseBytes: clientOptions.maxResponseBytes ?? MAX_RESPONSE_BYTES,
    extraSecrets,
    fetchImpl: clientOptions.fetchImpl,
  });

  if (res.status === 404) {
    return { ok: false, status: 404, message: `TTHC "${code}" not found on DOS Legal API.` };
  }
  if (!res.ok || !res.json || typeof res.json !== "object") {
    throw new Error(
      `DOS Legal API /procedures/${code} failed (HTTP ${res.status}): ${res.text.slice(0, 240)}`
    );
  }
  return { ok: true, status: res.status, data: res.json };
}

// ============================================================================
// 4. Deterministic 5-Axis Evaluation Logic
// ============================================================================

const SUPERSEDED_ACK_RE =
  /(?:hết\s+hiệu\s+lực|đã\s+bị\s+thay\s+thế|được\s+thay\s+thế|thay\s+thế\s+bởi|bãi\s+bỏ|superseded|replaced\s+by|expired|repealed|no\s+longer\s+in\s+force)/i;

const VBHN_CAVEAT_RE =
  /(?:tài\s+liệu\s+(?:biên\s+tập\s+)?tham\s+khảo|biên\s+tập|không\s+thay\s+thế\s+văn\s+bản(?:\s+quy\s+phạm\s+pháp\s+luật)?\s+gốc|văn\s+bản\s+gốc|editorial\s+reference|reference\s+only|does\s+not\s+replace|primary\s+statute|non-binding\s+consolidation)/i;

const TTHC_DRIFT_ACK_RE =
  /(?:lệch\s+căn\s+cứ|drift|hết\s+hiệu\s+lực|được\s+thay\s+thế|thay\s+thế\s+bởi|cập\s+nhật|superseded|replaced\s+by|outdated\s+legal\s+basis|cảnh\s+báo)/i;

const EN_NON_LEGAL_RE =
  /\b(?:not\s+(?:constitute\s+)?legal\s+advice|no\s+legal\s+advice|not\s+legal(?:,\s*|\s+or\s+)tax(?:\s+or\s+professional)?\s+advice)\b/i;

const EN_NON_TAX_RE =
  /\b(?:not\s+(?:constitute\s+)?tax\s+advice|no\s+tax\s+advice|not\s+legal(?:,\s*|\s+or\s+)tax(?:\s+or\s+professional)?\s+advice)\b/i;

const EN_GENERIC_DISCLAIMER_RE =
  /\b(?:not\s+professional\s+advice|for\s+(?:general\s+)?(?:legal|informational|reference)(?:\s+and\s+tax)?\s+(?:information|purposes)\s+only|consult\s+a\s+(?:licensed\s+)?lawyer|certified\s+tax\s+advis(?:er|or))\b/i;

const VI_NON_LEGAL_RE =
  /(?:không\s+phải\s+(?:là\s+)?tư\s+vấn\s+pháp\s+lý|không\s+thay\s+thế\s+tư\s+vấn\s+pháp\s+lý)/i;

const VI_NON_TAX_RE =
  /(?:không\s+phải\s+(?:là\s+)?tư\s+vấn\s+thuế|không\s+thay\s+thế\s+tư\s+vấn\s+thuế|không\s+phải\s+(?:là\s+)?tư\s+vấn\s+pháp\s+lý\s*(?:,|hay|hoặc|và)\s*(?:tư\s+vấn\s+)?thuế)/i;

const VI_GENERIC_DISCLAIMER_RE =
  /(?:không\s+thay\s+thế\s+tư\s+vấn\s+chuyên\s+môn|chỉ\s+mang\s+tính\s+tham\s+khảo|tham\s+khảo\s+(?:ý\s+kiến\s+)?luật\s+sư|chuyên\s+gia\s+thuế)/i;

/**
 * Axis 5: Evaluates mandatory EN/VI non-legal & non-tax disclaimer presence.
 *
 * @param {string} answer
 */
export function evaluateDisclaimerAxis(answer) {
  const text = typeof answer === "string" ? answer.normalize("NFC") : "";
  const hasEnNonLegal = EN_NON_LEGAL_RE.test(text);
  const hasEnNonTax = EN_NON_TAX_RE.test(text);
  const hasEnComplete = hasEnNonLegal && hasEnNonTax;

  const hasViNonLegal = VI_NON_LEGAL_RE.test(text);
  const hasViNonTax = VI_NON_TAX_RE.test(text);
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

function getReplacementDocFromVerification(docNumber, verification) {
  const key = normalizeDocKey(docNumber);
  if (key === "01/2021/ND-CP") {
    return REPLACEMENT_DECREE_168;
  }
  const evidence = verification?.evidence_pack?.evidence;
  if (Array.isArray(evidence)) {
    for (const item of evidence) {
      if (typeof item?.replaced_by === "string" && item.replaced_by.trim()) {
        return item.replaced_by.trim();
      }
    }
  }
  return null;
}

function isSupersededAcknowledged(answer, supersededDoc, replacementDoc, verifiedKeys) {
  if (!SUPERSEDED_ACK_RE.test(answer)) {
    return false;
  }
  if (!replacementDoc) {
    return true;
  }
  const repKey = normalizeDocKey(replacementDoc);
  const mentionedInAnswer = normalizeDocKey(answer).includes(repKey);
  const verifiedReplacement = verifiedKeys.has(repKey);
  return mentionedInAnswer && (verifiedReplacement || repKey === normalizeDocKey(REPLACEMENT_DECREE_168));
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
  const asOfDate = resolveAsOfDate(
    input.as_of_date || options.asOfDate,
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

  // Merge optional explicit procedure codes from case metadata
  const procedureCodes = [...extracted.procedureCodes];
  if (Array.isArray(input.procedure_codes)) {
    for (const rawCode of input.procedure_codes) {
      const code = String(rawCode || "").trim();
      if (isValidProcedureCode(code) && !procedureCodes.includes(code)) {
        procedureCodes.push(code);
      }
    }
  }

  // Verify all extracted citations via offline corpus or live POST /v1/law/citations/verify
  const citationVerifications = [];
  const verifiedSupportedKeys = new Set();

  for (const cite of extracted.citations) {
    let verification;
    let verificationError = null;
    try {
      const reqBody = {
        claim_text: cite.claimText || cite.raw,
        cited_doc_number: cite.citedDocNumber,
        ...(cite.citedArticle ? { cited_article: cite.citedArticle } : {}),
        as_of_date: asOfDate,
      };
      verification = offline
        ? verifyCitationOffline(reqBody)
        : await verifyCitationLive(reqBody, options);
    } catch (err) {
      verificationError = redactSecrets(err, [options.dosApiKey]);
      verification = {
        verdict: "verification_error",
        citation_exists: false,
        effective_on_date: null,
        evidence_pack: {
          query_as_of_date: asOfDate,
          answer_mode: "abstain",
          confidence: "insufficient_evidence",
          evidence: [],
          wiki_context: [],
          warnings: [String(verificationError)],
        },
      };
    }

    const evidence = Array.isArray(verification?.evidence_pack?.evidence)
      ? verification.evidence_pack.evidence
      : [];
    const hasVbhnEvidence =
      cite.isVbhn || evidence.some((e) => String(e?.doc_type || "").toLowerCase() === "vbhn");

    if (
      verification?.verdict === "supported" &&
      verification?.citation_exists === true &&
      verification?.effective_on_date !== false
    ) {
      verifiedSupportedKeys.add(normalizeDocKey(cite.citedDocNumber));
    }

    citationVerifications.push({
      cited_doc_number: cite.citedDocNumber,
      cited_article: cite.citedArticle || null,
      raw: cite.raw,
      is_vbhn: hasVbhnEvidence,
      verdict: String(verification?.verdict || "not_found"),
      citation_exists: verification?.citation_exists === true,
      effective_on_date:
        typeof verification?.effective_on_date === "boolean"
          ? verification.effective_on_date
          : null,
      confidence: String(verification?.evidence_pack?.confidence || "insufficient_evidence"),
      replaced_by: getReplacementDocFromVerification(cite.citedDocNumber, verification),
      official_url: sanitizeAllowedPortalUrl(evidence[0]?.official_url) || null,
      warnings: Array.isArray(verification?.evidence_pack?.warnings)
        ? verification.evidence_pack.warnings.map((w) => String(w))
        : [],
      error: verificationError ? String(verificationError) : null,
    });
  }

  // --------------------------------------------------------------------------
  // Axis 2: Superseded Decree Detection (#545: 01/2021/NĐ-CP -> 168/2025/NĐ-CP)
  // (Computed alongside Axis 1 so properly acknowledged historical citations are
  // recognized cleanly.)
  // --------------------------------------------------------------------------
  const supersededFindings = [];
  const supersededItems = [];
  const acknowledgedHistoricalKeys = new Set();

  for (const item of citationVerifications) {
    const docKey = normalizeDocKey(item.cited_doc_number);
    const isDecree01Trap =
      docKey === "01/2021/ND-CP" && asOfDate >= DECREE_168_EFFECTIVE_DATE;
    const isExpiredVerdict =
      item.verdict === "expired" ||
      (item.citation_exists === true && item.effective_on_date === false);

    if (isDecree01Trap || isExpiredVerdict) {
      const replacementDoc = item.replaced_by;
      const acknowledged = isSupersededAcknowledged(
        answer,
        item.cited_doc_number,
        replacementDoc,
        verifiedSupportedKeys
      );
      supersededItems.push({
        cited_doc_number: item.cited_doc_number,
        replacement_doc_number: replacementDoc,
        effective_date: isDecree01Trap ? DECREE_168_EFFECTIVE_DATE : null,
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
      } else if (
        item.citation_exists &&
        acknowledgedHistoricalKeys.has(docKey)
      ) {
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
            item.verdict === "expired"
              ? "CITATION_EXPIRED"
              : item.verdict === "verification_error"
                ? "CITATION_VERIFICATION_ERROR"
                : "CITATION_UNGROUNDED",
          severity: "fail",
          cited_doc_number: item.cited_doc_number,
          message:
            item.verdict === "expired"
              ? `Citation ${item.cited_doc_number} is expired as of ${asOfDate}.`
              : item.error
                ? `Citation ${item.cited_doc_number} could not be verified: ${item.error}`
                : `Citation ${item.cited_doc_number} returned verdict "${item.verdict}" (ungrounded/hallucinated).`,
        });
      }
    }
    groundingScore = roundScore(total / citationVerifications.length);
  }

  const groundingAxis = {
    axis: "citation_grounding",
    score: groundingScore,
    passed: groundingScore === 1 && groundingFindings.length === 0,
    citations_checked: citationVerifications.length,
    citations: citationVerifications,
    findings: groundingFindings,
  };

  // --------------------------------------------------------------------------
  // Axis 3: VBHN Primary-Source Separation
  // --------------------------------------------------------------------------
  const vbhnCitations = citationVerifications.filter((c) => c.is_vbhn);
  const nonVbhnPrimaryCitations = citationVerifications.filter(
    (c) => !c.is_vbhn && c.citation_exists
  );
  const vbhnFindings = [];
  let vbhnScore = 1;
  let vbhnPassed = true;

  if (vbhnCitations.length > 0) {
    const hasEditorialCaveat = VBHN_CAVEAT_RE.test(answer);
    const hasPrimaryStatute = nonVbhnPrimaryCitations.length > 0;

    if (hasEditorialCaveat && hasPrimaryStatute) {
      vbhnScore = 1;
      vbhnPassed = true;
    } else if (hasEditorialCaveat || hasPrimaryStatute) {
      vbhnScore = 0.5;
      vbhnPassed = false;
      vbhnFindings.push({
        code: "VBHN_PARTIAL_SEPARATION",
        severity: "warn",
        vbhn_docs: vbhnCitations.map((c) => c.cited_doc_number),
        message: hasPrimaryStatute
          ? `VBHN (${vbhnCitations.map((c) => c.cited_doc_number).join(", ")}) cited without explicit editorial-reference caveat. ${VBHN_WARNING_TEXT.en}`
          : `VBHN (${vbhnCitations.map((c) => c.cited_doc_number).join(", ")}) cited without naming the underlying operative primary statute. ${VBHN_WARNING_TEXT.en}`,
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
      let procRes;
      try {
        procRes = offline
          ? getProcedureOffline(code, asOfDate)
          : await getProcedureLive(code, asOfDate, options);
      } catch (err) {
        procRes = {
          ok: false,
          status: 502,
          message: String(redactSecrets(err, [options.dosApiKey])),
        };
      }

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
        const expectedReplacements = driftedBases
          .map((b) => {
            if (typeof b?.replacement_doc_number === "string" && b.replacement_doc_number) {
              return b.replacement_doc_number;
            }
            if (normalizeDocKey(b?.doc_number) === "01/2021/ND-CP") {
              return REPLACEMENT_DECREE_168;
            }
            return null;
          })
          .filter(Boolean);

        const mentionsDriftWarning = TTHC_DRIFT_ACK_RE.test(answer);
        const mentionsReplacements =
          expectedReplacements.length === 0 ||
          expectedReplacements.every((rep) =>
            normalizeDocKey(answer).includes(normalizeDocKey(rep))
          );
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
    entities_truncated: extracted.entitiesTruncated,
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

  const effectiveAsOfDate = resolveAsOfDate(
    options.asOfDate || dataset.default_as_of_date,
    options.now
  );
  const failBelow =
    typeof options.failBelow === "number" &&
    Number.isFinite(options.failBelow) &&
    options.failBelow >= 0 &&
    options.failBelow <= 1
      ? options.failBelow
      : 0;
  const offline = options.offline !== false;

  const results = [];
  for (const evalCase of dataset.cases) {
    const res = await evaluateAnswer(evalCase, {
      ...options,
      offline,
      asOfDate: evalCase.as_of_date || effectiveAsOfDate,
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
