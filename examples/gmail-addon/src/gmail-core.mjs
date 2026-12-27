/**
 * Pure-JS testable core for the DOS.AI Vietnamese Law Gmail Workspace Add-on
 * (`examples/gmail-addon/src/gmail-core.mjs`).
 *
 * Provides:
 *   - ReDoS-safe entity extraction from email subject/sender/plain-text body
 *     (10/13-digit Vietnamese MSTs, `vn/...` ELI/AKN URIs, Vietnamese statutory
 *     citations & VBHN refs, DVCQG TTHC codes, and HS codes)
 *   - Fail-closed `HOLD`/`WARN`/`ALLOW` vendor risk, citation/VBHN, TTHC drift,
 *     and HS tariff evaluators
 *   - `#545` Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` (effective `2025-07-01`)
 *     offline fixtures with `Asia/Ho_Chi_Minh` default date
 *   - Strict HTTPS + `redirect: "manual"` fail-closed HTTP client
 *   - Pure structured CardService card-model builder + renderer (zero `innerHTML`,
 *     zero HTML injection)
 *
 * Zero external runtime dependencies — Node.js 22+ built-ins only.
 *
 * @license Apache-2.0
 */

import crypto from "node:crypto";
import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_API_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  MAX_EMAIL_INPUT_CHARS,
  MAX_EXTRACTED_ITEMS,
  MAX_RESPONSE_BYTES,
  MAX_SENDER_CHARS,
  MAX_SUBJECT_CHARS,
  USER_AGENT,
  VBHN_WARNING_TEXT,
  assertAllowedApiRequestUrl,
  escapeCardText,
  formatHsCode,
  formatVietnamTodayIsoDate,
  isConsolidatedVbhn,
  isValidCanonicalUri,
  isValidIsoDate,
  normalizeHsCode,
  normalizeHsRegime,
  normalizeProcedureCode,
  normalizeTaxCode,
  redactSecrets,
  sanitizeAllowedExternalUrl,
  sanitizeDvcqgUrl,
  validateApiBaseUrl,
} from "./security.mjs";

export const DECREE_168_EFFECTIVE_DATE = "2025-07-01";
export const DECREE_123_2020_EFFECTIVE_DATE = "2022-07-01";
export const DECREE_70_2025_EFFECTIVE_DATE = "2025-06-01";
export const DECREE_254_2026_EFFECTIVE_DATE = "2026-07-01";

const PROCEDURE_DRIFT_SEVERITY_LABELS = Object.freeze({
  expired: { vi: "Hết hiệu lực", en: "Expired" },
  partially_repealed: { vi: "Bãi bỏ một phần", en: "Partially Repealed" },
  amended: { vi: "Đã sửa đổi", en: "Amended" },
  not_yet_effective: { vi: "Chưa có hiệu lực", en: "Not Yet Effective" },
});

const VERDICT_RANK = Object.freeze({
  NONE: 0,
  ALLOW: 1,
  WARN: 2,
  HOLD: 3,
});

// ============================================================================
// 1. ReDoS-Safe Email Entity Extraction
// ============================================================================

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

/**
 * Extracts Vietnamese MST tax codes (10-digit & 13-digit `XXXXXXXXXX-XXX`),
 * canonical ELI/AKN URIs (`vn/...`), Vietnamese decree/law citations (with VBHN detection),
 * DVCQG TTHC procedure codes (`1.001193`, `1.004602`, `2.002043`, ...), and HS codes
 * (`8517.13.00`, ...) from an email's subject, sender, and plain-text body.
 *
 * Strictly enforces input length caps and linear-time regexes (ReDoS-safe).
 *
 * @param {{ subject?: string, sender?: string, body?: string }} email
 * @param {{ maxBodyChars?: number, maxItems?: number }=} options
 * @return {{
 *   taxCodes: string[],
 *   canonicalUris: string[],
 *   citations: Array<{ raw: string, claimText: string, citedDocNumber: string, citedArticle: string, isVbhn: boolean }>,
 *   procedureCodes: string[],
 *   hsCodes: Array<{ code: string, formatted: string }>,
 *   truncated: boolean,
 *   entitiesTruncated: boolean,
 *   stats: { inputChars: number, scannedChars: number }
 * }}
 */
export function extractEmailEntities(email, options = {}) {
  const input = email && typeof email === "object" ? email : {};
  const maxBodyChars = Math.min(
    Math.max(Number(options.maxBodyChars) || MAX_EMAIL_INPUT_CHARS, 100),
    MAX_EMAIL_INPUT_CHARS
  );
  const maxItems = Math.min(
    Math.max(Number(options.maxItems) || MAX_EXTRACTED_ITEMS, 1),
    MAX_EXTRACTED_ITEMS
  );

  const rawSubject = typeof input.subject === "string" ? input.subject.normalize("NFC") : "";
  const rawSender = typeof input.sender === "string" ? input.sender.normalize("NFC") : "";
  const rawBody = typeof input.body === "string" ? input.body.normalize("NFC") : "";

  const subjectTruncated = rawSubject.length > MAX_SUBJECT_CHARS;
  const senderTruncated = rawSender.length > MAX_SENDER_CHARS;
  const bodyTruncated = rawBody.length > maxBodyChars;
  const truncated = subjectTruncated || senderTruncated || bodyTruncated;

  const subject = subjectTruncated ? rawSubject.slice(0, MAX_SUBJECT_CHARS) : rawSubject;
  const sender = senderTruncated ? rawSender.slice(0, MAX_SENDER_CHARS) : rawSender;
  const body = bodyTruncated ? rawBody.slice(0, maxBodyChars) : rawBody;

  const combined = [subject, sender, body].filter(Boolean).join("\n");
  let entitiesTruncated = false;

  // 1. Vietnamese MST tax codes (10-digit labeled + 13-digit branch XXXXXXXXXX-XXX)
  const taxCodes = [];
  const seenTaxCodes = new Set();
  const pushTaxCode = (candidate) => {
    const norm = normalizeTaxCode(candidate);
    if (!norm.ok || seenTaxCodes.has(norm.value)) return;
    if (taxCodes.length >= maxItems) {
      entitiesTruncated = true;
      return;
    }
    seenTaxCodes.add(norm.value);
    taxCodes.push(norm.value);
  };

  // 1a. Labeled MST (10-digit or 13-digit), strictly bounded linear-time pattern (no adjacent unbounded \s*)
  const labeledMstRe =
    /(?:^|[\s([,;:|])(?:MST|M[ãa][ \t]{1,4}s[ốo][ \t]{1,4}thu[ếe]|Tax(?:[ \t]{1,4}(?:ID|Code|No\.?))|VAT(?:[ \t]{1,4}(?:ID|No\.?))|TIN)(?:[ \t]{1,4}(?:bên[ \t]{1,4}(?:bán|mua)|NCC|nhà[ \t]{1,4}cung[ \t]{1,4}cấp|DN|doanh[ \t]{1,4}nghiệp))?[ \t]{0,8}(?:[:#-][ \t]{0,8})?(\d{10}(?:-\d{3})?)(?!\d)/gi;
  let m;
  while ((m = labeledMstRe.exec(combined)) !== null) {
    pushTaxCode(m[1]);
  }

  // 1b. Standalone 13-digit Vietnamese branch MST (`XXXXXXXXXX-XXX`)
  const branchMstRe = /(?<!\d)(\d{10}-\d{3})(?![\d-])/g;
  while ((m = branchMstRe.exec(combined)) !== null) {
    pushTaxCode(m[1]);
  }

  // 2. Canonical ELI/AKN URIs (`vn/{doc_type}/{year}/{slug}`)
  const canonicalUris = [];
  const seenUris = new Set();
  const uriRe = /\b(vn\/[a-z0-9-]+\/\d{4}\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)*)\b/gi;
  while ((m = uriRe.exec(combined)) !== null) {
    const candidate = m[1].toLowerCase();
    if (!seenUris.has(candidate) && isValidCanonicalUri(candidate)) {
      if (canonicalUris.length >= maxItems) {
        entitiesTruncated = true;
        continue;
      }
      seenUris.add(candidate);
      canonicalUris.push(candidate);
    }
  }

  // 3. Vietnamese Statutory Citations (Decrees, Laws, Circulars, VBHN)
  const citations = [];
  const seenCitations = new Set();
  const docNumRe =
    /(?<!\d)(\d{1,5}\/\d{4}\/(?:QH\d{1,2}|N[ĐD]-CP|TT-[A-ZĐ0-9-]{2,24}|TTLT-[A-ZĐ0-9-]{2,36}|Q[ĐD]-[A-ZĐ0-9-]{2,24}|NQ-[A-ZĐ0-9-]{2,24}|PL-[A-ZĐ0-9-]{2,24}|CT-[A-ZĐ0-9-]{2,24}|VBHN-[A-ZĐ0-9-]{2,24}|UBTVQH\d{1,2}|L-CTN)|\d{1,5}\/(?:VBHN|Q[ĐD]|CT|NQ)-[A-ZĐ0-9-]{2,24})(?![A-Za-z0-9ĐđÀ-ỹ-])/gi;
  const leadingArticleRe =
    /(?:Điểm\s+[a-zđ]\s+)?(?:Khoản\s+\d{1,3}[a-z]?\s+)?Điều\s+\d{1,4}[a-z]?/i;

  while ((m = docNumRe.exec(combined)) !== null) {
    const citedDocNumber = m[1];
    const docStart = m.index;
    const docEnd = m.index + m[0].length;
    const beforeWindow = combined.slice(Math.max(0, docStart - 90), docStart);
    const afterWindow = combined.slice(docEnd, Math.min(combined.length, docEnd + 50));

    let citedArticle = "";
    const lastSentenceBreak = Math.max(
      beforeWindow.lastIndexOf("\n"),
      beforeWindow.lastIndexOf(";"),
      beforeWindow.lastIndexOf(".")
    );
    const localBefore = lastSentenceBreak >= 0 ? beforeWindow.slice(lastSentenceBreak + 1) : beforeWindow;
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

    const claimText = extractEnclosingClause(combined, docStart, docEnd, 600);
    const key = `${citedDocNumber.toLowerCase()}|${citedArticle.toLowerCase()}`;
    if (!seenCitations.has(key)) {
      if (citations.length >= maxItems) {
        entitiesTruncated = true;
        continue;
      }
      seenCitations.add(key);
      citations.push({
        raw: citedArticle ? `${citedArticle} ${citedDocNumber}` : citedDocNumber,
        claimText,
        citedDocNumber,
        citedArticle,
        isVbhn: isConsolidatedVbhn(citedDocNumber),
      });
    }
  }

  // 4. DVCQG TTHC Procedure Codes (`1.001193`, `1.004602`, `2.002043`, `2.002043.H26`)
  const procedureCodes = [];
  const seenProcs = new Set();
  const procRe = /\b([1-9]\.\d{6}(?:\.[A-Z0-9]{1,8})*)\b/g;
  while ((m = procRe.exec(combined)) !== null) {
    const code = m[1];
    if (!seenProcs.has(code)) {
      if (procedureCodes.length >= maxItems) {
        entitiesTruncated = true;
        continue;
      }
      seenProcs.add(code);
      procedureCodes.push(code);
    }
  }

  // 5. Vietnam HS Codes (e.g., `8517.13.00`, `0901.21.10`, or labeled `HS code: 85171300`)
  const hsCodes = [];
  const seenHs = new Set();
  const pushHs = (raw) => {
    const norm = normalizeHsCode(raw);
    if (!norm.ok || seenHs.has(norm.value)) return;
    if (hsCodes.length >= maxItems) {
      entitiesTruncated = true;
      return;
    }
    seenHs.add(norm.value);
    hsCodes.push({ code: norm.value, formatted: norm.formatted });
  };

  // 5a. Grouped 6- or 8-digit HS codes (`XXXX.XX` or `XXXX.XX.XX`)
  const groupedHsRe = /(?<![\d.])(\d{4}\.\d{2}(?:\.\d{2})?)(?![\d.])/g;
  while ((m = groupedHsRe.exec(combined)) !== null) {
    pushHs(m[1]);
  }

  // 5b. Labeled 4/6/8-digit HS codes (`HS: 85171300`, `HS code 8517.13.00`, `Mã HS: 09012110`)
  // Bounded whitespace quantifiers eliminate cubic O(n^3) ReDoS backtracking on long whitespace runs.
  const labeledHsRe =
    /(?:^|[\s([,;:|])(?:M[ãa][ \t]{1,4}HS|HS(?:[ \t]{1,4}(?:code|tariff))?)[ \t]{0,8}(?:[:#-][ \t]{0,8})?(\d{4}(?:\.?\d{2}){0,2})(?!\d)/gi;
  while ((m = labeledHsRe.exec(combined)) !== null) {
    pushHs(m[1]);
  }

  return {
    taxCodes,
    canonicalUris,
    citations,
    procedureCodes,
    hsCodes,
    truncated,
    entitiesTruncated,
    stats: {
      inputChars: rawSubject.length + rawSender.length + rawBody.length,
      scannedChars: combined.length,
    },
  };
}

// ============================================================================
// 2. Fail-Closed Classifiers & VBHN Primary-Source Separation
// ============================================================================

/**
 * Separates operative primary statutes from non-operative VBHN consolidated texts.
 *
 * @param {unknown[]} evidenceItems
 * @return {{ operative: Object[], consolidatedVbhn: Object[] }}
 */
export function partitionOperativeAndVbhn(evidenceItems) {
  const operative = [];
  const consolidatedVbhn = [];
  const list = Array.isArray(evidenceItems) ? evidenceItems : [];
  for (const rawItem of list) {
    const item = rawItem && typeof rawItem === "object" ? rawItem : {};
    const docNum = String(item.doc_number || item.node_uri || item.canonical_uri || item.uri || "");
    const docType = String(item.doc_type || "").toLowerCase();
    if (docType === "vbhn" || isConsolidatedVbhn(docNum)) {
      consolidatedVbhn.push(item);
    } else {
      operative.push(item);
    }
  }
  return { operative, consolidatedVbhn };
}

/**
 * Fail-closed Vietnamese MST vendor risk classifier for `POST /v1/law/risk/lookup`.
 *
 * @param {unknown} payload
 * @return {Object}
 */
export function classifyVendorRisk(payload) {
  if (!payload || typeof payload !== "object") {
    return {
      decision: "HOLD",
      badge: "HOLD",
      severity: "danger",
      risk_level: "CRITICAL",
      block_payment: true,
      overall_status: "invalid_response",
      tax_code: "",
      official_name: "",
      tax_status_verbatim: "",
      confirmed_signals: [],
      upcoming_notices: [],
      official_deep_links: {},
      coverage_disclaimers: [],
      reason: "invalid_or_missing_risk_payload",
    };
  }

  const taxCode = typeof payload.tax_code === "string" ? payload.tax_code : "";
  const overallStatus = typeof payload.overall_status === "string" ? payload.overall_status.trim() : "";
  const profile = payload.entity_profile && typeof payload.entity_profile === "object"
    ? payload.entity_profile
    : {};
  const confirmedSignals = (Array.isArray(payload.confirmed_signals) ? payload.confirmed_signals : []).map(
    (sig) => ({
      notice_type: String(sig?.notice_type || "signal"),
      notice_number: String(sig?.notice_number || ""),
      notice_date: String(sig?.notice_date || ""),
      issuing_authority: String(sig?.issuing_authority || ""),
      status_summary_verbatim: String(sig?.status_summary_verbatim || ""),
      is_active: sig?.is_active !== false,
      source_url: sanitizeAllowedExternalUrl(sig?.source_url, { allowGovVn: true }),
    })
  );
  const upcomingNotices = Array.isArray(payload.upcoming_notices) ? payload.upcoming_notices : [];

  const sanitizedDeepLinks = {};
  if (payload.official_deep_links && typeof payload.official_deep_links === "object") {
    for (const [k, v] of Object.entries(payload.official_deep_links)) {
      const safe = sanitizeAllowedExternalUrl(v, { allowGovVn: true });
      if (safe) {
        sanitizedDeepLinks[k] = safe;
      }
    }
  }

  const coverageDisclaimers = Array.isArray(payload.coverage_disclaimers)
    ? payload.coverage_disclaimers.map((d) => String(d)).filter(Boolean)
    : [];

  let decision = "HOLD";
  let badge = "HOLD";
  let severity = "danger";
  let riskLevel = "CRITICAL";
  let blockPayment = true;
  let reason = "";

  if (overallStatus === "adverse_bulletin_recorded" || overallStatus === "not_found") {
    decision = "HOLD";
    badge = "HOLD";
    severity = "danger";
    riskLevel = "CRITICAL";
    blockPayment = true;
    reason = overallStatus;
  } else if (overallStatus === "tax_status_abnormal") {
    decision = "HOLD";
    badge = "HOLD";
    severity = "danger";
    riskLevel = "HIGH";
    blockPayment = true;
    reason = overallStatus;
  } else if (overallStatus === "status_unverified") {
    decision = "WARN";
    badge = "WARN";
    severity = "warn";
    riskLevel = "HIGH";
    blockPayment = true;
    reason = "status_unverified_manual_check_required";
  } else if (overallStatus === "no_adverse_record") {
    if (confirmedSignals.length > 0) {
      decision = "HOLD";
      badge = "HOLD";
      severity = "danger";
      riskLevel = "HIGH";
      blockPayment = true;
      reason = "confirmed_signals_present";
    } else if (profile.degraded === true || upcomingNotices.length > 0) {
      decision = "WARN";
      badge = "WARN";
      severity = "warn";
      riskLevel = "MEDIUM";
      blockPayment = false;
      reason = profile.degraded === true ? "degraded_provider_verify_directly" : "upcoming_notices_present";
    } else {
      decision = "ALLOW";
      badge = "ALLOW";
      severity = "ok";
      riskLevel = "LOW";
      blockPayment = false;
      reason = "no_adverse_record";
    }
  } else {
    decision = "HOLD";
    badge = "HOLD";
    severity = "danger";
    riskLevel = "CRITICAL";
    blockPayment = true;
    reason = "unrecognized_overall_status";
  }

  return {
    decision,
    badge,
    severity,
    risk_level: riskLevel,
    block_payment: blockPayment,
    overall_status: overallStatus || "unknown",
    tax_code: taxCode,
    official_name: typeof profile.official_name === "string" ? profile.official_name : "",
    tax_status_code: typeof profile.tax_status_code === "string" ? profile.tax_status_code : "",
    tax_status_verbatim: typeof profile.tax_status_verbatim === "string" ? profile.tax_status_verbatim : "",
    degraded: profile.degraded === true,
    confirmed_signals: confirmedSignals,
    upcoming_notices: upcomingNotices,
    official_deep_links: sanitizedDeepLinks,
    coverage_disclaimers: coverageDisclaimers,
    reason,
  };
}

/**
 * Fail-closed citation verification classifier with VBHN primary-source separation.
 *
 * @param {unknown} payload
 * @param {{ isVbhn?: boolean, citedDocNumber?: string, lang?: 'vi' | 'en' }=} options
 * @return {Object}
 */
export function classifyCitationVerification(payload, options = {}) {
  const locale = options.lang === "en" ? "en" : "vi";
  const citedDocNumber = String(options.citedDocNumber || "");

  if (!payload || typeof payload !== "object") {
    return {
      decision: "HOLD",
      badge: "HOLD",
      severity: "danger",
      label: "INVALID",
      verdict: "invalid",
      citation_exists: false,
      effective_on_date: null,
      is_vbhn: Boolean(options.isVbhn),
      vbhn_warning: options.isVbhn ? VBHN_WARNING_TEXT[locale] : "",
      operative_evidence: [],
      vbhn_evidence: [],
      warnings: ["Invalid citation verification payload — fail-closed HOLD."],
    };
  }

  const verdict = typeof payload.verdict === "string" ? payload.verdict.trim().toLowerCase() : "";
  const evidencePack = payload.evidence_pack && typeof payload.evidence_pack === "object"
    ? payload.evidence_pack
    : {};
  const confidence = typeof evidencePack.confidence === "string"
    ? evidencePack.confidence.trim().toLowerCase()
    : "";
  const partitioned = partitionOperativeAndVbhn(evidencePack.evidence);
  const isVbhn =
    options.isVbhn === true ||
    isConsolidatedVbhn(citedDocNumber) ||
    (partitioned.consolidatedVbhn.length > 0 && partitioned.operative.length === 0);

  const packWarnings = Array.isArray(evidencePack.warnings) ? evidencePack.warnings : [];
  const topWarnings = Array.isArray(payload.warnings) ? payload.warnings : [];
  const warnings = [...packWarnings, ...topWarnings].map((w) => String(w)).filter(Boolean);

  let decision = "HOLD";
  let badge = "HOLD";
  let severity = "danger";
  let label = (verdict || "UNVERIFIED").toUpperCase();

  if (payload.citation_exists !== true) {
    decision = "HOLD";
    badge = "HOLD";
    severity = "danger";
    label = "NOT FOUND";
  } else if (payload.effective_on_date === false || verdict === "expired" || verdict === "contradicted") {
    decision = "HOLD";
    badge = "HOLD";
    severity = "danger";
    label = verdict === "expired" ? "EXPIRED" : verdict === "contradicted" ? "CONTRADICTED" : "NOT EFFECTIVE";
  } else if (confidence === "insufficient_evidence") {
    decision = "HOLD";
    badge = "HOLD";
    severity = "danger";
    label = "INSUFFICIENT EVIDENCE";
  } else if (verdict === "supported" && payload.effective_on_date === true) {
    if (isVbhn) {
      decision = "WARN";
      badge = "WARN";
      severity = "warn";
      label = "VBHN REFERENCE ONLY";
    } else {
      decision = "ALLOW";
      badge = "VERIFIED";
      severity = "ok";
      label = "VERIFIED";
    }
  } else if (verdict === "supported" && payload.effective_on_date === null) {
    decision = "WARN";
    badge = "WARN";
    severity = "warn";
    label = "UNVERIFIED DATE";
  } else if (verdict === "partially_supported") {
    decision = "WARN";
    badge = "WARN";
    severity = "warn";
    label = "PARTIALLY SUPPORTED";
  }

  return {
    decision,
    badge,
    severity,
    label,
    verdict: verdict || "not_found",
    citation_exists: payload.citation_exists === true,
    effective_on_date: payload.effective_on_date !== undefined ? payload.effective_on_date : null,
    is_vbhn: isVbhn,
    vbhn_warning: isVbhn ? VBHN_WARNING_TEXT[locale] : "",
    operative_evidence: partitioned.operative,
    vbhn_evidence: partitioned.consolidatedVbhn,
    warnings,
  };
}

/**
 * Fail-closed point-in-time effectiveness classifier for `POST /v1/law/effectiveness`.
 *
 * @param {unknown} payload
 * @param {{ canonicalUri?: string, lang?: 'vi' | 'en' }=} options
 * @return {Object}
 */
export function classifyEffectivenessStatus(payload, options = {}) {
  const locale = options.lang === "en" ? "en" : "vi";
  const canonicalUri = String(options.canonicalUri || "");
  if (!payload || typeof payload !== "object") {
    return {
      decision: "HOLD",
      badge: "HOLD",
      severity: "danger",
      effectiveness_status: "unknown",
      is_vbhn: isConsolidatedVbhn(canonicalUri),
      vbhn_warning: isConsolidatedVbhn(canonicalUri) ? VBHN_WARNING_TEXT[locale] : "",
      replaced_by: "",
      summary: "Invalid effectiveness response — fail-closed HOLD.",
    };
  }

  const effStatus = String(payload.effectiveness_status || "unknown").toLowerCase();
  const resolvedUri = String(payload.uri || canonicalUri || "");
  const isVbhn =
    isConsolidatedVbhn(resolvedUri) ||
    isConsolidatedVbhn(canonicalUri) ||
    isConsolidatedVbhn(payload.doc_number || "");

  // Canonical OpenAPI v1 `CheckEffectivenessResponse` uses `modifying_edges` (`source_node_uri`,
  // `relation_type`, `effective_from`) and `warnings`; fall back to `modifying_documents` if present.
  const edges = Array.isArray(payload.modifying_edges)
    ? payload.modifying_edges
    : Array.isArray(payload.modifying_documents)
      ? payload.modifying_documents
      : [];
  const replacedBy = edges
    .map((e) => {
      const ref = String(e?.source_node_uri || e?.doc_number || e?.target_uri || e?.source_uri || "");
      const rel = e?.relation_type ? `${e.relation_type}: ` : "";
      const effFrom = e?.effective_from ? ` (${e.effective_from})` : "";
      return ref ? `${rel}${ref}${effFrom}` : "";
    })
    .filter(Boolean)
    .join(", ");

  const warnings = Array.isArray(payload.warnings)
    ? payload.warnings.map((w) => String(w)).filter(Boolean)
    : [];
  const summary =
    typeof payload.summary === "string" && payload.summary.trim()
      ? payload.summary.trim()
      : warnings.join(" | ");

  if (effStatus === "expired" || effStatus === "repealed") {
    return {
      decision: "HOLD",
      badge: "HOLD",
      severity: "danger",
      effectiveness_status: effStatus,
      is_vbhn: isVbhn,
      vbhn_warning: isVbhn ? VBHN_WARNING_TEXT[locale] : "",
      replaced_by: replacedBy,
      modifying_edges: edges,
      warnings,
      summary,
    };
  }
  if (effStatus === "amended" || effStatus === "not_yet_effective") {
    return {
      decision: "WARN",
      badge: "WARN",
      severity: "warn",
      effectiveness_status: effStatus,
      is_vbhn: isVbhn,
      vbhn_warning: isVbhn ? VBHN_WARNING_TEXT[locale] : "",
      replaced_by: replacedBy,
      modifying_edges: edges,
      warnings,
      summary,
    };
  }
  if (effStatus === "effective") {
    if (isVbhn) {
      return {
        decision: "WARN",
        badge: "WARN",
        severity: "warn",
        effectiveness_status: effStatus,
        is_vbhn: true,
        vbhn_warning: VBHN_WARNING_TEXT[locale],
        replaced_by: replacedBy,
        modifying_edges: edges,
        warnings,
        summary: summary || VBHN_WARNING_TEXT[locale],
      };
    }
    return {
      decision: "ALLOW",
      badge: "EFFECTIVE",
      severity: "ok",
      effectiveness_status: effStatus,
      is_vbhn: false,
      vbhn_warning: "",
      replaced_by: replacedBy,
      modifying_edges: edges,
      warnings,
      summary,
    };
  }
  // Unrecognized / malformed status MUST remain fail-closed HOLD even for VBHN URIs
  return {
    decision: "HOLD",
    badge: "HOLD",
    severity: "danger",
    effectiveness_status: effStatus || "unknown",
    is_vbhn: isVbhn,
    vbhn_warning: isVbhn ? VBHN_WARNING_TEXT[locale] : "",
    replaced_by: replacedBy,
    modifying_edges: edges,
    warnings,
    summary: summary || "Unrecognized effectiveness_status — fail-closed HOLD.",
  };
}

/**
 * Fail-closed DVCQG TTHC procedure drift classifier (`GET /v1/law/procedures/{code}`).
 * Strictly validates `source_url` against `https://dichvucong.gov.vn/`.
 *
 * @param {unknown} payload
 * @return {Object}
 */
export function classifyProcedureDrift(payload) {
  if (!payload || typeof payload !== "object" || typeof payload.procedure_code !== "string" || !payload.procedure_code.trim()) {
    return {
      ok: false,
      decision: "HOLD",
      badge: "HOLD",
      severity: "danger",
      procedure_code: "",
      name: "",
      has_drift_alert: true,
      unlinked_basis_count: 0,
      drifted_bases: [],
      source_url: null,
      message: "Invalid /procedures/{code} payload — missing procedure_code.",
    };
  }

  const legalBases = Array.isArray(payload.legal_bases) ? payload.legal_bases : [];
  const driftedBases = legalBases
    .filter((lb) => lb && lb.drift_alert === true)
    .map((lb) => {
      const sev = String(lb.drift_severity || "unknown").toLowerCase();
      return {
        doc_number: String(lb.doc_number || lb.raw_code || ""),
        doc_uri: String(lb.doc_uri || ""),
        drift_severity: sev,
        drift_severity_vi: PROCEDURE_DRIFT_SEVERITY_LABELS[sev]?.vi || "Cần rà soát",
        drift_message: String(lb.drift_message || ""),
      };
    });

  const hasDrift = Boolean(payload.has_drift_alert) || driftedBases.length > 0;
  const totalBases = Number(payload.legal_basis_count) || legalBases.length;
  const linkedBases = Number(payload.linked_legal_basis_count) || legalBases.filter((lb) => lb?.doc_uri).length;
  const unlinkedBasisCount = Math.max(0, totalBases - linkedBases);

  const hasSevereDrift = driftedBases.some(
    (b) => b.drift_severity === "expired" || b.drift_severity === "partially_repealed"
  );

  let decision = "ALLOW";
  let badge = "ACTIVE";
  let severity = "ok";
  if (hasSevereDrift || (hasDrift && driftedBases.length === 0)) {
    decision = "HOLD";
    badge = "HOLD";
    severity = "danger";
  } else if (hasDrift || unlinkedBasisCount > 0) {
    decision = "WARN";
    badge = "WARN";
    severity = "warn";
  }

  return {
    ok: true,
    decision,
    badge,
    severity,
    procedure_code: payload.procedure_code,
    slug: String(payload.slug || ""),
    name: String(payload.name || ""),
    promulgating_agency_name: String(payload.promulgating_agency_name || payload.promulgating_agency_code || ""),
    is_full_process: Boolean(payload.is_full_process),
    has_drift_alert: hasDrift,
    unlinked_basis_count: unlinkedBasisCount,
    drifted_bases: driftedBases,
    source_url: sanitizeDvcqgUrl(payload.source_url),
  };
}

/**
 * Validates and normalizes `GET /v1/law/hs-codes/{code}` detail responses.
 *
 * @param {unknown} payload
 * @return {Object}
 */
export function normalizeHsTariffDetail(payload) {
  if (
    !payload ||
    typeof payload !== "object" ||
    typeof payload.code !== "string" ||
    !payload.code.trim() ||
    !Array.isArray(payload.rates)
  ) {
    return {
      ok: false,
      decision: "WARN",
      badge: "WARN",
      severity: "warn",
      code: "",
      code_formatted: "",
      description_vi: "",
      description_en: "",
      mfn_rate_pct: null,
      best_fta_regime: null,
      best_fta_rate_pct: null,
      rates: [],
      source_url: null,
      message: "Invalid /hs-codes/{code} payload — missing code or rates.",
    };
  }

  const mfnRate = payload.mfn_rate_pct ?? payload.rates.find((r) => r?.regime === "MFN")?.rate_pct ?? null;
  const vatRate = payload.rates.find((r) => r?.regime === "VAT")?.rate_pct ?? null;
  const bestFtaRegime = payload.best_fta_regime ?? null;
  const bestFtaRate = payload.best_fta_rate_pct ?? null;

  return {
    ok: true,
    decision: "ALLOW",
    badge: "HS",
    severity: "ok",
    code: payload.code,
    code_formatted: payload.code_formatted || formatHsCode(payload.code),
    description_vi: String(payload.description_vi || ""),
    description_en: String(payload.description_en || ""),
    mfn_rate_pct: mfnRate,
    vat_rate_pct: vatRate,
    best_fta_regime: bestFtaRegime,
    best_fta_rate_pct: bestFtaRate,
    rates: payload.rates,
    source_doc_uri: typeof payload.source_doc_uri === "string" ? payload.source_doc_uri : null,
    source_url: sanitizeAllowedExternalUrl(payload.source_url, { allowGovVn: true }),
  };
}

// ============================================================================
// 3. Offline Fixtures (#545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP Parity)
// ============================================================================

/**
 * Deterministic offline fixture resolver for local dry-runs & unit tests.
 * Reflects `#545` Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` (effective `2025-07-01`),
 * VBHN primary-source separation, DVCQG TTHC codes (`1.001193`, `1.004602`, `2.002043`),
 * HS codes (`8517.13.00`, `0901.21.10`), and fail-closed MST risk screening.
 *
 * @param {string} method
 * @param {string} path
 * @param {Object|null=} body
 * @param {Object|null=} queryParams
 * @param {string=} defaultAsOfDate
 * @return {{ ok: boolean, status: number, data?: Object, message?: string }}
 */
export function getOfflineFixtureResponse(method, path, body = null, queryParams = null, defaultAsOfDate = "") {
  const effectiveDate = isValidIsoDate(defaultAsOfDate)
    ? defaultAsOfDate
    : formatVietnamTodayIsoDate();
  const upperMethod = String(method || "GET").toUpperCase();

  // POST /risk/lookup
  if (upperMethod === "POST" && path === "/risk/lookup") {
    const taxCode = String(body?.tax_code || "").trim();
    const baseDeepLinks = {
      gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
      gdt_invoice_risk_lookup: "https://hoadondientu.gdt.gov.vn/",
      gdt_public_disclosure: "https://www.gdt.gov.vn/",
      moj_secured_transactions: "https://dktructuyen.moj.gov.vn/",
      procurement_violators: "https://muasamcong.mpi.gov.vn/",
      court_judgments_search: "https://anle.toaan.gov.vn/",
    };

    if (taxCode === "0101234567") {
      return {
        ok: true,
        status: 200,
        data: {
          tax_code: taxCode,
          evaluated_at: `${effectiveDate}T09:00:00+07:00`,
          entity_profile: {
            entity_kind: "enterprise",
            official_name: "CÔNG TY TNHH CÔNG NGHỆ MINH ANH (OFFLINE FIXTURE)",
            official_address: "Tầng 10, Quận Cầu Giấy, Hà Nội",
            tax_department: "Chi cục Thuế khu vực I",
            tax_status_code: "00",
            tax_status_verbatim: "NNT đang hoạt động (đã được cấp GCN ĐKT)",
            primary_industry: { code: "6201", name: "Lập trình máy vi tính" },
            industries: [{ code: "6201", name: "Lập trình máy vi tính" }],
            provider: "offline_fixture",
            degraded: false,
            fetched_at: `${effectiveDate}T09:00:00+07:00`,
          },
          overall_status: "no_adverse_record",
          confirmed_signals: [],
          upcoming_notices: [],
          fuzzy_candidates: [],
          official_deep_links: baseDeepLinks,
          coverage_disclaimers: [BILINGUAL_DISCLAIMER.vi],
        },
      };
    }

    if (taxCode === "0309998888" || taxCode === "0309998888-001") {
      return {
        ok: true,
        status: 200,
        data: {
          tax_code: taxCode,
          evaluated_at: `${effectiveDate}T09:00:00+07:00`,
          entity_profile: {
            entity_kind: taxCode.includes("-") ? "branch" : "enterprise",
            official_name: "CÔNG TY TNHH THƯƠNG MẠI RỦI RO MẪU (OFFLINE FIXTURE)",
            official_address: "Quận 1, TP. Hồ Chí Minh",
            tax_department: "Chi cục Thuế khu vực II",
            tax_status_code: "06",
            tax_status_verbatim: "NNT không hoạt động tại địa chỉ đã đăng ký",
            primary_industry: null,
            industries: [],
            provider: "offline_fixture",
            degraded: false,
            fetched_at: `${effectiveDate}T09:00:00+07:00`,
          },
          overall_status: "adverse_bulletin_recorded",
          confirmed_signals: [
            {
              record_id: "01950000-0000-7000-8000-000000000589",
              notice_type: "tax_abandoned_address",
              source_name: "Cổng thông tin Tổng cục Thuế",
              notice_number: "TB-2025/CCT-Q1",
              issuing_authority: "Chi cục Thuế Quận 1",
              notice_date: "2025-07-15",
              effective_from: "2025-07-15",
              effective_to: null,
              status_summary_verbatim: "Thông báo người nộp thuế không hoạt động tại địa chỉ đã đăng ký.",
              amount_vnd: null,
              source_url: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
              synced_at: `${effectiveDate}T09:00:00+07:00`,
              match_confidence: "exact_mst",
              is_active: true,
            },
          ],
          upcoming_notices: [],
          fuzzy_candidates: [],
          official_deep_links: baseDeepLinks,
          coverage_disclaimers: [BILINGUAL_DISCLAIMER.vi],
        },
      };
    }

    if (taxCode === "0100000000") {
      return {
        ok: true,
        status: 200,
        data: {
          tax_code: taxCode,
          evaluated_at: `${effectiveDate}T09:00:00+07:00`,
          entity_profile: {
            entity_kind: "enterprise",
            official_name: null,
            official_address: null,
            tax_department: null,
            tax_status_code: "unknown",
            tax_status_verbatim: "Không thể xác minh trạng thái từ cổng thuế",
            primary_industry: null,
            industries: [],
            provider: "offline_fixture",
            degraded: true,
            fetched_at: `${effectiveDate}T09:00:00+07:00`,
          },
          overall_status: "status_unverified",
          confirmed_signals: [],
          upcoming_notices: [],
          fuzzy_candidates: [],
          official_deep_links: baseDeepLinks,
          coverage_disclaimers: [BILINGUAL_DISCLAIMER.vi],
        },
      };
    }

    // Unknown MST -> fail-closed not_found -> HOLD
    return {
      ok: true,
      status: 200,
      data: {
        tax_code: taxCode,
        evaluated_at: `${effectiveDate}T09:00:00+07:00`,
        entity_profile: {
          entity_kind: "unknown",
          official_name: null,
          official_address: null,
          tax_department: null,
          tax_status_code: "not_found",
          tax_status_verbatim: "Không tìm thấy mã số thuế trong tập dữ liệu offline",
          primary_industry: null,
          industries: [],
          provider: "offline_fixture",
          degraded: false,
          fetched_at: `${effectiveDate}T09:00:00+07:00`,
        },
        overall_status: "not_found",
        confirmed_signals: [],
        upcoming_notices: [],
        fuzzy_candidates: [],
        official_deep_links: baseDeepLinks,
        coverage_disclaimers: [BILINGUAL_DISCLAIMER.vi],
      },
    };
  }

  // POST /citations/verify
  if (upperMethod === "POST" && path === "/citations/verify") {
    const docNum = String(body?.cited_doc_number || "").trim();
    const asOf = isValidIsoDate(body?.as_of_date) ? body.as_of_date : effectiveDate;
    const upper = docNum.toUpperCase();

    // #545 parity: Decree 01/2021/NĐ-CP replaced by Decree 168/2025/NĐ-CP effective 2025-07-01
    if (upper === "01/2021/NĐ-CP" || upper === "01/2021/ND-CP") {
      const isExpired = asOf >= DECREE_168_EFFECTIVE_DATE;
      return {
        ok: true,
        status: 200,
        data: {
          verdict: isExpired ? "expired" : "supported",
          citation_exists: true,
          effective_on_date: !isExpired,
          evidence_pack: {
            query_as_of_date: asOf,
            answer_mode: "knowledge",
            confidence: "high",
            evidence: [
              {
                doc_number: "01/2021/NĐ-CP",
                doc_type: "nd",
                node_uri: "vn/nd/2021/01-2021-nd-cp",
                title: "Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp",
                effective_date: "2021-01-04",
                effectiveness_at_date: isExpired ? "expired" : "effective",
                replaced_by: "168/2025/NĐ-CP",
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
        },
      };
    }

    if (upper === "168/2025/NĐ-CP" || upper === "168/2025/ND-CP") {
      const isEffective = asOf >= DECREE_168_EFFECTIVE_DATE;
      return {
        ok: true,
        status: 200,
        data: {
          verdict: isEffective ? "supported" : "expired",
          citation_exists: true,
          effective_on_date: isEffective,
          evidence_pack: {
            query_as_of_date: asOf,
            answer_mode: "knowledge",
            confidence: "high",
            evidence: [
              {
                doc_number: "168/2025/NĐ-CP",
                doc_type: "nd",
                node_uri: "vn/nd/2025/168-2025-nd-cp",
                title: "Nghị định 168/2025/NĐ-CP về đăng ký doanh nghiệp",
                effective_date: DECREE_168_EFFECTIVE_DATE,
                effectiveness_at_date: isEffective ? "effective" : "not_yet_effective",
                official_url: "https://luat.app/vn/nd/2025/168-2025-nd-cp",
              },
            ],
            wiki_context: [],
            warnings: isEffective ? [] : ["Nghị định 168/2025/NĐ-CP chưa có hiệu lực tại ngày tra cứu."],
          },
        },
      };
    }

    if (upper === "01/VBHN-BTC") {
      const primaryNotYet = asOf < DECREE_123_2020_EFFECTIVE_DATE;
      const vbhnNotYet = primaryNotYet || asOf < "2024-01-01";
      const primaryExpired = asOf >= DECREE_254_2026_EFFECTIVE_DATE;
      const primaryAmended =
        !primaryNotYet && !primaryExpired && asOf >= DECREE_70_2025_EFFECTIVE_DATE;
      const vbhnEffective = !vbhnNotYet && !primaryExpired;
      const primaryEffStatus = primaryNotYet
        ? "not_yet_effective"
        : primaryExpired
          ? "expired"
          : primaryAmended
            ? "amended"
            : "effective";
      const vbhnEffStatus = vbhnNotYet
        ? "not_yet_effective"
        : primaryExpired
          ? "expired"
          : "effective";
      const warnings = [VBHN_WARNING_TEXT.vi];
      if (primaryExpired) {
        warnings.push(
          "Văn bản gốc Nghị định 123/2020/NĐ-CP đã hết hiệu lực và được thay thế bởi Nghị định 254/2026/NĐ-CP có hiệu lực từ 2026-07-01 (ngoại lệ chuyển tiếp biên lai giấy tại Điều 44(2) áp dụng đến hết 2026-12-31)."
        );
      } else if (primaryNotYet) {
        warnings.push("Văn bản gốc Nghị định 123/2020/NĐ-CP chưa có hiệu lực trước ngày 2022-07-01.");
      } else if (vbhnNotYet) {
        warnings.push("01/VBHN-BTC chưa có hiệu lực trước ngày 2024-01-01.");
      }
      return {
        ok: true,
        status: 200,
        data: {
          verdict: vbhnEffective ? "supported" : "expired",
          citation_exists: true,
          effective_on_date: vbhnEffective,
          evidence_pack: {
            query_as_of_date: asOf,
            answer_mode: "knowledge",
            confidence: "medium",
            evidence: [
              {
                doc_number: docNum,
                doc_type: "vbhn",
                node_uri: "vn/vbhn/2024/01-vbhn-btc",
                title: `Văn bản hợp nhất ${docNum} (tài liệu biên tập tham khảo)`,
                effectiveness_at_date: vbhnEffStatus,
                official_url: "https://luat.app/vn/vbhn/2024/01-vbhn-btc",
              },
              {
                doc_number: "123/2020/NĐ-CP",
                doc_type: "nd",
                node_uri: "vn/nd/2020/123-2020-nd-cp",
                title: "Nghị định 123/2020/NĐ-CP quy định về hóa đơn, chứng từ (văn bản gốc)",
                effectiveness_at_date: primaryEffStatus,
                replaced_by: "254/2026/NĐ-CP",
                official_url: "https://luat.app/vn/nd/2020/123-2020-nd-cp",
              },
            ],
            wiki_context: [],
            warnings,
          },
        },
      };
    }

    if (isConsolidatedVbhn(docNum)) {
      return {
        ok: true,
        status: 200,
        data: {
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
                node_uri: `vn/vbhn/${docNum.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
                title: `Văn bản hợp nhất ${docNum} (tài liệu biên tập tham khảo)`,
                effectiveness_at_date: "effective",
              },
            ],
            wiki_context: [],
            warnings: [VBHN_WARNING_TEXT.vi],
          },
        },
      };
    }

    if (upper === "123/2020/NĐ-CP" || upper === "123/2020/ND-CP") {
      const isNotYet = asOf < DECREE_123_2020_EFFECTIVE_DATE;
      const isExpired = asOf >= DECREE_254_2026_EFFECTIVE_DATE;
      const isAmended = !isNotYet && !isExpired && asOf >= DECREE_70_2025_EFFECTIVE_DATE;
      const effAtDate = isNotYet
        ? "not_yet_effective"
        : isExpired
          ? "expired"
          : isAmended
            ? "amended"
            : "effective";
      return {
        ok: true,
        status: 200,
        data: {
          verdict: isNotYet || isExpired ? "expired" : "supported",
          citation_exists: true,
          effective_on_date: !isNotYet && !isExpired,
          evidence_pack: {
            query_as_of_date: asOf,
            answer_mode: "knowledge",
            confidence: "high",
            evidence: [
              {
                doc_number: "123/2020/NĐ-CP",
                doc_type: "nd",
                node_uri: "vn/nd/2020/123-2020-nd-cp",
                title: "Nghị định 123/2020/NĐ-CP quy định về hóa đơn, chứng từ",
                effective_date: DECREE_123_2020_EFFECTIVE_DATE,
                effectiveness_at_date: effAtDate,
                replaced_by: "254/2026/NĐ-CP",
                official_url: "https://luat.app/vn/nd/2020/123-2020-nd-cp",
              },
            ],
            wiki_context: [],
            warnings: isNotYet
              ? ["Nghị định 123/2020/NĐ-CP chưa có hiệu lực trước ngày 2022-07-01."]
              : isExpired
                ? [
                    "Nghị định 123/2020/NĐ-CP đã hết hiệu lực và được thay thế bởi Nghị định 254/2026/NĐ-CP có hiệu lực từ 2026-07-01 (ngoại lệ chuyển tiếp biên lai giấy tại Điều 44(2) áp dụng đến hết 2026-12-31).",
                  ]
                : isAmended
                  ? [
                      "Nghị định 123/2020/NĐ-CP đã được sửa đổi, bổ sung bởi Nghị định 70/2025/NĐ-CP từ 2025-06-01 (sau đó được thay thế bởi Nghị định 254/2026/NĐ-CP từ 2026-07-01).",
                    ]
                  : [],
          },
        },
      };
    }

    if (upper === "70/2025/NĐ-CP" || upper === "70/2025/ND-CP") {
      const isNotYet = asOf < DECREE_70_2025_EFFECTIVE_DATE;
      const isExpired = asOf >= DECREE_254_2026_EFFECTIVE_DATE;
      return {
        ok: true,
        status: 200,
        data: {
          verdict: isNotYet || isExpired ? "expired" : "supported",
          citation_exists: true,
          effective_on_date: !isNotYet && !isExpired,
          evidence_pack: {
            query_as_of_date: asOf,
            answer_mode: "knowledge",
            confidence: "high",
            evidence: [
              {
                doc_number: "70/2025/NĐ-CP",
                doc_type: "nd",
                node_uri: "vn/nd/2025/70-2025-nd-cp",
                title: "Nghị định 70/2025/NĐ-CP sửa đổi Nghị định 123/2020/NĐ-CP về hóa đơn, chứng từ",
                effective_date: DECREE_70_2025_EFFECTIVE_DATE,
                effectiveness_at_date: isNotYet
                  ? "not_yet_effective"
                  : isExpired
                    ? "expired"
                    : "effective",
                replaced_by: "254/2026/NĐ-CP",
                official_url: "https://luat.app/vn/nd/2025/70-2025-nd-cp",
              },
            ],
            wiki_context: [],
            warnings: isNotYet
              ? ["Nghị định 70/2025/NĐ-CP chưa có hiệu lực trước ngày 2025-06-01."]
              : isExpired
                ? [
                    "Nghị định 70/2025/NĐ-CP đã hết hiệu lực và được thay thế bởi Nghị định 254/2026/NĐ-CP có hiệu lực từ 2026-07-01 (ngoại lệ chuyển tiếp biên lai giấy tại Điều 44(2) áp dụng đến hết 2026-12-31).",
                  ]
                : [],
          },
        },
      };
    }

    if (upper === "254/2026/NĐ-CP" || upper === "254/2026/ND-CP") {
      const isEffective = asOf >= DECREE_254_2026_EFFECTIVE_DATE;
      return {
        ok: true,
        status: 200,
        data: {
          verdict: isEffective ? "supported" : "expired",
          citation_exists: true,
          effective_on_date: isEffective,
          evidence_pack: {
            query_as_of_date: asOf,
            answer_mode: "knowledge",
            confidence: "high",
            evidence: [
              {
                doc_number: "254/2026/NĐ-CP",
                doc_type: "nd",
                node_uri: "vn/nd/2026/254-nd-cp",
                title: "Nghị định 254/2026/NĐ-CP quy định về hóa đơn, chứng từ (thay thế NĐ 123/2020/NĐ-CP & 70/2025/NĐ-CP)",
                effective_date: DECREE_254_2026_EFFECTIVE_DATE,
                effectiveness_at_date: isEffective ? "effective" : "not_yet_effective",
                official_url: "https://luat.app/vn/nd/2026/254-nd-cp",
              },
            ],
            wiki_context: [],
            warnings: isEffective
              ? []
              : ["Nghị định 254/2026/NĐ-CP chưa có hiệu lực tại ngày tra cứu (hiệu lực từ 2026-07-01)."],
          },
        },
      };
    }

    return {
      ok: true,
      status: 200,
      data: {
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
      },
    };
  }

  // POST /effectiveness (canonical OpenAPI v1 CheckEffectivenessResponse)
  if (upperMethod === "POST" && path === "/effectiveness") {
    const uri = String(body?.doc_uri_or_node_uri || "").trim().toLowerCase();
    const asOf = isValidIsoDate(body?.as_of_date) ? body.as_of_date : effectiveDate;
    if (uri === "vn/nd/2021/01-2021-nd-cp" || uri === "vn/nd/2021/01-nd-cp") {
      const expired = asOf >= DECREE_168_EFFECTIVE_DATE;
      return {
        ok: true,
        status: 200,
        data: {
          uri,
          as_of_date: asOf,
          effectiveness_status: expired ? "expired" : "effective",
          valid_range: ["2021-01-04", DECREE_168_EFFECTIVE_DATE],
          modifying_edges: expired
            ? [
                {
                  edge_id: "01950000-0000-7000-8000-000000000545",
                  relation_type: "replaced_by",
                  source_node_uri: "vn/nd/2025/168-2025-nd-cp",
                  effective_from: DECREE_168_EFFECTIVE_DATE,
                },
              ]
            : [],
          warnings: expired
            ? ["Nghị định 01/2021/NĐ-CP hết hiệu lực từ 2025-07-01 (thay thế bởi Nghị định 168/2025/NĐ-CP)."]
            : [],
        },
      };
    }
    if (uri === "vn/nd/2025/168-2025-nd-cp" || uri === "vn/nd/2025/168-nd-cp") {
      const isEff = asOf >= DECREE_168_EFFECTIVE_DATE;
      return {
        ok: true,
        status: 200,
        data: {
          uri,
          as_of_date: asOf,
          effectiveness_status: isEff ? "effective" : "not_yet_effective",
          valid_range: [DECREE_168_EFFECTIVE_DATE, null],
          modifying_edges: [],
          warnings: isEff
            ? []
            : ["Nghị định 168/2025/NĐ-CP chưa có hiệu lực (hiệu lực từ 2025-07-01)."],
        },
      };
    }
    if (
      uri === "vn/nd/2020/123-2020-nd-cp" ||
      uri === "vn/nd/2020/123-nd-cp" ||
      uri.startsWith("vn/nd/2020/123-2020-nd-cp/") ||
      uri.startsWith("vn/nd/2020/123-nd-cp/")
    ) {
      const notYet = asOf < DECREE_123_2020_EFFECTIVE_DATE;
      const expired = asOf >= DECREE_254_2026_EFFECTIVE_DATE;
      const amended = !notYet && !expired && asOf >= DECREE_70_2025_EFFECTIVE_DATE;
      return {
        ok: true,
        status: 200,
        data: {
          uri,
          as_of_date: asOf,
          effectiveness_status: notYet
            ? "not_yet_effective"
            : expired
              ? "expired"
              : amended
                ? "amended"
                : "effective",
          valid_range: [DECREE_123_2020_EFFECTIVE_DATE, DECREE_254_2026_EFFECTIVE_DATE],
          modifying_edges: expired
            ? [
                {
                  edge_id: "01950000-0000-7000-8000-000000000254",
                  relation_type: "replaced_by",
                  source_node_uri: "vn/nd/2026/254-nd-cp",
                  effective_from: DECREE_254_2026_EFFECTIVE_DATE,
                },
              ]
            : amended
              ? [
                  {
                    edge_id: "01950000-0000-7000-8000-000000000070",
                    relation_type: "amends",
                    source_node_uri: "vn/nd/2025/70-nd-cp",
                    effective_from: DECREE_70_2025_EFFECTIVE_DATE,
                  },
                ]
              : [],
          warnings: notYet
            ? ["Nghị định 123/2020/NĐ-CP chưa có hiệu lực trước ngày 2022-07-01."]
            : expired
              ? [
                  "Nghị định 123/2020/NĐ-CP hết hiệu lực từ 2026-07-01 (thay thế bởi Nghị định 254/2026/NĐ-CP; ngoại lệ chuyển tiếp biên lai giấy tại Điều 44(2) áp dụng đến hết 2026-12-31).",
                ]
              : amended
                ? ["Nghị định 123/2020/NĐ-CP được sửa đổi bởi Nghị định 70/2025/NĐ-CP từ 2025-06-01."]
                : [],
        },
      };
    }
    if (
      uri === "vn/nd/2025/70-2025-nd-cp" ||
      uri === "vn/nd/2025/70-nd-cp" ||
      uri.startsWith("vn/nd/2025/70-2025-nd-cp/") ||
      uri.startsWith("vn/nd/2025/70-nd-cp/")
    ) {
      const notYet = asOf < DECREE_70_2025_EFFECTIVE_DATE;
      const expired = asOf >= DECREE_254_2026_EFFECTIVE_DATE;
      return {
        ok: true,
        status: 200,
        data: {
          uri,
          as_of_date: asOf,
          effectiveness_status: notYet
            ? "not_yet_effective"
            : expired
              ? "expired"
              : "effective",
          valid_range: [DECREE_70_2025_EFFECTIVE_DATE, DECREE_254_2026_EFFECTIVE_DATE],
          modifying_edges: expired
            ? [
                {
                  edge_id: "01950000-0000-7000-8000-000000000255",
                  relation_type: "replaced_by",
                  source_node_uri: "vn/nd/2026/254-nd-cp",
                  effective_from: DECREE_254_2026_EFFECTIVE_DATE,
                },
              ]
            : [],
          warnings: notYet
            ? ["Nghị định 70/2025/NĐ-CP chưa có hiệu lực trước ngày 2025-06-01."]
            : expired
              ? [
                  "Nghị định 70/2025/NĐ-CP hết hiệu lực từ 2026-07-01 (thay thế bởi Nghị định 254/2026/NĐ-CP; ngoại lệ chuyển tiếp biên lai giấy tại Điều 44(2) áp dụng đến hết 2026-12-31).",
                ]
              : [],
        },
      };
    }
    if (
      uri === "vn/nd/2026/254-2026-nd-cp" ||
      uri === "vn/nd/2026/254-nd-cp" ||
      uri.startsWith("vn/nd/2026/254-2026-nd-cp/") ||
      uri.startsWith("vn/nd/2026/254-nd-cp/")
    ) {
      const isEff = asOf >= DECREE_254_2026_EFFECTIVE_DATE;
      return {
        ok: true,
        status: 200,
        data: {
          uri,
          as_of_date: asOf,
          effectiveness_status: isEff ? "effective" : "not_yet_effective",
          valid_range: [DECREE_254_2026_EFFECTIVE_DATE, null],
          modifying_edges: [],
          warnings: isEff
            ? []
            : ["Nghị định 254/2026/NĐ-CP chưa có hiệu lực (hiệu lực từ 2026-07-01)."],
        },
      };
    }
    if (
      uri === "vn/vbhn/2024/01-vbhn-btc" ||
      uri.startsWith("vn/vbhn/2024/01-vbhn-btc/")
    ) {
      const notYet = asOf < "2024-01-01";
      const expired = asOf >= DECREE_254_2026_EFFECTIVE_DATE;
      return {
        ok: true,
        status: 200,
        data: {
          uri,
          as_of_date: asOf,
          effectiveness_status: notYet
            ? "not_yet_effective"
            : expired
              ? "expired"
              : "effective",
          valid_range: ["2024-01-01", DECREE_254_2026_EFFECTIVE_DATE],
          modifying_edges: expired
            ? [
                {
                  edge_id: "01950000-0000-7000-8000-000000001001",
                  relation_type: "replaced_by",
                  source_node_uri: "vn/nd/2026/254-nd-cp",
                  effective_from: DECREE_254_2026_EFFECTIVE_DATE,
                },
              ]
            : [],
          warnings: notYet
            ? [VBHN_WARNING_TEXT.vi, "01/VBHN-BTC chưa có hiệu lực trước ngày 2024-01-01."]
            : expired
              ? [
                  VBHN_WARNING_TEXT.vi,
                  "Văn bản gốc Nghị định 123/2020/NĐ-CP đã hết hiệu lực từ 2026-07-01 (thay thế bởi Nghị định 254/2026/NĐ-CP; ngoại lệ chuyển tiếp biên lai giấy tại Điều 44(2) đến hết 2026-12-31).",
                ]
              : [VBHN_WARNING_TEXT.vi],
        },
      };
    }
    return {
      ok: true,
      status: 200,
      data: {
        uri,
        as_of_date: asOf,
        effectiveness_status: "effective",
        valid_range: ["2020-01-01", null],
        modifying_edges: [],
        warnings: [],
      },
    };
  }

  // GET /procedures/{code}
  if (upperMethod === "GET" && path.startsWith("/procedures/")) {
    const code = decodeURIComponent(path.slice("/procedures/".length));
    const asOf = isValidIsoDate(queryParams?.as_of_date) ? queryParams.as_of_date : effectiveDate;
    if (code === "2.002043" || code.startsWith("2.002043.")) {
      const drifted = asOf >= DECREE_168_EFFECTIVE_DATE;
      return {
        ok: true,
        status: 200,
        data: {
          procedure_code: code,
          slug: "dang-ky-thanh-lap-doanh-nghiep",
          name: "Đăng ký thành lập doanh nghiệp tư nhân / công ty TNHH",
          promulgating_agency_name: "Bộ Tài chính",
          is_full_process: true,
          has_drift_alert: drifted,
          legal_basis_count: 1,
          linked_legal_basis_count: 1,
          as_of_date: asOf,
          source_url: `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${encodeURIComponent(code)}`,
          legal_bases: [
            {
              doc_number: "01/2021/NĐ-CP",
              doc_uri: "vn/nd/2021/01-2021-nd-cp",
              drift_alert: drifted,
              drift_severity: drifted ? "expired" : null,
              drift_message: drifted
                ? "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01)."
                : "",
            },
          ],
        },
      };
    }

    if (code === "1.001193") {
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
          legal_basis_count: 1,
          linked_legal_basis_count: 1,
          as_of_date: asOf,
          source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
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

    if (code === "1.004602") {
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
          legal_basis_count: 1,
          linked_legal_basis_count: 1,
          as_of_date: asOf,
          source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
          legal_bases: [
            {
              doc_number: "123/2020/NĐ-CP",
              doc_uri: "vn/nd/2020/123-2020-nd-cp",
              drift_alert: drifted,
              drift_severity: drifted ? "expired" : null,
              drift_message: drifted
                ? "Legal basis 123/2020/NĐ-CP expired (replaced by Decree 254/2026/NĐ-CP effective 2026-07-01; Art. 44(2) paper-receipt transitional exception until 2026-12-31)."
                : "",
            },
          ],
        },
      };
    }

    return { ok: false, status: 404, message: `Offline fixture not found for TTHC ${code}` };
  }

  // GET /hs-codes/{code}
  if (upperMethod === "GET" && path.startsWith("/hs-codes/")) {
    const code = decodeURIComponent(path.slice("/hs-codes/".length));
    if (code === "85171300") {
      return {
        ok: true,
        status: 200,
        data: {
          code: "85171300",
          code_formatted: "8517.13.00",
          parent_code: "851713",
          level: 8,
          chapter: "85",
          description_vi: "Điện thoại thông minh (Smartphones)",
          description_en: "Smartphones",
          mfn_rate_pct: 0,
          best_fta_regime: "EVFTA",
          best_fta_rate_pct: 0,
          source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
          source_url: "https://luat.app/vn/nd/2023/26-2023-nd-cp",
          rates: [
            { regime: "MFN", rate_pct: 0, co_form: null, decree: "26/2023/NĐ-CP" },
            { regime: "EVFTA", rate_pct: 0, co_form: "EUR.1 / REX", decree: "116/2022/NĐ-CP" },
            { regime: "VAT", rate_pct: 10, co_form: null, decree: "48/2024/QH15" },
          ],
        },
      };
    }
    if (code === "09012110") {
      return {
        ok: true,
        status: 200,
        data: {
          code: "09012110",
          code_formatted: "0901.21.10",
          parent_code: "090121",
          level: 8,
          chapter: "09",
          description_vi: "Cà phê đã rang, chưa khử chất cafein, chưa xay",
          description_en: "Coffee, roasted, not decaffeinated, unground",
          mfn_rate_pct: 30,
          best_fta_regime: "EVFTA",
          best_fta_rate_pct: 0,
          source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
          source_url: "https://luat.app/vn/nd/2023/26-2023-nd-cp",
          rates: [
            { regime: "MFN", rate_pct: 30, co_form: null, decree: "26/2023/NĐ-CP" },
            { regime: "EVFTA", rate_pct: 0, co_form: "EUR.1 / REX", decree: "116/2022/NĐ-CP" },
            { regime: "VAT", rate_pct: 10, co_form: null, decree: "48/2024/QH15" },
          ],
        },
      };
    }
    return { ok: false, status: 404, message: `Offline fixture not found for HS ${code}` };
  }

  return { ok: false, status: 404, message: `Unknown offline endpoint: ${upperMethod} ${path}` };
}

// ============================================================================
// 4. Fail-Closed HTTP Client (`redirect: "manual"`, SSRF & Secret Redaction)
// ============================================================================

async function readBoundedText(response, maxBytes) {
  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error(`API response exceeded maximum size (${maxBytes} bytes).`);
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
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`API response exceeded maximum size (${maxBytes} bytes).`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
}

/**
 * Creates a fail-closed DOS Legal Public API v1 client (`https://api.dos.ai/v1/law`).
 * Enforces strict URL allowlists, `redirect: "manual"` (rejects all 3xx redirects),
 * bounded response reads, timeouts, and deep secret redaction on all error paths.
 *
 * @param {{
 *   apiKey?: string,
 *   baseUrl?: string,
 *   allowLoopbackHttp?: boolean,
 *   timeoutMs?: number,
 *   maxResponseBytes?: number,
 *   fetchImpl?: typeof fetch
 * }=} config
 */
export function createDosLawClient(config = {}) {
  const allowLoopbackHttp = config.allowLoopbackHttp === true;
  const baseUrl = validateApiBaseUrl(config.baseUrl || DEFAULT_API_BASE_URL, {
    allowLoopbackHttp,
  });
  const apiKey = typeof config.apiKey === "string" ? config.apiKey.trim() : "";
  const timeoutMs = Number(config.timeoutMs) > 0 ? Number(config.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const maxResponseBytes = Number(config.maxResponseBytes) > 0
    ? Number(config.maxResponseBytes)
    : MAX_RESPONSE_BYTES;
  const fetchImpl = typeof config.fetchImpl === "function" ? config.fetchImpl : globalThis.fetch;
  const secretList = apiKey ? [apiKey] : [];

  async function requestJson(method, path, { body = null, queryParams = null } = {}) {
    if (!apiKey) {
      return {
        ok: false,
        status: 0,
        code: "MISSING_API_KEY",
        message: "Chưa cấu hình DOS_API_KEY (dos_sk_...).",
      };
    }

    let url = `${baseUrl}${path}`;
    if (queryParams && typeof queryParams === "object") {
      const qs = Object.entries(queryParams)
        .filter(([, v]) => v !== undefined && v !== null && String(v) !== "")
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join("&");
      if (qs) {
        url += `?${qs}`;
      }
    }

    try {
      url = assertAllowedApiRequestUrl(url, { allowLoopbackHttp });
    } catch (err) {
      return {
        ok: false,
        status: 0,
        code: "SSRF_BLOCKED",
        message: `SSRF guard: ${redactSecrets(err, secretList)}`,
      };
    }

    const reqId = `gmail-addon-${crypto.randomUUID()}`;
    const headers = {
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json",
      "User-Agent": USER_AGENT,
      "X-Request-Id": reqId,
    };
    const init = {
      method: method.toUpperCase(),
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    };
    if (body !== null && body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    let response;
    try {
      response = await fetchImpl(url, init);
    } catch (err) {
      return {
        ok: false,
        status: 0,
        code: "NETWORK_ERROR",
        message: `Lỗi kết nối api.dos.ai: ${redactSecrets(err, secretList)}`,
      };
    }

    const status = Number(response.status) || 0;
    // Fail-closed redirect guard (SSRF defense)
    if (status >= 300 && status < 400) {
      return {
        ok: false,
        status,
        code: "REDIRECT_BLOCKED",
        message: `SSRF guard: Blocked unexpected HTTP ${status} redirect from API endpoint.`,
      };
    }

    let rawText = "";
    try {
      rawText = await readBoundedText(response, maxResponseBytes);
    } catch (err) {
      return {
        ok: false,
        status,
        code: "RESPONSE_READ_ERROR",
        message: `Lỗi đọc phản hồi API: ${redactSecrets(err, secretList)}`,
      };
    }

    let parsed = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }

    if (status >= 200 && status < 300) {
      if (!parsed || typeof parsed !== "object") {
        return {
          ok: false,
          status,
          code: "INVALID_JSON",
          message: "Phản hồi JSON từ api.dos.ai không hợp lệ.",
        };
      }
      return { ok: true, status, data: parsed };
    }

    const errObj = parsed && typeof parsed.error === "object" && parsed.error ? parsed.error : {};
    const errCode = errObj.code ? String(errObj.code) : `HTTP_${status}`;
    const errMsg = redactSecrets(
      errObj.message ? String(errObj.message) : rawText.slice(0, 300),
      secretList
    );
    const respReqId = redactSecrets(
      String(
        errObj.request_id ||
          (response.headers && typeof response.headers.get === "function"
            ? response.headers.get("x-request-id")
            : null) ||
          reqId
      ),
      secretList
    );

    return {
      ok: false,
      status,
      code: redactSecrets(errCode, secretList),
      message: `Lỗi API HTTP ${status} (${redactSecrets(errCode, secretList)})${errMsg ? `: ${errMsg}` : ""} [Request-Id: ${respReqId}]`,
    };
  }

  return {
    baseUrl,
    requestJson,

    /** Strictly POST JSON to `/v1/law/risk/lookup` (never puts MST in URL). */
    async lookupVendorRisk(rawTaxCode) {
      const check = normalizeTaxCode(rawTaxCode);
      if (!check.ok) {
        return { ok: false, status: 400, code: "INVALID_TAX_CODE", message: check.message };
      }
      return requestJson("POST", "/risk/lookup", {
        body: { tax_code: check.value },
      });
    },

    /** Canonical `POST /v1/law/citations/verify` per `docs/openapi-v1.yaml`. */
    async verifyCitation({ claimText, citedDocNumber, citedArticle = "", asOfDate = "" }) {
      const claim = String(claimText || "").trim();
      const docNum = String(citedDocNumber || "").trim();
      if (!claim || !docNum) {
        return {
          ok: false,
          status: 400,
          code: "INVALID_CITATION_INPUT",
          message: "verifyCitation requires non-empty claimText and citedDocNumber.",
        };
      }
      const resolvedDate = asOfDate ? String(asOfDate).trim() : formatVietnamTodayIsoDate();
      if (!isValidIsoDate(resolvedDate)) {
        return { ok: false, status: 400, code: "INVALID_DATE", message: "as_of_date must be YYYY-MM-DD." };
      }
      const payload = {
        claim_text: claim.slice(0, 4000),
        cited_doc_number: docNum.slice(0, 128),
        as_of_date: resolvedDate,
      };
      if (citedArticle && String(citedArticle).trim()) {
        payload.cited_article = String(citedArticle).trim().slice(0, 128);
      }
      return requestJson("POST", "/citations/verify", { body: payload });
    },

    /** Canonical `POST /v1/law/effectiveness` per `docs/openapi-v1.yaml`. */
    async checkEffectiveness(canonicalUri, asOfDate = "") {
      const cleanUri = String(canonicalUri || "").trim().toLowerCase();
      if (!isValidCanonicalUri(cleanUri)) {
        return { ok: false, status: 400, code: "INVALID_URI", message: "Invalid canonical ELI/AKN URI." };
      }
      const resolvedDate = asOfDate ? String(asOfDate).trim() : formatVietnamTodayIsoDate();
      if (!isValidIsoDate(resolvedDate)) {
        return { ok: false, status: 400, code: "INVALID_DATE", message: "as_of_date must be YYYY-MM-DD." };
      }
      return requestJson("POST", "/effectiveness", {
        body: { doc_uri_or_node_uri: cleanUri, as_of_date: resolvedDate },
      });
    },

    /** Canonical `GET /v1/law/procedures/{codeOrSlug}` per `docs/openapi-v1.yaml`. */
    async getProcedure(codeOrSlug, asOfDate = "") {
      const check = normalizeProcedureCode(codeOrSlug);
      if (!check.ok) {
        return { ok: false, status: 400, code: "INVALID_PROCEDURE_CODE", message: check.message };
      }
      const resolvedDate = asOfDate ? String(asOfDate).trim() : formatVietnamTodayIsoDate();
      if (!isValidIsoDate(resolvedDate)) {
        return { ok: false, status: 400, code: "INVALID_DATE", message: "as_of_date must be YYYY-MM-DD." };
      }
      return requestJson("GET", `/procedures/${encodeURIComponent(check.value)}`, {
        queryParams: { as_of_date: resolvedDate },
      });
    },

    /** Canonical `GET /v1/law/hs-codes/{code}` per `docs/openapi-v1.yaml`. */
    async getHsTariff(rawHsCode, { regime = "", asOfDate = "" } = {}) {
      const hsCheck = normalizeHsCode(rawHsCode);
      if (!hsCheck.ok) {
        return { ok: false, status: 400, code: "INVALID_HS_CODE", message: hsCheck.message };
      }
      const regCheck = normalizeHsRegime(regime);
      if (!regCheck.ok) {
        return { ok: false, status: 400, code: "INVALID_HS_REGIME", message: regCheck.message };
      }
      const resolvedDate = asOfDate ? String(asOfDate).trim() : formatVietnamTodayIsoDate();
      if (!isValidIsoDate(resolvedDate)) {
        return { ok: false, status: 400, code: "INVALID_DATE", message: "as_of must be YYYY-MM-DD." };
      }
      const queryParams = { as_of: resolvedDate };
      if (regCheck.value) queryParams.regime = regCheck.value;
      return requestJson("GET", `/hs-codes/${encodeURIComponent(hsCheck.value)}`, {
        queryParams,
      });
    },
  };
}

// ============================================================================
// 5. End-to-End Fail-Closed Email Compliance Inspection
// ============================================================================

function escalateVerdict(current, next) {
  return (VERDICT_RANK[next] || 0) > (VERDICT_RANK[current] || 0) ? next : current;
}

/**
 * Inspects an incoming Gmail message (subject, sender, plain-text body) end-to-end:
 * extracts MSTs, ELI/AKN URIs, Vietnamese citations, DVCQG TTHC codes, and HS codes,
 * then executes fail-closed vendor risk, citation/VBHN, TTHC drift, and HS tariff checks.
 *
 * @param {{ subject?: string, sender?: string, body?: string }} email
 * @param {{
 *   offline?: boolean,
 *   client?: ReturnType<typeof createDosLawClient>,
 *   asOfDate?: string,
 *   lang?: 'vi' | 'en',
 *   maxItems?: number
 * }=} options
 * @return {Promise<Object>}
 */
export async function inspectEmailCompliance(email, options = {}) {
  const locale = options.lang === "en" ? "en" : "vi";
  const offline = options.offline === true;
  const asOfDate =
    options.asOfDate && String(options.asOfDate).trim() !== ""
      ? String(options.asOfDate).trim()
      : formatVietnamTodayIsoDate();
  if (!isValidIsoDate(asOfDate)) {
    throw new Error(`Invalid asOfDate "${asOfDate}": expected YYYY-MM-DD.`);
  }

  const entities = extractEmailEntities(email, { maxItems: options.maxItems });
  const client = options.client;

  const invoke = async (method, path, body = null, queryParams = null) => {
    if (offline) {
      return getOfflineFixtureResponse(method, path, body, queryParams, asOfDate);
    }
    if (!client) {
      return {
        ok: false,
        status: 0,
        code: "NO_CLIENT",
        message: "Live inspection requires a configured DOS API client or offline: true.",
      };
    }
    if (method === "POST" && path === "/risk/lookup") {
      return client.lookupVendorRisk(body.tax_code);
    }
    if (method === "POST" && path === "/citations/verify") {
      return client.verifyCitation({
        claimText: body.claim_text,
        citedDocNumber: body.cited_doc_number,
        citedArticle: body.cited_article,
        asOfDate: body.as_of_date,
      });
    }
    if (method === "POST" && path === "/effectiveness") {
      return client.checkEffectiveness(body.doc_uri_or_node_uri, body.as_of_date);
    }
    if (method === "GET" && path.startsWith("/procedures/")) {
      const code = decodeURIComponent(path.slice("/procedures/".length));
      return client.getProcedure(code, queryParams?.as_of_date || asOfDate);
    }
    if (method === "GET" && path.startsWith("/hs-codes/")) {
      const code = decodeURIComponent(path.slice("/hs-codes/".length));
      return client.getHsTariff(code, { asOfDate: queryParams?.as_of || asOfDate });
    }
    return { ok: false, status: 400, code: "UNSUPPORTED_PATH", message: `Unsupported path ${path}` };
  };

  let overallVerdict = "NONE";
  const vendorResults = [];
  const citationResults = [];
  const effectivenessResults = [];
  const procedureResults = [];
  const hsResults = [];

  for (const taxCode of entities.taxCodes) {
    const res = await invoke("POST", "/risk/lookup", { tax_code: taxCode });
    if (!res.ok) {
      overallVerdict = escalateVerdict(overallVerdict, "HOLD");
      vendorResults.push({
        tax_code: taxCode,
        ok: false,
        decision: "HOLD",
        badge: "HOLD",
        severity: "danger",
        block_payment: true,
        error: String(redactSecrets(res.message || "Risk lookup failed")),
      });
      continue;
    }
    const classified = classifyVendorRisk(res.data);
    overallVerdict = escalateVerdict(overallVerdict, classified.decision);
    vendorResults.push({ ok: true, ...classified, tax_code: classified.tax_code || taxCode });
  }

  for (const cit of entities.citations) {
    const res = await invoke("POST", "/citations/verify", {
      claim_text: cit.claimText,
      cited_doc_number: cit.citedDocNumber,
      cited_article: cit.citedArticle || undefined,
      as_of_date: asOfDate,
    });
    if (!res.ok) {
      overallVerdict = escalateVerdict(overallVerdict, "HOLD");
      citationResults.push({
        ...cit,
        ok: false,
        decision: "HOLD",
        badge: "HOLD",
        severity: "danger",
        label: "API ERROR",
        error: String(redactSecrets(res.message || "Citation verification failed")),
      });
      continue;
    }
    const classified = classifyCitationVerification(res.data, {
      isVbhn: cit.isVbhn,
      citedDocNumber: cit.citedDocNumber,
      lang: locale,
    });
    overallVerdict = escalateVerdict(overallVerdict, classified.decision);
    citationResults.push({ ok: true, ...cit, ...classified });
  }

  for (const uri of entities.canonicalUris) {
    const res = await invoke("POST", "/effectiveness", {
      doc_uri_or_node_uri: uri,
      as_of_date: asOfDate,
    });
    if (!res.ok) {
      overallVerdict = escalateVerdict(overallVerdict, "HOLD");
      effectivenessResults.push({
        uri,
        ok: false,
        decision: "HOLD",
        badge: "HOLD",
        severity: "danger",
        error: String(redactSecrets(res.message || "Effectiveness check failed")),
      });
      continue;
    }
    const classified = classifyEffectivenessStatus(res.data, { canonicalUri: uri, lang: locale });
    overallVerdict = escalateVerdict(overallVerdict, classified.decision);
    effectivenessResults.push({ ok: true, uri, ...classified });
  }

  for (const procCode of entities.procedureCodes) {
    const res = await invoke("GET", `/procedures/${encodeURIComponent(procCode)}`, null, {
      as_of_date: asOfDate,
    });
    if (!res.ok) {
      overallVerdict = escalateVerdict(overallVerdict, "WARN");
      procedureResults.push({
        procedure_code: procCode,
        ok: false,
        decision: "WARN",
        badge: "WARN",
        severity: "warn",
        error: String(redactSecrets(res.message || "TTHC lookup failed")),
      });
      continue;
    }
    const classified = classifyProcedureDrift(res.data);
    overallVerdict = escalateVerdict(overallVerdict, classified.decision);
    procedureResults.push(classified);
  }

  for (const hs of entities.hsCodes) {
    const res = await invoke("GET", `/hs-codes/${encodeURIComponent(hs.code)}`, null, {
      as_of: asOfDate,
    });
    if (!res.ok) {
      overallVerdict = escalateVerdict(overallVerdict, "WARN");
      hsResults.push({
        code: hs.code,
        code_formatted: hs.formatted,
        ok: false,
        decision: "WARN",
        badge: "WARN",
        severity: "warn",
        error: String(redactSecrets(res.message || "HS tariff lookup failed")),
      });
      continue;
    }
    const normalized = normalizeHsTariffDetail(res.data);
    overallVerdict = escalateVerdict(overallVerdict, normalized.decision);
    hsResults.push(normalized);
  }

  return {
    mode: offline ? "offline_fixture" : "live_api",
    as_of_date: asOfDate,
    timezone: "Asia/Ho_Chi_Minh",
    lang: locale,
    overall_verdict: overallVerdict,
    truncated: entities.truncated,
    entities_truncated: entities.entitiesTruncated,
    entities,
    vendor_results: vendorResults,
    citation_results: citationResults,
    effectiveness_results: effectivenessResults,
    procedure_results: procedureResults,
    hs_results: hsResults,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}

// ============================================================================
// 6. Pure Structured CardService Card-Model Builder & Renderer (Zero innerHTML)
// ============================================================================

function safeText(value, extraSecrets = []) {
  return escapeCardText(redactSecrets(String(value ?? ""), extraSecrets));
}

function verdictBannerText(verdict, lang) {
  if (lang === "en") {
    if (verdict === "HOLD") return "[HOLD] High-risk vendor, expired statute, or verification failure detected";
    if (verdict === "WARN") return "[WARN] Manual verification or VBHN/TTHC review required";
    if (verdict === "ALLOW") return "[ALLOW] No adverse signals recorded in automated check";
    return "[INFO] No MST, legal citation, TTHC, or HS code detected in this email";
  }
  if (verdict === "HOLD") return "[HOLD] Phát hiện rủi ro cao, văn bản hết hiệu lực hoặc lỗi xác minh";
  if (verdict === "WARN") return "[WARN] Cần kiểm tra thủ công hoặc rà soát cảnh báo VBHN/TTHC";
  if (verdict === "ALLOW") return "[ALLOW] Chưa ghi nhận cảnh báo bất lợi trong lần quét tự động";
  return "[INFO] Không phát hiện MST, trích dẫn luật, mã TTHC hay mã HS trong email";
}

/**
 * Builds a pure structured CardService card model from an inspection report.
 * Every text field is secret-redacted and HTML-escaped via `escapeCardText`;
 * every external button URL is strictly filtered through `sanitizeAllowedExternalUrl`.
 * Zero `innerHTML`, zero raw HTML injection.
 *
 * @param {Object} inspection
 * @param {{ lang?: 'vi' | 'en', extraSecrets?: string[] }=} options
 * @return {{
 *   header: { title: string, subtitle: string },
 *   overallVerdict: string,
 *   sections: Array<{ header: string, widgets: Array<Object> }>
 * }}
 */
export function buildGmailCardModel(inspection, options = {}) {
  const locale = options.lang === "en" ? "en" : inspection?.lang === "en" ? "en" : "vi";
  const secrets = Array.isArray(options.extraSecrets) ? options.extraSecrets : [];
  const verdict = String(inspection?.overall_verdict || "NONE");
  const asOf = String(inspection?.as_of_date || formatVietnamTodayIsoDate());

  const sections = [];

  // Summary section
  const summaryWidgets = [
    {
      type: "decoratedText",
      topLabel: safeText(locale === "en" ? "Overall Verdict" : "Kết luận tổng hợp", secrets),
      text: safeText(verdictBannerText(verdict, locale), secrets),
      bottomLabel: safeText(
        `${locale === "en" ? "As of" : "Ngày hiệu lực"}: ${asOf} (Asia/Ho_Chi_Minh)`,
        secrets
      ),
    },
  ];
  if (inspection?.truncated || inspection?.entities_truncated) {
    summaryWidgets.push({
      type: "textParagraph",
      text: safeText(
        locale === "en"
          ? "Notice: Email input or extracted entities were capped for safety. Verify full document manually."
          : "Lưu ý: Nội dung email hoặc số mục trích xuất đã được giới hạn an toàn. Vui lòng đối chiếu đầy đủ bản gốc.",
        secrets
      ),
    });
  }
  sections.push({
    header: safeText(locale === "en" ? "Compliance Summary" : "Tổng quan rà soát", secrets),
    widgets: summaryWidgets,
  });

  // Vendor MST risk section
  const vendors = Array.isArray(inspection?.vendor_results) ? inspection.vendor_results : [];
  if (vendors.length > 0) {
    const widgets = [];
    for (const v of vendors) {
      const detailLine = v.ok
        ? `${v.official_name || v.overall_status} — ${v.tax_status_verbatim || v.reason}`
        : v.error || "Lookup failed (fail-closed HOLD)";
      widgets.push({
        type: "decoratedText",
        topLabel: safeText(`[${v.badge}] MST ${v.tax_code}`, secrets),
        text: safeText(detailLine, secrets),
        bottomLabel: safeText(
          v.block_payment
            ? locale === "en"
              ? "Action: HOLD payment pending official GDT verification"
              : "Khuyến nghị: TẠM DỪNG thanh toán — đối chiếu Tổng cục Thuế"
            : locale === "en"
              ? "Status: No adverse record"
              : "Trạng thái: Chưa ghi nhận cảnh báo bất lợi",
          secrets
        ),
      });
      if (Array.isArray(v.confirmed_signals)) {
        for (const sig of v.confirmed_signals.slice(0, 3)) {
          widgets.push({
            type: "textParagraph",
            text: safeText(
              `• [${sig.notice_type}] ${sig.notice_number} (${sig.notice_date}): ${sig.status_summary_verbatim}`,
              secrets
            ),
          });
        }
      }
      const deepLink = sanitizeAllowedExternalUrl(
        v.official_deep_links?.gdt_invoice_risk_lookup || v.official_deep_links?.gdt_taxpayer_lookup,
        { allowGovVn: true }
      );
      if (deepLink) {
        widgets.push({
          type: "button",
          text: safeText(locale === "en" ? "Verify on GDT Portal" : "Đối chiếu Cổng Thuế (GDT)", secrets),
          openLink: deepLink,
        });
      }
    }
    sections.push({
      header: safeText(locale === "en" ? "MST Vendor Risk" : "Rủi ro Nhà cung cấp (MST)", secrets),
      widgets,
    });
  }

  // Citations & VBHN section
  const citations = Array.isArray(inspection?.citation_results) ? inspection.citation_results : [];
  const effs = Array.isArray(inspection?.effectiveness_results) ? inspection.effectiveness_results : [];
  if (citations.length > 0 || effs.length > 0) {
    const widgets = [];
    for (const c of citations) {
      const warnNote = c.is_vbhn
        ? c.vbhn_warning
        : Array.isArray(c.warnings) && c.warnings.length > 0
          ? c.warnings[0]
          : "";
      widgets.push({
        type: "decoratedText",
        topLabel: safeText(`[${c.badge}] ${c.citedDocNumber}${c.citedArticle ? ` (${c.citedArticle})` : ""}`, secrets),
        text: safeText(c.ok ? `${c.label}${warnNote ? ` — ${warnNote}` : ""}` : c.error || "API error", secrets),
        bottomLabel: safeText(
          c.ok
            ? `Primary sources: ${c.operative_evidence?.length || 0} | VBHN refs: ${c.vbhn_evidence?.length || 0}`
            : "Fail-closed HOLD",
          secrets
        ),
      });
      const primaryUrl = sanitizeAllowedExternalUrl(
        c.operative_evidence?.[0]?.official_url || c.operative_evidence?.[0]?.source_url,
        { allowGovVn: true }
      );
      if (primaryUrl) {
        widgets.push({
          type: "button",
          text: safeText(locale === "en" ? "Open Primary Statute" : "Xem văn bản gốc", secrets),
          openLink: primaryUrl,
        });
      }
    }
    for (const e of effs) {
      widgets.push({
        type: "decoratedText",
        topLabel: safeText(`[${e.badge}] ${e.uri}`, secrets),
        text: safeText(
          e.ok
            ? `${e.effectiveness_status}${e.replaced_by ? ` -> ${e.replaced_by}` : ""}${e.summary ? ` — ${e.summary}` : ""}`
            : e.error || "Effectiveness error",
          secrets
        ),
      });
    }
    sections.push({
      header: safeText(
        locale === "en" ? "Legal Citations & VBHN Check" : "Xác minh Trích dẫn Luật & VBHN",
        secrets
      ),
      widgets,
    });
  }

  // TTHC Procedures section
  const procs = Array.isArray(inspection?.procedure_results) ? inspection.procedure_results : [];
  if (procs.length > 0) {
    const widgets = [];
    for (const p of procs) {
      const driftSummary =
        Array.isArray(p.drifted_bases) && p.drifted_bases.length > 0
          ? p.drifted_bases.map((d) => `[${d.drift_severity}] ${d.doc_number}: ${d.drift_message}`).join(" | ")
          : p.ok
            ? locale === "en"
              ? "No legal-basis drift detected"
              : "Chưa phát hiện lệch căn cứ pháp lý"
            : p.error || "Lookup failed";
      widgets.push({
        type: "decoratedText",
        topLabel: safeText(`[${p.badge}] TTHC ${p.procedure_code}`, secrets),
        text: safeText(p.name ? `${p.name} — ${driftSummary}` : driftSummary, secrets),
      });
      const safeDvcqg = sanitizeDvcqgUrl(p.source_url);
      if (safeDvcqg) {
        widgets.push({
          type: "button",
          text: safeText(locale === "en" ? "Open on DVCQG" : "Mở trên DVCQG", secrets),
          openLink: safeDvcqg,
        });
      }
    }
    sections.push({
      header: safeText(locale === "en" ? "DVCQG Administrative Procedures (TTHC)" : "Thủ tục hành chính (TTHC)", secrets),
      widgets,
    });
  }

  // HS Codes section
  const hsList = Array.isArray(inspection?.hs_results) ? inspection.hs_results : [];
  if (hsList.length > 0) {
    const widgets = [];
    for (const h of hsList) {
      const rateText = h.ok
        ? `${h.description_vi || h.description_en || h.code_formatted} | MFN: ${h.mfn_rate_pct ?? "N/A"}%${h.best_fta_regime ? ` | Best FTA (${h.best_fta_regime}): ${h.best_fta_rate_pct ?? "N/A"}%` : ""}`
        : h.error || "HS lookup failed";
      widgets.push({
        type: "decoratedText",
        topLabel: safeText(`[${h.badge}] HS ${h.code_formatted || h.code}`, secrets),
        text: safeText(rateText, secrets),
      });
      const safeHsUrl = sanitizeAllowedExternalUrl(h.source_url, { allowGovVn: true });
      if (safeHsUrl) {
        widgets.push({
          type: "button",
          text: safeText(locale === "en" ? "View Tariff Decree" : "Xem Nghị định biểu thuế", secrets),
          openLink: safeHsUrl,
        });
      }
    }
    sections.push({
      header: safeText(locale === "en" ? "HS / FTA Tariff Lookup" : "Tra cứu Biểu thuế HS / FTA", secrets),
      widgets,
    });
  }

  // Mandatory Bilingual Non-Professional-Advice Disclaimer Section
  sections.push({
    header: safeText(locale === "en" ? "Disclaimer" : "Lưu ý miễn trừ", secrets),
    widgets: [
      {
        type: "textParagraph",
        text: safeText(BILINGUAL_DISCLAIMER[locale], secrets),
      },
      {
        type: "textParagraph",
        text: safeText(BILINGUAL_DISCLAIMER[locale === "en" ? "vi" : "en"], secrets),
      },
    ],
  });

  return {
    header: {
      title: safeText("DOS.AI Pháp luật VN", secrets),
      subtitle: safeText(
        locale === "en"
          ? `Gmail Risk & Citation Check (${verdict})`
          : `Kiểm tra Rủi ro MST & Luật (${verdict})`,
        secrets
      ),
    },
    overallVerdict: verdict,
    sections,
  };
}

/**
 * Renders a pure CardService card model into a Google Apps Script `CardService.Card`.
 *
 * @param {Object} cardService - Google Apps Script `CardService` global (or test mock)
 * @param {ReturnType<typeof buildGmailCardModel>} cardModel
 * @return {Object}
 */
export function renderCardFromModel(cardService, cardModel) {
  const builder = cardService.newCardBuilder();
  builder.setHeader(
    cardService
      .newCardHeader()
      .setTitle(cardModel.header.title)
      .setSubtitle(cardModel.header.subtitle)
  );

  for (const sec of cardModel.sections) {
    const section = cardService.newCardSection().setHeader(sec.header);
    for (const w of sec.widgets) {
      if (w.type === "decoratedText") {
        const dt = cardService.newDecoratedText().setText(w.text).setWrapText(true);
        if (w.topLabel) dt.setTopLabel(w.topLabel);
        if (w.bottomLabel) dt.setBottomLabel(w.bottomLabel);
        section.addWidget(dt);
      } else if (w.type === "textParagraph") {
        section.addWidget(cardService.newTextParagraph().setText(w.text));
      } else if (w.type === "button" && w.openLink) {
        const safeUrl = sanitizeAllowedExternalUrl(w.openLink, { allowGovVn: true });
        if (safeUrl) {
          section.addWidget(
            cardService
              .newTextButton()
              .setText(w.text)
              .setOpenLink(cardService.newOpenLink().setUrl(safeUrl))
          );
        }
      }
    }
    builder.addSection(section);
  }

  return builder.build();
}
