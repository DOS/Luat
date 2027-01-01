/**
 * Zero-dependency Vietnam HR, Labor Contract & Social Insurance (BHXH 41/2024/QH15)
 * Compliance Engine (`examples/vn-hr-labor-bhxh-compliance/src/auditor.mjs`).
 *
 * Audits:
 * 1. Labor contract templates & HR policies (`.md`, `.txt`)
 * 2. JSON employee / onboarding batches (`worker_type`: `full_time` | `part_time` |
 *    `enterprise_manager_no_salary` | `household_business_owner`)
 *
 * Canonical DOS Legal Core REST v1 endpoints (`https://api.dos.ai/v1/law`, per `docs/openapi-v1.yaml`):
 * - `POST /v1/law/citations/verify`
 * - `POST /v1/law/effectiveness`
 * - `POST /v1/law/compliance/impact` (server-bound tenant identity via Bearer token only)
 * - `GET  /v1/law/templates`
 *
 * Deterministic `--offline` mode provides point-in-time fixtures for:
 * - Social Insurance Law `58/2014/QH13` (expired `2025-07-01`) -> `41/2024/QH15` (effective `2025-07-01`)
 * - Base salary / BHXH reference level Decree `73/2024/NĐ-CP` (2,340,000 VND, expired `2026-07-01`) -> `161/2026/NĐ-CP` (2,530,000 VND, effective `2026-07-01`)
 * - Labor Code `45/2019/QH14` & Decree `145/2020/NĐ-CP` (probation, overtime, termination/notice)
 * - `#545` Decree `01/2021/NĐ-CP` (expired `2025-07-01`) -> `168/2025/NĐ-CP` (effective `2025-07-01`)
 * - Consolidated VBHN (*Văn bản hợp nhất*) non-operative primary-source separation
 *
 * @license Apache-2.0
 */

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { extname } from "node:path";
import {
  assertSafeWorkspaceRoot,
  BILINGUAL_DISCLAIMER,
  buildLuatAppUriUrl,
  DEFAULT_DOS_LAW_BASE_URL,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  fetchJsonStrict,
  formatVietnamIsoDate,
  isConsolidatedVbhn,
  MAX_BATCH_EMPLOYEES,
  MAX_DOCUMENT_BYTES,
  PACKAGE_VERSION,
  partitionOperativeAndVbhn,
  redactObjectDeep,
  redactSecrets,
  resolveSafeWorkspacePath,
  sanitizeOfficialLegalUrl,
  TOOL_NAME,
  validateCanonicalUri,
  validateCanonicalUriSyntax,
  validateDosLawBaseUrl,
  validateIsoDate,
  VBHN_WARNING,
} from "./security.mjs";

export const BHXH_LAW_41_2024_EFFECTIVE_DATE = "2025-07-01";
export const RES_17_2022_EFFECTIVE_DATE = "2022-04-01";
export const DECREE_168_2025_EFFECTIVE_DATE = "2025-07-01";
export const DECREE_161_2026_EFFECTIVE_DATE = "2026-07-01";
export const BHXH_REFERENCE_LEVEL_2024_VND = 2_340_000; // Decree 73/2024/NĐ-CP base salary (through 2026-06-30) / Art. 7 & 141 Law 41/2024/QH15
export const BHXH_REFERENCE_LEVEL_2026_VND = 2_530_000; // Decree 161/2026/NĐ-CP Art. 3(2) base salary (from 2026-07-01) / Art. 7 & 141 Law 41/2024/QH15
export const DEFAULT_BHXH_REFERENCE_LEVEL_VND = BHXH_REFERENCE_LEVEL_2026_VND; // Prefer resolveBhxhReferenceLevel(asOfDate)

/**
 * Resolves the statutory BHXH reference level and base-salary decree in force on `asOfDate`.
 * Pre-2026-07-01: 2,340,000 VND/month (Decree 73/2024/NĐ-CP).
 * From 2026-07-01: 2,530,000 VND/month (Decree 161/2026/NĐ-CP Art. 3(2); Art. 6(2) ends Decree 73/2024/NĐ-CP).
 */
export function resolveBhxhReferenceLevel(asOfDate) {
  const validDate = asOfDate ? validateIsoDate(asOfDate, "as_of_date") : formatVietnamIsoDate(new Date());
  if (validDate >= DECREE_161_2026_EFFECTIVE_DATE) {
    return Object.freeze({
      amountVnd: BHXH_REFERENCE_LEVEL_2026_VND,
      decreeDocNumber: "161/2026/NĐ-CP",
      decreeUri: "vn/nd/2026/161-nd-cp",
      effectiveFrom: DECREE_161_2026_EFFECTIVE_DATE,
    });
  }
  return Object.freeze({
    amountVnd: BHXH_REFERENCE_LEVEL_2024_VND,
    decreeDocNumber: "73/2024/NĐ-CP",
    decreeUri: "vn/nd/2024/73-nd-cp",
    effectiveFrom: "2024-07-01",
  });
}

export function resolveBhxhReferenceLevelVnd(asOfDate) {
  return resolveBhxhReferenceLevel(asOfDate).amountVnd;
}
export const MAX_MONTHLY_OVERTIME_HOURS = 40;
export const MAX_MONTHLY_OVERTIME_HOURS_RES_17 = 60; // Resolution 17/2022/UBTVQH15 (conditional)
export const MAX_ANNUAL_OVERTIME_HOURS_STANDARD = 200;
export const MAX_ANNUAL_OVERTIME_HOURS_SPECIAL = 300;
export const MAX_SALARY_VND = 1e12;
export const MAX_LIVE_CITATIONS_PER_AUDIT = 100;

export const SEVERITY_RANK = Object.freeze({
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  none: 0,
});

export const WORKER_TYPES = Object.freeze([
  "full_time",
  "part_time",
  "enterprise_manager_no_salary",
  "household_business_owner",
]);
const WORKER_TYPE_SET = new Set(WORKER_TYPES);

export const QUALIFICATION_TIERS = Object.freeze({
  enterprise_executive: 180,
  college_or_higher: 60,
  vocational_intermediate: 30,
  other: 6,
});

const HKD_PRESUMPTIVE_PHASEIN_DATE = "2029-07-01";
const VALID_HKD_TAX_METHODS = new Set(["declaration", "presumptive", "unknown"]);
const VALID_ENTITY_TYPES = new Set([
  "sme",
  "hkd",
  "llc",
  "jsc",
  "fdi",
  "individual",
  "other",
]);
const VALID_VERIFY_VERDICTS = new Set([
  "supported",
  "partially_supported",
  "contradicted",
  "not_found",
  "expired",
]);
const VALID_EFFECTIVENESS_STATUSES = new Set([
  "effective",
  "amended",
  "expired",
  "not_yet_effective",
]);

export const OFFLINE_STATUTE_FIXTURES = Object.freeze({
  "58/2014/QH13": Object.freeze({
    doc_number: "58/2014/QH13",
    canonical_uri: "vn/luat/2014/58-2014-qh13",
    title: "Luật Bảo hiểm xã hội 2014 (hết hiệu lực từ 01/07/2025)",
    valid_from: "2016-01-01",
    expired_on: "2025-07-01",
    replaced_by_doc_number: "41/2024/QH15",
    replaced_by_uri: "vn/luat/2024/41-2024-qh15",
    is_vbhn: false,
  }),
  "41/2024/QH15": Object.freeze({
    doc_number: "41/2024/QH15",
    canonical_uri: "vn/luat/2024/41-2024-qh15",
    title: "Luật Bảo hiểm xã hội 2024 (hiệu lực từ 01/07/2025)",
    valid_from: "2025-07-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "45/2019/QH14": Object.freeze({
    doc_number: "45/2019/QH14",
    canonical_uri: "vn/bl/2019/45-2019-qh14",
    uri_aliases: Object.freeze(["vn/luat/2019/45-2019-qh14"]),
    title: "Bộ luật Lao động 2019",
    valid_from: "2021-01-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "10/2012/QH13": Object.freeze({
    doc_number: "10/2012/QH13",
    canonical_uri: "vn/bl/2012/10-2012-qh13",
    uri_aliases: Object.freeze(["vn/luat/2012/10-2012-qh13"]),
    title: "Bộ luật Lao động 2012 (đã hết hiệu lực)",
    valid_from: "2013-05-01",
    expired_on: "2021-01-01",
    replaced_by_doc_number: "45/2019/QH14",
    replaced_by_uri: "vn/bl/2019/45-2019-qh14",
    is_vbhn: false,
  }),
  "145/2020/NĐ-CP": Object.freeze({
    doc_number: "145/2020/NĐ-CP",
    canonical_uri: "vn/nd/2020/145-nd-cp",
    title: "Nghị định quy định chi tiết và hướng dẫn thi hành một số điều của Bộ luật Lao động về điều kiện lao động và quan hệ lao động",
    valid_from: "2021-02-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "01/2021/NĐ-CP": Object.freeze({
    doc_number: "01/2021/NĐ-CP",
    canonical_uri: "vn/nd/2021/01-nd-cp",
    title: "Nghị định về đăng ký doanh nghiệp (hết hiệu lực từ 01/07/2025)",
    valid_from: "2021-01-04",
    expired_on: "2025-07-01",
    replaced_by_doc_number: "168/2025/NĐ-CP",
    replaced_by_uri: "vn/nd/2025/168-nd-cp",
    is_vbhn: false,
  }),
  "168/2025/NĐ-CP": Object.freeze({
    doc_number: "168/2025/NĐ-CP",
    canonical_uri: "vn/nd/2025/168-nd-cp",
    title: "Nghị định về đăng ký doanh nghiệp (thay thế NĐ 01/2021/NĐ-CP từ 01/07/2025)",
    valid_from: "2025-07-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "59/2020/QH14": Object.freeze({
    doc_number: "59/2020/QH14",
    canonical_uri: "vn/luat/2020/59-2020-qh14",
    title: "Luật Doanh nghiệp 2020",
    valid_from: "2021-01-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "73/2024/NĐ-CP": Object.freeze({
    doc_number: "73/2024/NĐ-CP",
    canonical_uri: "vn/nd/2024/73-nd-cp",
    title: "Nghị định quy định mức lương cơ sở (2.340.000 đồng/tháng) và chế độ tiền thưởng (hết hiệu lực từ 01/07/2026)",
    valid_from: "2024-07-01",
    expired_on: "2026-07-01",
    replaced_by_doc_number: "161/2026/NĐ-CP",
    replaced_by_uri: "vn/nd/2026/161-nd-cp",
    is_vbhn: false,
  }),
  "161/2026/NĐ-CP": Object.freeze({
    doc_number: "161/2026/NĐ-CP",
    canonical_uri: "vn/nd/2026/161-nd-cp",
    title: "Nghị định quy định mức lương cơ sở (2.530.000 đồng/tháng) và chế độ tiền thưởng (thay thế NĐ 73/2024/NĐ-CP từ 01/07/2026)",
    valid_from: "2026-07-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "158/2025/NĐ-CP": Object.freeze({
    doc_number: "158/2025/NĐ-CP",
    canonical_uri: "vn/nd/2025/158-nd-cp",
    title: "Nghị định quy định chi tiết và hướng dẫn thi hành một số điều của Luật Bảo hiểm xã hội về BHXH bắt buộc",
    valid_from: "2025-07-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "19/VBHN-VPQH": Object.freeze({
    doc_number: "19/VBHN-VPQH",
    canonical_uri: "vn/vbhn/2019/19-vbhn-vpqh",
    title: "Văn bản hợp nhất tham khảo (không phải văn bản quy phạm pháp luật gốc)",
    valid_from: "2019-12-31",
    expired_on: null,
    is_vbhn: true,
    primary_doc_number: "45/2019/QH14 & 41/2024/QH15",
    primary_uri: "vn/bl/2019/45-2019-qh14",
  }),
  "02/VBHN-BLĐTBXH": Object.freeze({
    doc_number: "02/VBHN-BLĐTBXH",
    canonical_uri: "vn/vbhn/2023/02-vbhn-bldtbxh",
    title: "Văn bản hợp nhất quy định hướng dẫn Bộ luật Lao động (chỉ mang tính biên tập tham khảo)",
    valid_from: "2023-03-01",
    expired_on: null,
    is_vbhn: true,
    primary_doc_number: "145/2020/NĐ-CP",
    primary_uri: "vn/nd/2020/145-nd-cp",
  }),
});

export const OFFLINE_HR_TEMPLATES = Object.freeze([
  Object.freeze({
    id: "curated:vn-labor-contract-definite-term",
    title: "Mẫu Hợp đồng lao động xác định thời hạn (BLLĐ 45/2019/QH14 & Luật BHXH 41/2024/QH15)",
    form_code: "HDLD-XDTH-2025",
    source_type: "curated_contract",
    domain: "labor",
    issuing_body: "DOS Legal Core Curated Templates",
    legal_basis_doc_uri: "vn/bl/2019/45-2019-qh14",
    legal_basis_doc_number: "45/2019/QH14",
    effectiveness_status: "valid",
    download_url: "https://luat.app/templates/curated:vn-labor-contract-definite-term",
    file_type: "docx",
    reader_node_uri: "vn/bl/2019/45-2019-qh14/art-20",
    procedure_code: null,
    updated_at: "2025-07-01T00:00:00Z",
  }),
  Object.freeze({
    id: "proc:tk1-ts-bhxh-2025",
    title: "Tờ khai tham gia, điều chỉnh thông tin BHXH, BHYT (Mẫu TK1-TS — Luật BHXH 41/2024/QH15)",
    form_code: "TK1-TS",
    source_type: "procedure_attachment",
    domain: "social_insurance",
    issuing_body: "Bảo hiểm xã hội Việt Nam",
    legal_basis_doc_uri: "vn/luat/2024/41-2024-qh15",
    legal_basis_doc_number: "41/2024/QH15",
    effectiveness_status: "valid",
    download_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html",
    file_type: "docx",
    reader_node_uri: "vn/luat/2024/41-2024-qh15/art-2",
    procedure_code: "1.001193",
    updated_at: "2025-07-01T00:00:00Z",
  }),
]);

const URI_TO_DOC_MAP = (() => {
  const map = new Map();
  for (const [docNum, fixture] of Object.entries(OFFLINE_STATUTE_FIXTURES)) {
    map.set(fixture.canonical_uri, fixture);
    if (Array.isArray(fixture.uri_aliases)) {
      for (const alias of fixture.uri_aliases) {
        map.set(alias.toLowerCase(), fixture);
      }
    }
    if (fixture.canonical_uri.startsWith("vn/nd/")) {
      const parts = fixture.canonical_uri.split("/");
      if (parts.length === 4) {
        const alias = `vn/nd/${parts[2]}/${parts[3].replace("-nd-cp", `-${parts[2]}-nd-cp`)}`;
        if (alias !== fixture.canonical_uri) {
          map.set(alias, fixture);
        }
      }
    }
    map.set(docNum.toUpperCase(), fixture);
    map.set(docNum.toUpperCase().replace(/\/NĐ-CP$/, "/ND-CP"), fixture);
  }
  return map;
})();

const STATUTORY_NUMBER_RE =
  /(?<!\d)(\d{1,4}\/\d{4}\/(?:QH\d{1,2}|N[ĐD]-CP|TT-[A-ZĐ0-9-]{2,24}|TTLT-[A-ZĐ0-9-]{2,40}|Q[ĐD]-[A-ZĐ0-9-]{2,24}|NQ-[A-ZĐ0-9-]{2,24}|PL-[A-ZĐ0-9-]{2,24}|CT-[A-ZĐ0-9-]{2,24}|VBHN-[A-ZĐ0-9-]{2,24}|UBTVQH\d{1,2})|\d{1,5}\/(?:VBHN|Q[ĐD]|CT|NQ)-[A-ZĐ0-9-]{2,24})(?![\p{L}\p{N}-])/giu;
const PRECEDING_ARTICLE_RE = /([ĐđDd]i[eề]u\s+\d+[a-z]?)(?![\p{L}\p{N}])/giu;
const CANONICAL_URI_RE =
  /\b(vn\/[a-z0-9-]+\/\d{4}\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)*)\b/gi;

function normalizeDocNumber(raw) {
  return String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/\/ND-CP$/, "/NĐ-CP")
    .replace(/\/QD-/, "/QĐ-");
}

function normalizeCitationText(text) {
  return String(text ?? "")
    .normalize("NFC")
    .replace(/[\u00AD\u001F]/g, "")
    .replace(/[\u2010\u2011\u2012\u2212\u001E]/g, "-")
    .replace(/\u00D0/g, "Đ")
    .replace(/\u00F0/g, "đ");
}

function normalizeForMatch(text) {
  return normalizeCitationText(text).toLowerCase().replace(/\s+/g, " ");
}

function lookupOfflineFixture(citation) {
  if (citation.canonicalUri) {
    const uri = citation.canonicalUri.toLowerCase();
    if (URI_TO_DOC_MAP.has(uri)) return URI_TO_DOC_MAP.get(uri);
    for (const [baseUri, fixture] of URI_TO_DOC_MAP.entries()) {
      if (baseUri.startsWith("vn/") && uri.startsWith(`${baseUri}/`)) {
        return fixture;
      }
    }
  }
  if (citation.citedDocNumber) {
    const key = normalizeDocNumber(citation.citedDocNumber);
    if (OFFLINE_STATUTE_FIXTURES[key]) return OFFLINE_STATUTE_FIXTURES[key];
    if (URI_TO_DOC_MAP.has(key)) return URI_TO_DOC_MAP.get(key);
  }
  return null;
}

/**
 * Extracts Vietnamese statutory numbers and Canonical ELI/AKN URIs from lines of text.
 * Linear-time and ReDoS-safe.
 *
 * @param {string[]} lines
 * @returns {{ all: object[], operative: object[], consolidatedVbhn: object[] }}
 */
export function extractLegalCitations(lines) {
  const all = [];
  const seen = new Set();

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = normalizeCitationText(lines[i] ?? "");
    const lineNum = i + 1;
    const excerpt = rawLine.trim().slice(0, 320);

    // 1. Canonical ELI/AKN URIs
    CANONICAL_URI_RE.lastIndex = 0;
    let uriMatch;
    while ((uriMatch = CANONICAL_URI_RE.exec(rawLine)) !== null) {
      const candidate = uriMatch[1].toLowerCase();
      const dedupeKey = `uri:${lineNum}:${candidate}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const syntaxError = validateCanonicalUriSyntax(candidate);
      all.push({
        kind: "canonical_uri",
        raw: uriMatch[1],
        canonicalUri: candidate,
        citedDocNumber: null,
        citedArticle: null,
        line: lineNum,
        claimText: excerpt,
        invalidSyntax: Boolean(syntaxError),
        syntaxError,
        isVbhn: isConsolidatedVbhn(candidate),
      });
    }

    // 2. Vietnamese statutory document numbers
    STATUTORY_NUMBER_RE.lastIndex = 0;
    let docMatch;
    let lastDocEnd = 0;
    while ((docMatch = STATUTORY_NUMBER_RE.exec(rawLine)) !== null) {
      const docNumber = normalizeDocNumber(docMatch[1]);
      const dedupeKey = `doc:${lineNum}:${docNumber}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const prefixStart = Math.max(lastDocEnd, docMatch.index - 40);
      const prefixWindow = rawLine.slice(prefixStart, docMatch.index);
      lastDocEnd = docMatch.index + docMatch[0].length;
      let citedArticle = null;
      PRECEDING_ARTICLE_RE.lastIndex = 0;
      let artMatch;
      while ((artMatch = PRECEDING_ARTICLE_RE.exec(prefixWindow)) !== null) {
        citedArticle = artMatch[1];
      }

      all.push({
        kind: "doc_number",
        raw: docMatch[1],
        citedDocNumber: docNumber,
        citedArticle,
        canonicalUri: null,
        line: lineNum,
        claimText: excerpt,
        invalidSyntax: false,
        syntaxError: null,
        isVbhn: isConsolidatedVbhn(docNumber),
      });
    }
  }

  const partitioned = partitionOperativeAndVbhn(all);
  return {
    all,
    operative: partitioned.operative,
    consolidatedVbhn: partitioned.consolidatedVbhn,
  };
}

/**
 * Evaluates a single citation deterministically in `--offline` mode at `asOfDate`.
 */
export function verifyCitationOffline(citation, asOfDate) {
  const validDate = validateIsoDate(asOfDate, "as_of_date");

  if (citation.invalidSyntax) {
    return {
      ...citation,
      mode: "offline",
      asOfDate: validDate,
      verdict: "invalid_syntax",
      status: "INVALID_SYNTAX",
      severity: "high",
      verified: false,
      superseded: false,
      isVbhn: Boolean(citation.isVbhn),
      resolvedUrl: null,
      warnings: [citation.syntaxError || "Invalid canonical ELI/AKN URI syntax."],
      finding: {
        source: "citation",
        ruleId: "citation-invalid-uri",
        category: "citation_verification",
        severity: "high",
        line: citation.line || 1,
        employeeId: citation.employeeId || null,
        employeeIndex: citation.employeeIndex ?? null,
        excerpt: citation.claimText || citation.raw,
        title: {
          en: `Invalid canonical legal URI: ${citation.raw}`,
          vi: `Canonical URI pháp luật không hợp lệ: ${citation.raw}`,
        },
        riskSummary: {
          en: citation.syntaxError || "Canonical URI does not conform to vn/{doc_type}/{year}/{slug}.",
          vi: `Định dạng Canonical URI không hợp lệ (${citation.syntaxError || "sai cấu trúc ELI/AKN"}).`,
        },
        remediation: {
          en: "Replace with a valid canonical URI (vn/{doc_type}/{year}/{slug}) verified via DOS Legal API.",
          vi: "Sửa lại theo chuẩn Canonical URI (vn/{doc_type}/{year}/{slug}) đã xác minh trên https://luat.app/.",
        },
      },
    };
  }

  const fixture = lookupOfflineFixture(citation);
  const isVbhn = Boolean(citation.isVbhn || fixture?.is_vbhn || isConsolidatedVbhn(citation));

  if (isVbhn) {
    const resolvedUrl = fixture?.canonical_uri
      ? buildLuatAppUriUrl(fixture.canonical_uri)
      : citation.canonicalUri && !validateCanonicalUriSyntax(citation.canonicalUri)
        ? buildLuatAppUriUrl(citation.canonicalUri)
        : null;
    const primaryHint = fixture?.primary_doc_number
      ? ` Cite operative primary statute(s) ${fixture.primary_doc_number} instead.`
      : "";
    return {
      ...citation,
      mode: "offline",
      asOfDate: validDate,
      docNumber: citation.citedDocNumber || fixture?.doc_number || null,
      canonicalUri: citation.canonicalUri || fixture?.canonical_uri || null,
      title: fixture?.title || "Văn bản hợp nhất (VBHN)",
      verdict: "vbhn_reference_only",
      status: "VBHN_NON_OPERATIVE",
      severity: "medium",
      verified: Boolean(fixture),
      superseded: false,
      isVbhn: true,
      operativeEvidence: [],
      vbhnEvidence: fixture ? [fixture] : [],
      resolvedUrl,
      warnings: [`${VBHN_WARNING.en}${primaryHint}`],
      finding: {
        source: "citation",
        ruleId: "citation-vbhn-non-operative",
        category: "citation_verification",
        severity: "medium",
        line: citation.line || 1,
        employeeId: citation.employeeId || null,
        employeeIndex: citation.employeeIndex ?? null,
        excerpt: citation.claimText || citation.raw,
        title: {
          en: `Consolidated VBHN citation (${citation.citedDocNumber || citation.raw}) is a non-operative editorial reference`,
          vi: `Trích dẫn Văn bản hợp nhất (${citation.citedDocNumber || citation.raw}) không thay thế văn bản quy phạm gốc`,
        },
        riskSummary: {
          en: `${VBHN_WARNING.en}${primaryHint}`,
          vi: `${VBHN_WARNING.vi}${fixture?.primary_doc_number ? ` Cần viện dẫn trực tiếp ${fixture.primary_doc_number}.` : ""}`,
        },
        remediation: {
          en: fixture?.primary_doc_number
            ? `Replace VBHN citation with operative primary statute(s): ${fixture.primary_doc_number}.`
            : "Replace VBHN citation with the operative primary Law/Decree/Circular and amending statutes.",
          vi: fixture?.primary_doc_number
            ? `Thay trích dẫn VBHN bằng văn bản quy phạm gốc: ${fixture.primary_doc_number}.`
            : "Thay trích dẫn VBHN bằng Luật/Nghị định/Thông tư gốc và các văn bản sửa đổi, bổ sung.",
        },
      },
    };
  }

  if (fixture) {
    const resolvedUrl = buildLuatAppUriUrl(fixture.canonical_uri);
    const replacementUrl = fixture.replaced_by_uri
      ? buildLuatAppUriUrl(fixture.replaced_by_uri)
      : null;

    if (fixture.valid_from && validDate < fixture.valid_from) {
      return {
        ...citation,
        mode: "offline",
        asOfDate: validDate,
        docNumber: fixture.doc_number,
        canonicalUri: citation.canonicalUri || fixture.canonical_uri,
        title: fixture.title,
        verdict: "not_yet_effective",
        status: "NOT_YET_EFFECTIVE",
        severity: "high",
        verified: true,
        superseded: false,
        isVbhn: false,
        operativeEvidence: [fixture],
        vbhnEvidence: [],
        resolvedUrl,
        warnings: [
          `${fixture.doc_number} is not yet effective on ${validDate} (effective from ${fixture.valid_from}).`,
        ],
        finding: {
          source: "citation",
          ruleId: "citation-not-yet-effective",
          category: "citation_verification",
          severity: "high",
          line: citation.line || 1,
          employeeId: citation.employeeId || null,
          employeeIndex: citation.employeeIndex ?? null,
          excerpt: citation.claimText || citation.raw,
          title: {
            en: `Citation ${fixture.doc_number} is not yet effective as of ${validDate}`,
            vi: `Văn bản ${fixture.doc_number} chưa có hiệu lực tại ngày ${validDate}`,
          },
          riskSummary: {
            en: `${fixture.doc_number} (${fixture.title}) takes effect on ${fixture.valid_from}, after as_of_date ${validDate}.`,
            vi: `${fixture.doc_number} (${fixture.title}) chỉ có hiệu lực từ ${fixture.valid_from} (sau ngày kiểm tra ${validDate}).`,
          },
          remediation: {
            en: `Cite the statute operative on ${validDate} or align effective dates with ${fixture.valid_from}.`,
            vi: `Trích dẫn văn bản đang có hiệu lực tại ${validDate} hoặc điều chỉnh ngày hiệu lực từ ${fixture.valid_from}.`,
          },
        },
      };
    }

    if (fixture.expired_on && validDate >= fixture.expired_on) {
      const replacementText = fixture.replaced_by_doc_number
        ? ` (replaced by ${fixture.replaced_by_doc_number} effective ${fixture.expired_on})`
        : ` (expired on ${fixture.expired_on})`;
      return {
        ...citation,
        mode: "offline",
        asOfDate: validDate,
        docNumber: fixture.doc_number,
        canonicalUri: citation.canonicalUri || fixture.canonical_uri,
        title: fixture.title,
        verdict: "expired",
        status: "EXPIRED_SUPERSEDED",
        severity: "critical",
        verified: true,
        superseded: Boolean(fixture.replaced_by_doc_number),
        replacedByDocNumber: fixture.replaced_by_doc_number || null,
        replacedByUri: fixture.replaced_by_uri || null,
        replacementUrl,
        isVbhn: false,
        operativeEvidence: [fixture],
        vbhnEvidence: [],
        resolvedUrl,
        warnings: [`${fixture.doc_number} is expired as of ${validDate}${replacementText}.`],
        finding: {
          source: "citation",
          ruleId: "citation-expired-superseded",
          category: "citation_verification",
          severity: "critical",
          line: citation.line || 1,
          employeeId: citation.employeeId || null,
          employeeIndex: citation.employeeIndex ?? null,
          excerpt: citation.claimText || citation.raw,
          title: {
            en: `Expired/superseded statute cited: ${fixture.doc_number}${fixture.replaced_by_doc_number ? ` -> ${fixture.replaced_by_doc_number}` : ""}`,
            vi: `Trích dẫn văn bản đã hết hiệu lực/bị thay thế: ${fixture.doc_number}${fixture.replaced_by_doc_number ? ` -> ${fixture.replaced_by_doc_number}` : ""}`,
          },
          riskSummary: {
            en: `${fixture.doc_number} expired on ${fixture.expired_on}${replacementText}.`,
            vi: `${fixture.doc_number} đã hết hiệu lực từ ${fixture.expired_on}${fixture.replaced_by_doc_number ? ` (được thay thế bởi ${fixture.replaced_by_doc_number})` : ""}.`,
          },
          remediation: {
            en: fixture.replaced_by_doc_number
              ? `Update citation from ${fixture.doc_number} to ${fixture.replaced_by_doc_number} (${fixture.replaced_by_uri}).`
              : `Remove expired citation ${fixture.doc_number} and cite the currently effective statute.`,
            vi: fixture.replaced_by_doc_number
              ? `Cập nhật trích dẫn từ ${fixture.doc_number} sang ${fixture.replaced_by_doc_number} (${fixture.replaced_by_uri}).`
              : `Loại bỏ trích dẫn đã hết hiệu lực ${fixture.doc_number} và thay bằng văn bản đang có hiệu lực.`,
          },
        },
      };
    }

    return {
      ...citation,
      mode: "offline",
      asOfDate: validDate,
      docNumber: fixture.doc_number,
      canonicalUri: citation.canonicalUri || fixture.canonical_uri,
      title: fixture.title,
      verdict: "supported",
      status: "EFFECTIVE",
      severity: null,
      verified: true,
      superseded: false,
      isVbhn: false,
      operativeEvidence: [fixture],
      vbhnEvidence: [],
      resolvedUrl,
      warnings: [],
      finding: null,
    };
  }

  return {
    ...citation,
    mode: "offline",
    asOfDate: validDate,
    docNumber: citation.citedDocNumber || citation.raw,
    canonicalUri: citation.canonicalUri || null,
    title: null,
    verdict: "unverified_offline",
    status: "UNVERIFIED_OFFLINE",
    severity: "low",
    verified: false,
    superseded: false,
    isVbhn: false,
    operativeEvidence: [],
    vbhnEvidence: [],
    resolvedUrl:
      citation.canonicalUri && !validateCanonicalUriSyntax(citation.canonicalUri)
        ? buildLuatAppUriUrl(citation.canonicalUri)
        : null,
    warnings: [
      `Citation ${citation.citedDocNumber || citation.raw} is not in the offline fixture set; run live verification against https://api.dos.ai/v1/law.`,
    ],
    finding: {
      source: "citation",
      ruleId: "citation-unverified-offline",
      category: "citation_verification",
      severity: "low",
      line: citation.line || 1,
      employeeId: citation.employeeId || null,
      employeeIndex: citation.employeeIndex ?? null,
      excerpt: citation.claimText || citation.raw,
      title: {
        en: `Citation ${citation.citedDocNumber || citation.raw} requires live DOS Legal API verification`,
        vi: `Trích dẫn ${citation.citedDocNumber || citation.raw} cần xác minh trực tuyến qua DOS Legal API`,
      },
      riskSummary: {
        en: "Offline fixture table does not cover this document number; run without --offline using DOS_API_KEY.",
        vi: "Bộ dữ liệu ngoại tuyến chưa có văn bản này; hãy chạy chế độ trực tuyến với DOS_API_KEY để xác minh chính thức.",
      },
      remediation: {
        en: "Verify statutory status via POST /v1/law/citations/verify on https://api.dos.ai/v1/law or https://luat.app/.",
        vi: "Xác minh hiệu lực qua POST /v1/law/citations/verify tại https://api.dos.ai/v1/law hoặc trên https://luat.app/.",
      },
    },
  };
}

/**
 * Deterministic offline BHXH Law 58/2014/QH13 -> 41/2024/QH15 regulatory impact summary.
 */
export function buildOfflineBhxhImpact({
  dateA = "2025-06-30",
  dateB = "2026-07-01",
  entityProfile = { entity_type: "llc", employee_count: 50 },
} = {}) {
  const validA = validateIsoDate(dateA, "date_a");
  const validB = validateIsoDate(dateB, "date_b");
  if (validA > validB) {
    throw new Error(`date_a (${validA}) must be <= date_b (${validB})`);
  }
  const crossesTransition =
    validA < BHXH_LAW_41_2024_EFFECTIVE_DATE && validB >= BHXH_LAW_41_2024_EFFECTIVE_DATE;
  const crossesDecree161 =
    validA < DECREE_161_2026_EFFECTIVE_DATE && validB >= DECREE_161_2026_EFFECTIVE_DATE;
  const refAtB = resolveBhxhReferenceLevel(validB);
  const formattedRefAtB = refAtB.amountVnd.toLocaleString("en-US");
  const modifiedObligations = [];
  if (crossesTransition) {
    modifiedObligations.push({
      rule_code: "BHXH-REFERENCE-LEVEL",
      domain: "social_insurance",
      change_summary: crossesDecree161
        ? `Statutory base salary transitions to BHXH reference level (mức tham chiếu, 2,340,000 VND/month under Decree 73/2024/NĐ-CP through 2026-06-30; ${formattedRefAtB} VND/month under Decree ${refAtB.decreeDocNumber} Art. 3(2) from 2026-07-01; Art. 7 & Art. 141 Law 41/2024/QH15).`
        : `Statutory base salary transitions to BHXH reference level (mức tham chiếu, anchored at ${formattedRefAtB} VND/month under Art. 7 & Art. 141 Law 41/2024/QH15 and Decree ${refAtB.decreeDocNumber}).`,
    });
  } else if (crossesDecree161) {
    modifiedObligations.push({
      rule_code: "BHXH-REFERENCE-LEVEL",
      domain: "social_insurance",
      change_summary: `Statutory base salary / BHXH reference level (mức tham chiếu) increases from 2,340,000 VND/month (Decree 73/2024/NĐ-CP, repealed 2026-07-01) to ${formattedRefAtB} VND/month (Decree ${refAtB.decreeDocNumber} Art. 3(2), effective 2026-07-01).`,
    });
  }

  const affectedRuleCodes = [
    ...(crossesTransition
      ? [
          "BHXH-41-2024-PART-TIME",
          "BHXH-41-2024-NON-SALARIED-MANAGER",
          "BHXH-41-2024-HKD-OWNER",
        ]
      : []),
    ...(crossesTransition || crossesDecree161 ? ["BHXH-REFERENCE-LEVEL"] : []),
  ];

  const actionItems = [];
  if (crossesTransition) {
    actionItems.push(
      "Replace all labor contract and HR handbook citations of Law 58/2014/QH13 with Law 41/2024/QH15 (effective 2025-07-01)."
    );
    actionItems.push(
      crossesDecree161
        ? `Audit part-time workers (>= 1 month contract) earning >= 2,340,000 VND/month for 2025-07-01 to 2026-06-30 (Decree 73/2024/NĐ-CP) and >= ${formattedRefAtB} VND/month from 2026-07-01 (Decree ${refAtB.decreeDocNumber}) and enroll them in compulsory BHXH.`
        : `Audit part-time workers (>= 1 month contract) earning >= ${formattedRefAtB} VND/month (${refAtB.decreeDocNumber}) and enroll them in compulsory BHXH.`
    );
    actionItems.push(
      "Audit non-salaried enterprise managers and registered household business owners for compulsory BHXH registration."
    );
    actionItems.push(
      "Update corporate registration references from Decree 01/2021/NĐ-CP to Decree 168/2025/NĐ-CP (#545)."
    );
  }
  if (crossesDecree161) {
    actionItems.push(
      `Replace Decree 73/2024/NĐ-CP (2,340,000 VND/month, ended 2026-07-01 by Art. 6(2)) with Decree 161/2026/NĐ-CP (${formattedRefAtB} VND/month from 2026-07-01, Art. 3(2)).`
    );
  }
  if (actionItems.length === 0) {
    actionItems.push("Continue monitoring implementing decrees and circulars for Law 41/2024/QH15.");
  }

  const transitionNotes = [
    "Law 58/2014/QH13 expired on 2025-07-01 and was replaced by Social Insurance Law 41/2024/QH15.",
    ...(validB >= DECREE_161_2026_EFFECTIVE_DATE
      ? [
          "Decree 73/2024/NĐ-CP (2,340,000 VND/month) ended on 2026-07-01 and was replaced by Decree 161/2026/NĐ-CP (2,530,000 VND/month, Art. 3(2) & Art. 6(2)).",
        ]
      : []),
  ];

  const operativeAmendingActs = [
    {
      doc_uri: "vn/luat/2024/41-2024-qh15",
      doc_number: "41/2024/QH15",
      effective_date: BHXH_LAW_41_2024_EFFECTIVE_DATE,
    },
    ...(crossesDecree161 || validB >= DECREE_161_2026_EFFECTIVE_DATE
      ? [
          {
            doc_uri: "vn/nd/2026/161-nd-cp",
            doc_number: "161/2026/NĐ-CP",
            effective_date: DECREE_161_2026_EFFECTIVE_DATE,
          },
        ]
      : []),
  ];

  return {
    mode: "offline_dry_run",
    target_uri: "vn/luat/2024/41-2024-qh15",
    date_a: validA,
    date_b: validB,
    entity_profile: sanitizeEntityProfile(entityProfile),
    impact_level: crossesTransition ? "high" : crossesDecree161 ? "medium" : "low",
    added_obligations: crossesTransition
      ? [
          {
            rule_code: "BHXH-41-2024-PART-TIME",
            domain: "social_insurance",
            title: "Compulsory BHXH for part-time employees earning >= reference level (Art. 2(1)(l), Law 41/2024/QH15)",
            effective_from: BHXH_LAW_41_2024_EFFECTIVE_DATE,
          },
          {
            rule_code: "BHXH-41-2024-NON-SALARIED-MANAGER",
            domain: "social_insurance",
            title: "Compulsory BHXH for non-salaried enterprise managers & controllers (Art. 2(1)(n), Law 41/2024/QH15)",
            effective_from: BHXH_LAW_41_2024_EFFECTIVE_DATE,
          },
          {
            rule_code: "BHXH-41-2024-HKD-OWNER",
            domain: "social_insurance",
            title: "Compulsory BHXH for registered household business owners (Art. 2(1)(m), Law 41/2024/QH15)",
            effective_from: BHXH_LAW_41_2024_EFFECTIVE_DATE,
          },
        ]
      : [],
    modified_obligations: modifiedObligations,
    removed_obligations: [],
    affected_rule_codes: affectedRuleCodes,
    action_items: actionItems,
    transition_notes: transitionNotes,
    diff_summary: {
      operative_amending_acts: operativeAmendingActs,
      consolidated_source_doc_uri: null,
      consolidated_source_doc_number: null,
    },
    source_version_ids: [],
    human_review_required: true,
    warnings: [
      "Offline deterministic fixture; verify live obligations via POST /v1/law/compliance/impact on https://api.dos.ai/v1/law.",
    ],
  };
}

/**
 * Sanitizes an EntityProfile object strictly per OpenAPI v1 (server-bound tenant identity only).
 */
export function sanitizeEntityProfile(profile) {
  const safe = { entity_type: "llc" };
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) {
    return safe;
  }
  if (typeof profile.entity_type === "string" && VALID_ENTITY_TYPES.has(profile.entity_type.trim())) {
    safe.entity_type = profile.entity_type.trim();
  }
  if (typeof profile.industry_code === "string" && profile.industry_code.trim()) {
    safe.industry_code = profile.industry_code.trim().slice(0, 64);
  }
  if (
    typeof profile.annual_revenue_vnd === "number" &&
    Number.isFinite(profile.annual_revenue_vnd) &&
    profile.annual_revenue_vnd >= 0
  ) {
    safe.annual_revenue_vnd = profile.annual_revenue_vnd;
  }
  if (
    typeof profile.employee_count === "number" &&
    Number.isInteger(profile.employee_count) &&
    profile.employee_count >= 0
  ) {
    safe.employee_count = profile.employee_count;
  }
  if (typeof profile.region_code === "string" && profile.region_code.trim()) {
    safe.region_code = profile.region_code.trim().slice(0, 64);
  }
  if (
    typeof profile.tax_method === "string" &&
    ["deduction", "direct", "presumptive"].includes(profile.tax_method.trim())
  ) {
    safe.tax_method = profile.tax_method.trim();
  }
  return safe;
}

/**
 * Zero-dependency DOS Legal Core REST v1 client for HR/Labor/BHXH compliance checks.
 * Tenant identity is strictly server-bound via the Bearer API key (never sent in request bodies).
 */
export class DosLawHrClient {
  constructor({
    apiKey = "",
    baseUrl = DEFAULT_DOS_LAW_BASE_URL,
    allowLoopback = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    fetchImpl = globalThis.fetch,
  } = {}) {
    this.apiKey = typeof apiKey === "string" ? apiKey.trim() : "";
    this.baseUrl = validateDosLawBaseUrl(baseUrl, { allowLoopback });
    this.expectedOrigin = new URL(this.baseUrl).origin;
    this.allowLoopback = Boolean(allowLoopback);
    this.timeoutMs = timeoutMs;
    this.maxResponseBytes = maxResponseBytes;
    this.fetchImpl = fetchImpl;
    this.cache = new Map();
    this.maxRequests = MAX_LIVE_CITATIONS_PER_AUDIT + 10;
    this.requestCount = 0;
  }

  getSecretsToRedact() {
    return this.apiKey ? [this.apiKey] : [];
  }

  async #request(method, pathAndQuery, bodyObj = undefined) {
    this.requestCount += 1;
    if (this.requestCount > this.maxRequests) {
      throw new Error(
        `Live DOS Legal API request cap (${this.maxRequests}) exceeded for a single audit`
      );
    }
    const headers = {};
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    let body;
    if (bodyObj !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(bodyObj);
    }
    return fetchJsonStrict(`${this.baseUrl}${pathAndQuery}`, {
      method,
      headers,
      body,
      expectedOrigin: this.expectedOrigin,
      allowLoopback: this.allowLoopback,
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      secretsToRedact: this.getSecretsToRedact(),
      fetchImpl: this.fetchImpl,
    });
  }

  /**
   * Verifies a statutory document number via `POST /v1/law/citations/verify`.
   */
  async verifyCitation(citation, asOfDate) {
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    const docNumber = normalizeDocNumber(citation.citedDocNumber || citation.raw);
    if (!docNumber || docNumber.length > 128) {
      throw new Error(`cited_doc_number must be 1..128 characters`);
    }
    const rawClaim = String(citation.claimText || `Reference to ${docNumber}`).trim() || `Reference to ${docNumber}`;
    const claimText = redactSecrets(rawClaim, this.getSecretsToRedact()).slice(0, 1000);
    // For onboarding batches, deduplicate identical (docNumber, article, date) lookups across employees
    const cacheClaimKey = citation.batchDedupe
      ? "batch"
      : createHash("sha256").update(claimText).digest("hex").slice(0, 12);
    const cacheKey = `cit:${docNumber}:${citation.citedArticle || ""}:${validDate}:${cacheClaimKey}`;

    let apiData = this.cache.get(cacheKey);
    if (!apiData) {
      const payload = {
        claim_text: claimText,
        cited_doc_number: docNumber,
        as_of_date: validDate,
      };
      if (citation.citedArticle) {
        payload.cited_article = String(citation.citedArticle).slice(0, 128);
      }
      const res = await this.#request("POST", "/citations/verify", payload);
      if (!res.ok) {
        const msg =
          res.data?.error?.message ||
          res.data?.message ||
          res.rawText.slice(0, 200) ||
          `HTTP ${res.status}`;
        throw new Error(
          redactSecrets(
            `Citation verify failed for ${docNumber} (HTTP ${res.status}): ${msg}`,
            this.getSecretsToRedact()
          )
        );
      }
      if (
        !res.data ||
        typeof res.data !== "object" ||
        Array.isArray(res.data) ||
        typeof res.data.verdict !== "string" ||
        !VALID_VERIFY_VERDICTS.has(res.data.verdict) ||
        typeof res.data.citation_exists !== "boolean" ||
        (res.data.effective_on_date !== null && typeof res.data.effective_on_date !== "boolean")
      ) {
        throw new Error(
          redactSecrets(
            `Malformed /citations/verify response for ${docNumber}: missing or invalid verdict/citation_exists/effective_on_date`,
            this.getSecretsToRedact()
          )
        );
      }
      apiData = res.data;
      this.cache.set(cacheKey, apiData);
    }

    const evidenceItems = Array.isArray(apiData.evidence_pack?.evidence)
      ? apiData.evidence_pack.evidence
      : [];
    const partitioned = partitionOperativeAndVbhn(evidenceItems);
    const citedIsVbhn = Boolean(citation.isVbhn || isConsolidatedVbhn(docNumber));
    const evidenceOnlyVbhn = partitioned.operative.length === 0 && partitioned.consolidatedVbhn.length > 0;
    const verdict = apiData.verdict;
    const warnings = Array.isArray(apiData.evidence_pack?.warnings)
      ? apiData.evidence_pack.warnings.map((w) => redactSecrets(String(w), this.getSecretsToRedact()))
      : [];
    if (evidenceOnlyVbhn && !citedIsVbhn) {
      warnings.unshift(VBHN_WARNING.en);
    }
    const firstOp = partitioned.operative[0];
    const firstUri = firstOp?.doc_uri || firstOp?.node_uri;
    const resolvedUrl =
      sanitizeOfficialLegalUrl(firstOp?.official_url || firstOp?.source_url) ||
      (firstUri && !validateCanonicalUriSyntax(firstUri) ? buildLuatAppUriUrl(firstUri) : null);

    let status = "EFFECTIVE";
    let severity = null;
    let finding = null;

    // Evaluate adverse statutory verdicts first (never downgrade expired/contradicted/not_found to VBHN WARN)
    if (verdict === "expired" || verdict === "contradicted") {
      status = verdict === "expired" ? "EXPIRED_SUPERSEDED" : "CONTRADICTED";
      severity = "critical";
      finding = {
        source: "citation",
        ruleId: verdict === "expired" ? "citation-expired-superseded" : "citation-contradicted",
        category: "citation_verification",
        severity: "critical",
        line: citation.line || 1,
        employeeId: citation.employeeId || null,
        employeeIndex: citation.employeeIndex ?? null,
        excerpt: claimText,
        title: {
          en: `Citation ${docNumber} verdict: ${verdict}`,
          vi: `Trích dẫn ${docNumber} có kết luận: ${verdict}`,
        },
        riskSummary: {
          en: `DOS Legal API reported verdict "${verdict}" for ${docNumber} as of ${validDate}.`,
          vi: `DOS Legal API xác định trích dẫn ${docNumber} có trạng thái "${verdict}" tại ngày ${validDate}.`,
        },
        remediation: {
          en: `Update or remove citation ${docNumber} based on official primary text effective on ${validDate}.`,
          vi: `Cập nhật hoặc loại bỏ trích dẫn ${docNumber} theo văn bản quy phạm đang có hiệu lực tại ngày ${validDate}.`,
        },
      };
    } else if (verdict === "not_found" || apiData.citation_exists === false) {
      status = "NOT_FOUND";
      severity = "high";
      finding = {
        source: "citation",
        ruleId: "citation-not-found",
        category: "citation_verification",
        severity: "high",
        line: citation.line || 1,
        employeeId: citation.employeeId || null,
        employeeIndex: citation.employeeIndex ?? null,
        excerpt: claimText,
        title: {
          en: `Citation not found in DOS Legal registry: ${docNumber}`,
          vi: `Không tìm thấy văn bản trích dẫn trong hệ thống: ${docNumber}`,
        },
        riskSummary: {
          en: `Citation ${docNumber} could not be matched to an official primary statute.`,
          vi: `Không xác minh được số hiệu ${docNumber} trong cơ sở dữ liệu pháp luật chính thức.`,
        },
        remediation: {
          en: `Verify exact statutory number and article for "${docNumber}" on https://luat.app/.`,
          vi: `Kiểm tra lại số hiệu chính xác của "${docNumber}" trên https://luat.app/.`,
        },
      };
    } else if (apiData.effective_on_date === false) {
      status = "NOT_EFFECTIVE_ON_DATE";
      severity = "high";
      finding = {
        source: "citation",
        ruleId: "citation-not-yet-effective",
        category: "citation_verification",
        severity: "high",
        line: citation.line || 1,
        employeeId: citation.employeeId || null,
        employeeIndex: citation.employeeIndex ?? null,
        excerpt: claimText,
        title: {
          en: `Citation ${docNumber} is not effective as of ${validDate}`,
          vi: `Văn bản ${docNumber} không có hiệu lực tại ngày ${validDate}`,
        },
        riskSummary: {
          en: `DOS Legal API reported effective_on_date=false for ${docNumber} as of ${validDate}.`,
          vi: `DOS Legal API xác nhận văn bản ${docNumber} không có hiệu lực tại ngày ${validDate}.`,
        },
        remediation: {
          en: `Replace ${docNumber} with the operative statute effective on ${validDate}.`,
          vi: `Thay thế ${docNumber} bằng văn bản đang có hiệu lực tại ngày ${validDate}.`,
        },
      };
    } else if (citedIsVbhn) {
      status = "VBHN_NON_OPERATIVE";
      severity = "medium";
      warnings.unshift(VBHN_WARNING.en);
      finding = {
        source: "citation",
        ruleId: "citation-vbhn-non-operative",
        category: "citation_verification",
        severity: "medium",
        line: citation.line || 1,
        employeeId: citation.employeeId || null,
        employeeIndex: citation.employeeIndex ?? null,
        excerpt: claimText,
        title: {
          en: `Consolidated VBHN citation (${docNumber}) is a non-operative editorial reference`,
          vi: `Trích dẫn Văn bản hợp nhất (${docNumber}) không thay thế văn bản quy phạm gốc`,
        },
        riskSummary: { en: VBHN_WARNING.en, vi: VBHN_WARNING.vi },
        remediation: {
          en: "Replace VBHN citation with the operative primary statute(s) and amending acts.",
          vi: "Thay trích dẫn VBHN bằng văn bản quy phạm pháp luật gốc đang có hiệu lực.",
        },
      };
    } else if (verdict === "supported" && apiData.effective_on_date === null) {
      status = "EFFECTIVENESS_UNVERIFIED";
      severity = "medium";
      warnings.push(
        `DOS Legal API returned effective_on_date=null for ${docNumber} as of ${validDate}; verify manually.`
      );
      finding = {
        source: "citation",
        ruleId: "citation-effectiveness-unverified",
        category: "citation_verification",
        severity: "medium",
        line: citation.line || 1,
        employeeId: citation.employeeId || null,
        employeeIndex: citation.employeeIndex ?? null,
        excerpt: claimText,
        title: {
          en: `Citation ${docNumber} point-in-time effectiveness is unverified (effective_on_date=null)`,
          vi: `Chưa xác định được hiệu lực tại ngày ${validDate} của văn bản ${docNumber} (effective_on_date=null)`,
        },
        riskSummary: {
          en: `DOS Legal API could not confirm point-in-time effectiveness for ${docNumber} on ${validDate}.`,
          vi: `DOS Legal API không thể xác nhận trạng thái hiệu lực tại ngày ${validDate} của ${docNumber}.`,
        },
        remediation: {
          en: `Verify point-in-time effectiveness of ${docNumber} via POST /v1/law/effectiveness or https://luat.app/.`,
          vi: `Kiểm tra hiệu lực tại thời điểm áp dụng của ${docNumber} qua POST /v1/law/effectiveness hoặc https://luat.app/.`,
        },
      };
    } else if (verdict === "partially_supported") {
      status = "PARTIALLY_SUPPORTED";
      severity = "medium";
      finding = {
        source: "citation",
        ruleId: "citation-partially-supported",
        category: "citation_verification",
        severity: "medium",
        line: citation.line || 1,
        employeeId: citation.employeeId || null,
        employeeIndex: citation.employeeIndex ?? null,
        excerpt: claimText,
        title: {
          en: `Citation ${docNumber} only partially supported by primary text`,
          vi: `Trích dẫn ${docNumber} chỉ được xác minh một phần so với văn bản gốc`,
        },
        riskSummary: {
          en: `Claim citing ${docNumber} requires HR/legal review against official primary text.`,
          vi: `Nội dung viện dẫn ${docNumber} cần đối chiếu thủ công với điều khoản gốc.`,
        },
        remediation: {
          en: `Align HR clause wording with exact statutory provisions of ${docNumber}.`,
          vi: `Đối chiếu và chỉnh sửa câu chữ theo đúng quy định của ${docNumber}.`,
        },
      };
    }

    return {
      ...citation,
      mode: "live",
      asOfDate: validDate,
      docNumber,
      verdict,
      status,
      severity,
      verified: apiData.citation_exists === true,
      effectiveOnDate: apiData.effective_on_date ?? null,
      superseded: verdict === "expired",
      isVbhn: citedIsVbhn,
      operativeEvidence: partitioned.operative,
      vbhnEvidence: partitioned.consolidatedVbhn,
      resolvedUrl,
      warnings,
      finding,
    };
  }

  /**
   * Checks point-in-time legal effectiveness via canonical `POST /v1/law/effectiveness`.
   */
  async checkEffectiveness(citation, asOfDate) {
    if (citation.invalidSyntax) {
      return { ...verifyCitationOffline(citation, asOfDate), mode: "live" };
    }
    const uri = validateCanonicalUri(citation.canonicalUri || citation.doc_uri_or_node_uri || citation.raw);
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    const cacheKey = `eff:${uri}:${validDate}`;

    let apiData = this.cache.get(cacheKey);
    if (!apiData) {
      const res = await this.#request("POST", "/effectiveness", {
        doc_uri_or_node_uri: uri,
        as_of_date: validDate,
      });
      if (res.status === 404) {
        apiData = { effectiveness_status: "not_found", warnings: [] };
      } else if (!res.ok) {
        const msg =
          res.data?.error?.message ||
          res.data?.message ||
          res.rawText.slice(0, 200) ||
          `HTTP ${res.status}`;
        throw new Error(
          redactSecrets(
            `Effectiveness check failed for ${uri} (HTTP ${res.status}): ${msg}`,
            this.getSecretsToRedact()
          )
        );
      } else {
        if (
          !res.data ||
          typeof res.data !== "object" ||
          typeof res.data.effectiveness_status !== "string" ||
          !VALID_EFFECTIVENESS_STATUSES.has(res.data.effectiveness_status)
        ) {
          throw new Error(
            redactSecrets(
              `Malformed /effectiveness response for ${uri}: invalid effectiveness_status`,
              this.getSecretsToRedact()
            )
          );
        }
        apiData = res.data;
      }
      this.cache.set(cacheKey, apiData);
    }

    const eff = apiData.effectiveness_status;
    const isVbhn = Boolean(citation.isVbhn || isConsolidatedVbhn(uri) || isConsolidatedVbhn(apiData));
    const resolvedUrl =
      sanitizeOfficialLegalUrl(apiData?.official_url || apiData?.source_url) ||
      buildLuatAppUriUrl(uri);
    const warnings = Array.isArray(apiData?.warnings)
      ? apiData.warnings.map((w) => redactSecrets(String(w), this.getSecretsToRedact()))
      : [];

    if (eff === "expired") {
      return {
        ...citation,
        mode: "live",
        asOfDate: validDate,
        canonicalUri: uri,
        verdict: "expired",
        status: "EXPIRED_SUPERSEDED",
        severity: "critical",
        verified: true,
        superseded: true,
        isVbhn,
        operativeEvidence: isVbhn ? [] : [apiData],
        vbhnEvidence: isVbhn ? [apiData] : [],
        resolvedUrl,
        warnings,
        finding: {
          source: "citation",
          ruleId: "citation-expired-superseded",
          category: "citation_verification",
          severity: "critical",
          line: citation.line || 1,
          employeeId: citation.employeeId || null,
          employeeIndex: citation.employeeIndex ?? null,
          excerpt: citation.claimText || uri,
          title: {
            en: `Expired legal URI cited: ${uri}`,
            vi: `Canonical URI pháp luật đã hết hiệu lực: ${uri}`,
          },
          riskSummary: {
            en: `${uri} is expired as of ${validDate}.`,
            vi: `${uri} đã hết hiệu lực tại ngày ${validDate}.`,
          },
          remediation: {
            en: `Replace ${uri} with the currently effective superseding statute.`,
            vi: `Thay thế ${uri} bằng văn bản thay thế đang có hiệu lực.`,
          },
        },
      };
    }

    if (eff === "not_found" || eff === "not_yet_effective") {
      return {
        ...citation,
        mode: "live",
        asOfDate: validDate,
        canonicalUri: uri,
        verdict: eff,
        status: eff.toUpperCase(),
        severity: "high",
        verified: eff === "not_yet_effective",
        superseded: false,
        isVbhn,
        operativeEvidence: !isVbhn && eff === "not_yet_effective" ? [apiData] : [],
        vbhnEvidence: isVbhn && eff === "not_yet_effective" ? [apiData] : [],
        resolvedUrl,
        warnings,
        finding: {
          source: "citation",
          ruleId: eff === "not_found" ? "citation-not-found" : "citation-not-yet-effective",
          category: "citation_verification",
          severity: "high",
          line: citation.line || 1,
          employeeId: citation.employeeId || null,
          employeeIndex: citation.employeeIndex ?? null,
          excerpt: citation.claimText || uri,
          title: {
            en: `Canonical URI ${uri} status: ${eff}`,
            vi: `Canonical URI ${uri} trạng thái: ${eff}`,
          },
          riskSummary: {
            en: `${uri} returned effectiveness status "${eff}" as of ${validDate}.`,
            vi: `${uri} có trạng thái hiệu lực "${eff}" tại ngày ${validDate}.`,
          },
          remediation: {
            en: `Confirm canonical URI and effective date for ${uri} on https://luat.app/.`,
            vi: `Kiểm tra lại Canonical URI và ngày hiệu lực của ${uri} trên https://luat.app/.`,
          },
        },
      };
    }

    if (isVbhn) {
      warnings.unshift(VBHN_WARNING.en);
      return {
        ...citation,
        mode: "live",
        asOfDate: validDate,
        canonicalUri: uri,
        verdict: "vbhn_reference_only",
        status: "VBHN_NON_OPERATIVE",
        severity: "medium",
        verified: true,
        superseded: false,
        isVbhn: true,
        operativeEvidence: [],
        vbhnEvidence: [apiData],
        resolvedUrl,
        warnings,
        finding: {
          source: "citation",
          ruleId: "citation-vbhn-non-operative",
          category: "citation_verification",
          severity: "medium",
          line: citation.line || 1,
          employeeId: citation.employeeId || null,
          employeeIndex: citation.employeeIndex ?? null,
          excerpt: citation.claimText || uri,
          title: {
            en: `Consolidated VBHN URI (${uri}) is a non-operative editorial reference`,
            vi: `Canonical URI Văn bản hợp nhất (${uri}) chỉ mang tính biên tập tham khảo`,
          },
          riskSummary: { en: VBHN_WARNING.en, vi: VBHN_WARNING.vi },
          remediation: {
            en: "Cite the operative primary statute URI instead of vn/vbhn/...",
            vi: "Trích dẫn Canonical URI của văn bản quy phạm gốc thay cho vn/vbhn/...",
          },
        },
      };
    }

    return {
      ...citation,
      mode: "live",
      asOfDate: validDate,
      canonicalUri: uri,
      verdict: "supported",
      status: eff === "amended" ? "AMENDED" : "EFFECTIVE",
      severity: null,
      verified: true,
      superseded: false,
      isVbhn: false,
      operativeEvidence: [apiData],
      vbhnEvidence: [],
      resolvedUrl,
      warnings,
      finding: null,
    };
  }

  /**
   * Calls `POST /v1/law/compliance/impact` using strict OpenAPI v1 properties (tenant identity is server-bound).
   */
  async assessComplianceImpact({
    docUri = "vn/luat/2024/41-2024-qh15",
    dateA = "2025-06-30",
    dateB,
    entityProfile = { entity_type: "llc" },
    domains = ["labor", "social_insurance"],
  }) {
    const validUri = validateCanonicalUri(docUri);
    const validA = validateIsoDate(dateA, "date_a");
    const validB = validateIsoDate(dateB, "date_b");
    if (validA > validB) {
      throw new Error(`date_a (${validA}) must be <= date_b (${validB})`);
    }
    const payload = {
      doc_uri: validUri,
      date_a: validA,
      date_b: validB,
      entity_profile: sanitizeEntityProfile(entityProfile),
      domains: Array.isArray(domains)
        ? domains.filter((d) => typeof d === "string" && d.trim()).slice(0, 20)
        : ["labor", "social_insurance"],
    };
    const res = await this.#request("POST", "/compliance/impact", payload);
    if (!res.ok) {
      const msg =
        res.data?.error?.message ||
        res.data?.message ||
        res.rawText.slice(0, 200) ||
        `HTTP ${res.status}`;
      throw new Error(
        redactSecrets(
          `Compliance impact assessment failed (HTTP ${res.status}): ${msg}`,
          this.getSecretsToRedact()
        )
      );
    }
    if (!res.data || typeof res.data !== "object" || Array.isArray(res.data)) {
      throw new Error("Malformed /compliance/impact response payload");
    }
    return redactObjectDeep(
      {
        mode: "live",
        ...res.data,
        human_review_required: true,
      },
      this.getSecretsToRedact()
    );
  }

  /**
   * Calls `GET /v1/law/templates` and strictly sanitizes official download URLs.
   */
  async listTemplates({
    q = "hợp đồng lao động",
    domain = "labor",
    asOfDate,
    limit = 10,
  } = {}) {
    const validDate = asOfDate ? validateIsoDate(asOfDate, "as_of_date") : formatVietnamIsoDate();
    const boundedLimit = Math.max(1, Math.min(50, Number.isInteger(limit) ? limit : 10));
    const params = new URLSearchParams();
    if (typeof q === "string" && q.trim()) {
      params.set("q", q.trim().slice(0, 200));
    }
    if (typeof domain === "string" && domain.trim()) {
      params.set("domain", domain.trim().slice(0, 160));
    }
    params.set("as_of_date", validDate);
    params.set("limit", String(boundedLimit));

    const res = await this.#request("GET", `/templates?${params.toString()}`);
    if (!res.ok) {
      const msg =
        res.data?.error?.message ||
        res.data?.message ||
        res.rawText.slice(0, 200) ||
        `HTTP ${res.status}`;
      throw new Error(
        redactSecrets(
          `Templates query failed (HTTP ${res.status}): ${msg}`,
          this.getSecretsToRedact()
        )
      );
    }
    const rawItems = Array.isArray(res.data?.items) ? res.data.items : [];
    const items = rawItems.map((item) => ({
      ...item,
      download_url: sanitizeOfficialLegalUrl(item?.download_url),
    }));
    return redactObjectDeep(
      {
        mode: "live",
        as_of_date: validDate,
        items,
      },
      this.getSecretsToRedact()
    );
  }
}

/**
 * Evaluates fail-closed HR compliance decision (`HOLD` | `WARN` | `ALLOW`).
 */
export function computeDecision(findings, { hasUpstreamFailure = false } = {}) {
  if (hasUpstreamFailure) return "HOLD";
  for (const f of findings) {
    if (f.severity === "critical" || f.severity === "high") {
      return "HOLD";
    }
  }
  for (const f of findings) {
    if (f.severity === "medium" || f.severity === "low") {
      return "WARN";
    }
  }
  return "ALLOW";
}

function summarizeFindings(allFindings) {
  return {
    totalFindings: allFindings.length,
    critical: allFindings.filter((f) => f.severity === "critical").length,
    high: allFindings.filter((f) => f.severity === "high").length,
    medium: allFindings.filter((f) => f.severity === "medium").length,
    low: allFindings.filter((f) => f.severity === "low").length,
  };
}

function sortFindings(findings) {
  return [...findings].sort((a, b) => {
    const rankDiff = (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0);
    if (rankDiff !== 0) return rankDiff;
    return (a.line || 0) - (b.line || 0);
  });
}

function makeUpstreamFailureFinding(
  label,
  errMsg,
  { line = 1, employeeId = null, employeeIndex = null } = {}
) {
  return {
    source: "upstream",
    ruleId: "upstream-verification-failed",
    category: "upstream_fail_closed",
    severity: "critical",
    line,
    employeeId,
    employeeIndex,
    excerpt: label,
    title: {
      en: `Fail-closed HOLD: DOS Legal API verification failed (${label})`,
      vi: `Tạm dừng an toàn (HOLD): Không thể xác minh qua DOS Legal API (${label})`,
    },
    riskSummary: {
      en: errMsg,
      vi: `Xác minh trực tuyến thất bại (${errMsg}); hệ thống áp dụng nguyên tắc fail-closed (HOLD).`,
    },
    remediation: {
      en: "Verify DOS_API_KEY and network connectivity to https://api.dos.ai/v1/law, then re-run the compliance audit.",
      vi: "Kiểm tra DOS_API_KEY và kết nối tới https://api.dos.ai/v1/law, sau đó chạy lại kiểm tra tuân thủ.",
    },
  };
}

/**
 * Evaluates linear-time HR / Labor Code 45/2019/QH14 / Decree 145/2020/NĐ-CP / BHXH 41/2024/QH15
 * clause rules against lines of a `.md` or `.txt` labor contract or HR policy.
 */
export function evaluateContractClauses(lines, asOfDate) {
  const findings = [];
  const postBhxh2025 = asOfDate >= BHXH_LAW_41_2024_EFFECTIVE_DATE;

  const CALENDAR_DATE_RE =
    /(?:từ\s*)?ngày\s+\d{1,2}\s+tháng\s+\d{1,2}(?:\s+năm\s+\d{4})?/giu;
  const CALENDAR_MONTH_YEAR_RE = /(?:từ\s*)?tháng\s+\d{1,2}\s+năm\s+\d{4}/giu;
  const stripCalendarDates = (text) =>
    String(text ?? "")
      .replace(CALENDAR_DATE_RE, " ")
      .replace(CALENDAR_MONTH_YEAR_RE, " ")
      .replace(/[ \t]+/g, " ");
  const PROBATION_TRIGGER_RE = /(?:thử\s*việc|probation)/giu;
  const PAREN_WORD_OPT = "(?:\\([^)\\n]{1,40}\\)\\s*)?";
  const DURATION_DAYS_RE = new RegExp(
    `(?<!\\d)(\\d{1,5})\\s*${PAREN_WORD_OPT}(?:ngày|days?)(?![\\p{L}\\p{N}])`,
    "giu"
  );
  const DURATION_MONTHS_RE = new RegExp(
    `(?<!\\d)(\\d{1,3})\\s*${PAREN_WORD_OPT}(?:tháng|months?)(?![\\p{L}\\p{N}])`,
    "giu"
  );
  const OT_MONTH_RE = new RegExp(
    `(?:làm\\s*thêm\\s*giờ|(?:số|thời)?\\s*giờ\\s*làm\\s*thêm|overtime|tăng\\s*ca)[^.\\n]{0,60}?(?<!\\d)(\\d{1,5})\\s*${PAREN_WORD_OPT}(?:giờ|hours?|h)\\s*(?:\\/\\s*|trong\\s+(?:(?:0?1|một)\\s+)?|mỗi\\s+|một\\s+|per\\s+)(?:tháng|month)`,
    "iu"
  );
  const OT_YEAR_RE = new RegExp(
    `(?:làm\\s*thêm\\s*giờ|(?:số|thời)?\\s*giờ\\s*làm\\s*thêm|overtime|tăng\\s*ca)[^.\\n]{0,90}?(?<!\\d)(\\d{1,5})\\s*${PAREN_WORD_OPT}(?:giờ|hours?|h)\\s*(?:\\/\\s*|trong\\s+(?:(?:0?1|một)\\s+)?|mỗi\\s+|một\\s+|per\\s+)(?:năm|year)`,
    "iu"
  );
  const AT_WILL_TERMINATION_RE =
    /(?:ngay\s*lập\s*tức\s*không\s*(?:cần|phải)\s*báo\s*trước|không\s*(?:cần|phải)\s*báo\s*trước\s*và\s*không\s*cần\s*lý\s*do|chấm\s*dứt[^.\n]{0,80}?không\s*(?:cần|phải)\s*báo\s*trước|terminate\s+immediately\s+without\s+notice|at-will\s+termination|without\s+prior\s+notice\s+or\s+cause)/iu;
  const AT_WILL_NO_CAUSE_RE =
    /(?:không\s*cần\s*lý\s*do|at-will\s+termination|without\s+prior\s+notice\s+or\s+cause|bất\s*kỳ\s*lúc\s*nào\s*(?:mà\s*)?không\s*(?:cần|phải)\s*báo\s*trước)/iu;
  const STATUTORY_NO_NOTICE_EXEMPTION_RE =
    /(?:theo\s+(?:khoản\s*2\s*điều\s*35|điều\s*35\s*khoản\s*2|khoản\s*3\s*điều\s*36|điều\s*36\s*khoản\s*3)|tự\s*ý\s*bỏ\s*việc|không\s*có\s*mặt\s*tại\s*nơi\s*làm\s*việc)/iu;
  const BHXH_OPTOUT_RE =
    /(?:không\s*(?:tham\s*gia|đóng)\s*(?:bhxh|bảo\s*hiểm\s*xã\s*hội)(?:\s*bắt\s*buộc)?|thay\s*cho\s*(?:đóng\s*)?(?:bhxh|bảo\s*hiểm\s*xã\s*hội)|cash\s+in\s+lieu\s+of\s+(?:social\s+insurance|bhxh)|opt\s*out\s+of\s+(?:compulsory\s+)?(?:social\s+insurance|bhxh))/iu;
  const NEGATION_PREFIX_RE =
    /(?:không\s*được|nghiêm\s*cấm|cấm|must\s+not|shall\s+not|prohibited\s+from|cannot)/iu;
  const TERMINATION_NOTICE_RE = new RegExp(
    `(?:báo\\s*trước|advance\\s+notice)[^.,;\\n]{0,30}?(?<!\\d)(\\d{1,4})\\s*${PAREN_WORD_OPT}(?:ngày|days?)`,
    "iu"
  );
  const PRE_PROBATION_DAYS_RE = new RegExp(
    `(?<!\\d)(\\d{1,5})\\s*${PAREN_WORD_OPT}(?:ngày|days?)\\s*$`,
    "iu"
  );
  const PRE_PROBATION_MONTHS_RE = new RegExp(
    `(?<!\\d)(\\d{1,3})\\s*${PAREN_WORD_OPT}(?:tháng|months?)\\s*$`,
    "iu"
  );
  const EXEC_ROLE_RE =
    /(?:vị\s*trí|chức\s*danh|vai\s*trò|role|position|title)\s*[:\-]?\s*(?:tổng\s*)?(?:giám\s*đốc|người\s*quản\s*lý\s*doanh\s*nghiệp|enterprise\s+(?:executive|manager))|\b(?:người\s*quản\s*lý\s*doanh\s*nghiệp|enterprise\s+executive|enterprise\s+manager)\b/iu;
  const EMPLOYER_REP_LINE_RE =
    /(?:bên\s*a|đại\s*diện|người\s*sử\s*dụng\s*lao\s*động|employer\s*representative|ký\s*tên|signature)/iu;

  const fullDocLinesNorm = lines.map((l) => normalizeForMatch(l)).join("\n");
  const fullDocNorm = normalizeForMatch(lines.join("\n"));

  // Join wrapped contract-type phrases (e.g. "HỢP ĐỒNG LAO ĐỘNG\nXÁC ĐỊNH THỜI HẠN",
  // "Không xác định\nthời hạn") and wrapped anchor+duration lines (skipping blank lines).
  const WRAPPED_CONTRACT_PAIR_CHECKS = [
    [
      /(?:hợp\s*đồng(?:\s+lao\s+động)?|hđlđ)[*_]{0,2}\s*$/iu,
      /^(?:#{1,6}\s+)?[*_]{0,2}(?:(?:không\s+)?xác\s*định(?:\s*thời\s*hạn)?|có\s+thời\s*hạn)(?![\p{L}\p{N}])/iu,
    ],
    [
      /(?:(?:không\s+)?xác\s*định)[*_]{0,2}\s*$/iu,
      /^(?:#{1,6}\s+)?[*_]{0,2}thời\s*hạn(?![\p{L}\p{N}])/iu,
    ],
    [
      /(?<![\p{L}\p{N}])không[*_]{0,2}\s*$/iu,
      /^(?:#{1,6}\s+)?[*_]{0,2}xác\s*định\s*thời\s*hạn(?![\p{L}\p{N}])/iu,
    ],
    [
      /\b(?:in)?definite[*_]{0,2}\s*$/iu,
      /^(?:#{1,6}\s+)?[*_]{0,2}term\b/iu,
    ],
    [
      /\b(?:in)?definite[\s-]term[*_]{0,2}\s*$/iu,
      /^(?:#{1,6}\s+)?[*_]{0,2}contract\b/iu,
    ],
    [
      /(?:(?<!không )xác\s*định\s*thời\s*hạn|thời\s*hạn(?:\s+(?:của\s+)?hợp\s*đồng(?:\s+lao\s+động)?)?|\bdefinite[\s-]term(?:\s*contract)?\b|\bcontract\s*(?:term|duration)\b) ?[*_]{0,2} ?[:\-]? ?[*_]{0,2} ?$/iu,
      /^\s*\d{1,4}\s*(?:\([^)\n]{1,30}\)\s*)?(?:năm|years?|tháng|months?|tuần|weeks?|ngày|days?)(?![\p{L}\p{N}])/iu,
    ],
  ];
  const shouldJoinWrappedLines = (currLine, nextLine) =>
    WRAPPED_CONTRACT_PAIR_CHECKS.some(
      ([endRe, startRe]) => endRe.test(currLine) && startRe.test(nextLine)
    );
  const rawNormalizedLines = fullDocLinesNorm.split("\n");
  const joinedDocLines = [];
  for (let li = 0; li < rawNormalizedLines.length; li += 1) {
    let curr = rawNormalizedLines[li];
    if (!curr.trim()) {
      joinedDocLines.push(curr);
      continue;
    }
    let joinCount = 0;
    while (joinCount < 4 && li + 1 < rawNormalizedLines.length) {
      let nextIdx = li + 1;
      while (nextIdx < rawNormalizedLines.length && !rawNormalizedLines[nextIdx].trim()) {
        nextIdx += 1;
      }
      if (
        nextIdx < rawNormalizedLines.length &&
        shouldJoinWrappedLines(curr.slice(-120), rawNormalizedLines[nextIdx])
      ) {
        const cleanedCurr = curr.trimEnd().replace(/[*_]{1,2}$/, "");
        const cleanedNext = rawNormalizedLines[nextIdx]
          .trimStart()
          .replace(/^(?:#{1,6}\s+)?[*_]{1,2}/, "");
        curr = `${cleanedCurr} ${cleanedNext}`.replace(/[ \t]+/g, " ");
        li = nextIdx;
        joinCount += 1;
      } else {
        break;
      }
    }
    joinedDocLines.push(curr);
  }
  const fullDocLinesJoined = joinedDocLines.join("\n");

  const CONDITIONAL_POLICY_TIER_RE =
    /^(?:[-*+#]+\s+|\d+[.)]\s+)?(?:đối\s*với|trường\s*hợp|áp\s*dụng\s*(?:cho|đối\s*với)|với\s+(?:các\s+)?hợp\s*đồng|khi\s+(?:đơn\s*phương\s+)?chấm\s*dứt|(?:đơn\s*phương\s+)?chấm\s*dứt|\bfor\s+(?:a\s+|an\s+|any\s+)?(?:definite|indefinite|short|fixed)[\s-]term\b|\bin\s+the\s+case\s+of\b|\b(?:upon|when|on)\s+terminat)/iu;
  const INDEFINITE_POLICY_PREFIX_RE =
    /(?:đối\s*với|áp\s*dụng\s*(?:cho|đối\s*với)|trường\s*hợp|\bfor\s+(?:an?\s+)?|\bin\s+the\s+case\s+of\s+(?:an?\s+)?|\bapplicable\s+to\s+(?:an?\s+)?)\s*(?:các\s+|những\s+)?(?:hợp\s*đồng(?:\s+lao\s+động)?|hđlđ)?\s*$/iu;
  const INDEFINITE_PHRASE_RE = /(?:không\s*xác\s*định\s*thời\s*hạn|\bindefinite[\s-]term\b)/giu;
  const INDEFINITE_CONVERSION_PREFIX_RE =
    /(?:trở\s*thành|chuyển\s*(?:thành|sang)|được\s*coi\s*là|(?:sau\s+khi\s+|khi\s+)?hết\s*(?:thời\s*)?hạn|(?:có\s*thể|sẽ|xem\s*xét|được(?:\s+ưu\s*tiên)?)\s+(?:ký(?:\s*kết)?|giao\s*kết|gia\s*hạn)|tái\s*ký|ký\s*(?:tiếp|mới)|\bbecomes?\b|\bconverts?\s+(?:in)?to\b|\bdeemed\s+(?:to\s+be\s+)?(?:an?\s+)?|\b(?:after|upon)\s+(?:expir(?:y|ation)|the\s+end)\b|\b(?:may|can)\s+(?:sign|enter\s+into|renew|extend)\b|\brenew(?:al|ed)?\s+(?:as|into)\b)/iu;
  let hasDocIndefinite = false;
  let hasDocIndefiniteConversion = false;
  let hasDocIndefinitePolicyMention = false;
  for (const rawSentence of fullDocLinesJoined.split(/[.;\n]/)) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;
    const isConditionalPolicySentence = CONDITIONAL_POLICY_TIER_RE.test(sentence);
    for (const m of sentence.matchAll(INDEFINITE_PHRASE_RE)) {
      const prefix = sentence.slice(Math.max(0, m.index - 120), m.index);
      if (INDEFINITE_CONVERSION_PREFIX_RE.test(prefix)) {
        hasDocIndefiniteConversion = true;
      } else if (isConditionalPolicySentence || INDEFINITE_POLICY_PREFIX_RE.test(prefix)) {
        hasDocIndefinitePolicyMention = true;
      } else {
        hasDocIndefinite = true;
      }
    }
  }
  const DOC_DEFINITE_PHRASE_RE =
    /(?:hợp\s*đồng\s*(?:lao\s*động\s*)?xác\s*định\s*thời\s*hạn|\bdefinite[\s-]term\s*contracts?\b)/giu;
  let hasDocDefinite = false;
  let hasDocDefinitePolicyMention = false;
  for (const rawSentence of fullDocLinesJoined.split(/[.;\n]/)) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;
    const isConditionalPolicySentence = CONDITIONAL_POLICY_TIER_RE.test(sentence);
    for (const m of sentence.matchAll(DOC_DEFINITE_PHRASE_RE)) {
      const prefix = sentence.slice(Math.max(0, m.index - 120), m.index);
      if (
        isConditionalPolicySentence ||
        INDEFINITE_CONVERSION_PREFIX_RE.test(prefix) ||
        INDEFINITE_POLICY_PREFIX_RE.test(prefix)
      ) {
        hasDocDefinitePolicyMention = true;
      } else {
        hasDocDefinite = true;
      }
    }
  }
  const STRICT_UPPER_QUAL =
    "(?:(?<!không )dưới|(?<!not )under|(?<!not )(?<!no )less\\s+than|<)";
  const OTHER_QUAL_OR_RANGE =
    "(?:(?:không\\s+dưới|tối\\s+thiểu|ít\\s+nhất|at\\s+least|not\\s+less\\s+than|no\\s+less\\s+than|>=|không\\s+quá|tối\\s+đa|up\\s+to|not\\s+(?:more\\s+than|exceeding)|<=)\\s+|(?:(?:từ|from)\\s+)?\\d{1,3}\\s*(?:(?:tháng|months?|năm|years?|tuần|weeks?|ngày|days?)\\s*)?(?:đến|to|-)\\s*)";
  const TIGHT_CONNECTOR =
    "(?: ?[*_]{0,2} ?[:\\-] ?[*_]{0,2} ?|" +
    "(?: ?[*_]{0,2} ?[,:\\-] ?[*_]{0,2} ?| )(?:(?:có|với|trong) )?(?:thời (?:hạn|gian)|hiệu lực(?: trong)?)(?: là)?(?: ?[*_]{0,2} ?[:\\-] ?[*_]{0,2} ?| )|" +
    " (?:(?:contract )?(?:for (?:a )?(?:period|term) of|of|for|is)|là)(?: ?:)? |" +
    " ?\\( ?| )";
  const PRIMARY_ANCHOR =
    "(?:(?<!không )xác\\s*định\\s*thời\\s*hạn|\\bdefinite[\\s-]term(?:\\s*contracts?)?\\b|(?:hợp\\s*đồng(?:\\s+lao\\s+động)?|hđlđ)\\s+(?:có\\s+)?thời\\s*hạn)";
  const LABELED_ANCHOR =
    "(?:(?<!(?:hết|kết thúc|gia hạn|trước khi|sau khi|end of|expiry of|expiration of|before|after) )(?:thời\\s*hạn\\s+(?:của\\s+)?hợp\\s*đồng(?:\\s+lao\\s+động)?|\\bcontract\\s*(?:term|duration)\\b)(?: ?[*_]{0,2} ?[:\\-] ?[*_]{0,2} ?| (?:là|is|of)(?: ?:)? | ))";
  const DATE_RANGE_LABEL_ANCHOR =
    "(?:(?<!(?:hết|kết thúc|gia hạn|trước khi|sau khi|end of|expiry of|expiration of|before|after) )(?:thời\\s*hạn\\s+(?:của\\s+)?hợp\\s*đồng(?:\\s+lao\\s+động)?|\\bcontract\\s*(?:term|duration)\\b)(?: ?[*_]{0,2} ?[:\\-] ?[*_]{0,2} ?| (?:là|is|of)(?: ?:)? | )?)";
  const BARE_TERM_LABEL_RE = new RegExp(
    `^(?:(?:[-*+#]+\\s+|\\d+[.)]\\s+))?[*_]{0,2}thời\\s*hạn\\s*[*_]{0,2}\\s*[:\\-]\\s*[*_]{0,2}\\s*`,
    "iu"
  );
  const NON_CONTRACT_SECTION_RE =
    /(?:thử\s*việc|probation|thanh\s*toán|payment|bàn\s*giao|handover|báo\s*trước|notice|chấm\s*dứt|terminat)/iu;
  const CONTRACT_TERM_HEADING_RE =
    /(?:loại\s*(?:và\s*)?(?:thời\s*hạn\s*)?hợp\s*đồng|thời\s*hạn\s*(?:của\s*)?hợp\s*đồng|thời\s*hạn\s*và\s*công\s*việc(?:\s*(?:theo\s*|của\s*)?hợp\s*đồng)?|\bcontract\s*(?:type|term|duration)\b|\bterm\s+of\s+(?:the\s+)?contract\b)/iu;
  const SECTION_HEADING_RE =
    /^(?:#{1,6}\s+|(?:điều|mục|phần|article|section)\s+\d+|(?:\d+(?:\.\d+)*[.)]|[ivxlcdm]+[.)])\s+|[*_]{2}[^*_]+[*_]{2}\s*$)/iu;
  const PAREN_TERM_OPT = "(?:\\([^)\\n]{1,30}\\)\\s*)?";
  const QUALIFIER_OPT = `(?:(${STRICT_UPPER_QUAL})\\s*|${OTHER_QUAL_OR_RANGE})?`;
  const DURATION_VALUE =
    `(?<!\\d)(?:` +
    `(\\d{1,2})\\s*${PAREN_TERM_OPT}(?:năm|years?)(?!\\s*\\d{4})(?![\\p{L}\\p{N}])(?:\\s*(?:và\\s+|and\\s+)?(\\d{1,2})\\s*${PAREN_TERM_OPT}(?:tháng|months?)(?![\\p{L}\\p{N}]))?|` +
    `(\\d{1,2})\\s*${PAREN_TERM_OPT}(?:tháng|months?)(?![\\p{L}\\p{N}])|` +
    `(\\d{1,3})\\s*${PAREN_TERM_OPT}(?:tuần|weeks?)(?![\\p{L}\\p{N}])|` +
    `(\\d{1,4})\\s*${PAREN_TERM_OPT}(?:ngày|days?)(?![\\p{L}\\p{N}])` +
    `)`;
  const PREFIX_DURATION_VALUE =
    `(?<!(?<!không )dưới )(?<!(?<!not )under )(?<!< )(?<!<)(?<!\\d)(?:` +
    `(\\d{1,2})\\s*${PAREN_TERM_OPT}[\\s-]?(?:năm|years?)(?!\\s*\\d{4})|` +
    `(\\d{1,2})\\s*${PAREN_TERM_OPT}[\\s-]?(?:tháng|months?)|` +
    `(\\d{1,3})\\s*${PAREN_TERM_OPT}[\\s-]?(?:tuần|weeks?)|` +
    `(\\d{1,4})\\s*${PAREN_TERM_OPT}[\\s-]?(?:ngày|days?)` +
    `)\\s+(?:definite[\\s-]term\\s+)?(?:executive\\s+|labor\\s+|employment\\s+)?contracts?\\b`;
  const CONTRACT_DURATION_RE = new RegExp(
    `(?:${PRIMARY_ANCHOR}${TIGHT_CONNECTOR}|${LABELED_ANCHOR})${QUALIFIER_OPT}${DURATION_VALUE}|` +
      `${PREFIX_DURATION_VALUE}`,
    "giu"
  );
  const DATE_RANGE_GAP =
    "(?:\\s*,)?(?:(?!thử\\s*việc|probation|báo\\s*trước|notice)[^.,;\\n]){0,30}?";
  const DATE_RANGE_DMY_RE = new RegExp(
    `(?:${PRIMARY_ANCHOR}|${DATE_RANGE_LABEL_ANCHOR})${DATE_RANGE_GAP}(?:từ|from)\\s*(?:ngày\\s*)?(\\d{1,2})[/-](\\d{1,2})[/-](\\d{4})\\s*(?:đến|to|-)\\s*(?:hết\\s+)?(?:ngày\\s*)?(\\d{1,2})[/-](\\d{1,2})[/-](\\d{4})`,
    "giu"
  );
  const DATE_RANGE_ISO_RE = new RegExp(
    `(?:${PRIMARY_ANCHOR}|${DATE_RANGE_LABEL_ANCHOR})${DATE_RANGE_GAP}(?:từ|from)\\s*(\\d{4})-(\\d{2})-(\\d{2})\\s*(?:đến|to|-)\\s*(\\d{4})-(\\d{2})-(\\d{2})`,
    "giu"
  );
  const DATE_RANGE_VN_WORDS_RE = new RegExp(
    `(?:${PRIMARY_ANCHOR}|${DATE_RANGE_LABEL_ANCHOR})${DATE_RANGE_GAP}từ\\s+ngày\\s+(\\d{1,2})\\s+tháng\\s+(\\d{1,2})\\s+năm\\s+(\\d{4})\\s+đến\\s+(?:hết\\s+)?ngày\\s+(\\d{1,2})\\s+tháng\\s+(\\d{1,2})\\s+năm\\s+(\\d{4})`,
    "giu"
  );
  const UNDER_ONE_MONTH_CONTRACT_RE = new RegExp(
    `(?:hợp\\s*đồng|hđlđ|\\bcontracts?\\b|thời\\s*hạn)(?:(?!báo\\s*trước|notice|chấm\\s*dứt|terminat|thử\\s*việc|probation)[^.,;\\n]){0,40}?(?:(?<!không )dưới\\s*(?:0?1|một)\\s*${PAREN_TERM_OPT}tháng|<\\s*0?1\\s*${PAREN_TERM_OPT}tháng|(?<!not )under\\s+(?:1|one)\\s*${PAREN_TERM_OPT}month|(?<!not )(?<!no )less\\s+than\\s+(?:1|one)\\s*${PAREN_TERM_OPT}month|<\\s*1\\s*${PAREN_TERM_OPT}month)`,
    "giu"
  );
  const EXPLICIT_TERM_ANCHOR =
    "(?:xác\\s*định\\s*thời\\s*hạn|thời\\s*hạn\\s+(?:của\\s+)?hợp\\s*đồng(?:\\s+lao\\s+động)?|(?:hợp\\s*đồng(?:\\s+lao\\s+động)?|hđlđ)\\s+(?:có\\s+)?thời\\s*hạn|\\bdefinite[\\s-]term\\b|\\bcontract\\s*(?:term|duration)\\b)";
  const EXPLICIT_TERM_UNDER_1M_RE = new RegExp(
    `${EXPLICIT_TERM_ANCHOR}(?:(?!báo\\s*trước|notice|chấm\\s*dứt|terminat|thử\\s*việc|probation)[^.,;\\n]){0,30}?(?:(?<!không )dưới\\s*(?:0?1|một)\\s*${PAREN_TERM_OPT}tháng|<\\s*0?1\\s*${PAREN_TERM_OPT}tháng|(?<!not )under\\s+(?:1|one)\\s*${PAREN_TERM_OPT}month|(?<!not )(?<!no )less\\s+than\\s+(?:1|one)\\s*${PAREN_TERM_OPT}month|<\\s*1\\s*${PAREN_TERM_OPT}month)`,
    "iu"
  );
  const UNDER_12_MONTHS_CONTRACT_RE = new RegExp(
    `${EXPLICIT_TERM_ANCHOR}(?:(?!báo\\s*trước|notice|chấm\\s*dứt|terminat|thử\\s*việc|probation)[^.,;\\n]){0,30}?(?:(?<!không )dưới\\s*12\\s*${PAREN_TERM_OPT}tháng|<\\s*12\\s*${PAREN_TERM_OPT}tháng|(?<!not )under\\s*12\\s*${PAREN_TERM_OPT}months|(?<!not )(?<!no )less\\s+than\\s+12\\s*${PAREN_TERM_OPT}months|<\\s*12\\s*${PAREN_TERM_OPT}months)`,
    "iu"
  );
  const INCIDENTAL_CLASS_REF_PREFIX_RE =
    /(?:(?:người\s+lao\s+động|nhân\s+viên|lao\s+động|employees?|workers?)\s+(?:làm\s+việc\s+(?:theo|dưới)|ký(?:\s*kết)?|giao\s+kết|tham\s+gia|working\s+under|hired\s+under|entering\s+into|signing)|làm\s+việc\s+theo|\bworking\s+under\b|\bhired\s+under\b)\s*(?:các\s+|những\s+|an?\s+|the\s+)?$/iu;
  const PROBATION_EXEMPTION_CLAUSE_RE =
    /(?:không\s+(?:(?:được|phải|có|yêu\s*cầu|thỏa\s*thuận|áp\s*dụng)\s+){0,3}(?:(?:thời\s*gian|điều\s*khoản|chế\s*độ)\s+)?thử\s*việc|(?:nghiêm\s*)?cấm\s+(?:(?:áp\s*dụng|thỏa\s*thuận|yêu\s*cầu)\s+)?(?:(?:thời\s*gian|điều\s*khoản|chế\s*độ)\s+)?thử\s*việc|miễn\s+(?:thời\s*gian\s+)?thử\s*việc|(?<!\d)0\s*ngày\s*thử\s*việc|\bno\s+probation\b|\bwithout\s+(?:a\s+)?probation\b|\bprobation\s+(?:is\s+)?(?:not\s+(?:applicable|permitted|allowed)|prohibited|(?:does|shall|must|will)\s+not\s+apply)\b|\bprobation\s+(?:must|shall|may|can)\s*not\s+be\s+(?:applied|agreed|required|used|imposed)\b|\b(?:does|shall|must|will|may|can)\s*not\s+(?:apply|agree(?:\s+to)?|require|impose)\s+(?:a\s+)?probation\b|\bprohibit(?:s|ed|ing)?\s+(?:applying\s+)?(?:a\s+)?probation\b|\bcannot\s+(?:apply\s+)?probation\b)/iu;
  const PROBATION_EXEMPTION_POLICY_RE =
    /(?:không\s+(?:được\s+)?(?:áp\s*dụng|thỏa\s*thuận)\s+(?:(?:thời\s*gian|điều\s*khoản|chế\s*độ)\s+)?thử\s*việc|không\s+được\s+thử\s*việc|(?:nghiêm\s*)?cấm\s+(?:(?:áp\s*dụng|thỏa\s*thuận|yêu\s*cầu)\s+)?(?:(?:thời\s*gian|điều\s*khoản|chế\s*độ)\s+)?thử\s*việc|(?:không|miễn)\s+(?:có\s+)?(?:thời\s*gian\s+)?thử\s*việc\s*(?:đối\s*với|cho)|\bprobation\s+(?:is\s+)?(?:not\s+(?:applicable|permitted|allowed)|prohibited|(?:does|shall|must|will)\s+not\s+apply)\b|\bprobation\s+(?:must|shall|may|can)\s*not\s+be\s+(?:applied|agreed|required|used|imposed)\b|\b(?:does|shall|must|will|may|can)\s*not\s+(?:apply|agree(?:\s+to)?|require|impose)\s+(?:a\s+)?probation\b|\bprohibit(?:s|ed|ing)?\s+(?:applying\s+)?(?:a\s+)?probation\b|\bcannot\s+(?:apply\s+)?probation\b)/iu;
  const TRONG_THOI_HAN_RE = /(?<![\p{L}\p{N}])trong\s+thời\s+(?:hạn|gian)(?![\p{L}\p{N}])/iu;
  const DEADLINE_AFTER_RE =
    /^\s*(?:sau\s*khi|kể\s*từ(?:\s*(?:ngày|khi))?|trước\s*khi|tính\s*từ|\bafter\b|\bfrom\s+(?:the\s+)?(?:date|day|completion|passing)\b|\bbefore\b|\bprior\s+to\b)/iu;
  const NOTICE_PREFIX_RE = /(?:báo\s*trước|advance\s+notice|\bnotice\b)/iu;
  const NOTICE_OR_TERMINATION_PREFIX_RE =
    /(?:báo\s*trước|advance\s+notice|\bnotice\b|chấm\s*dứt|terminat)/iu;
  const EXPIRY_LEAD_TIME_PREFIX_RE =
    /(?:(?:trước\s*khi\s*|sau\s*khi\s*|khi\s*)?(?:hết\s*(?:thời\s*)?hạn|kết\s*thúc)|\b(?:before|after|upon)\s+(?:the\s+)?(?:expiry|expiration|end)\s+of)\s*(?:the\s+|an?\s+)?(?:của\s+)?(?:hợp\s*đồng(?:\s+lao\s+động)?|hđlđ)?\s*$/iu;
  const NON_TERM_DECL_SENTENCE_RE =
    /(?:chấm\s*dứt|terminat|báo\s*trước|notice|thử\s*việc|probation|nghỉ\s*phép|annual\s+leave)/iu;

  const addCalendarMonthsUtc = (year, month, day, deltaMonths) => {
    const targetMonthIdx = month - 1 + deltaMonths;
    const targetYear = year + Math.floor(targetMonthIdx / 12);
    const normMonthIdx = ((targetMonthIdx % 12) + 12) % 12;
    const lastDay = new Date(Date.UTC(targetYear, normMonthIdx + 1, 0)).getUTCDate();
    return new Date(Date.UTC(targetYear, normMonthIdx, Math.min(day, lastDay)));
  };

  const parseDateRangeDuration = (y1, m1, d1, y2, m2, d2) => {
    const start = new Date(Date.UTC(y1, m1 - 1, d1));
    const end = new Date(Date.UTC(y2, m2 - 1, d2));
    if (
      start.getUTCFullYear() !== y1 ||
      start.getUTCMonth() !== m1 - 1 ||
      start.getUTCDate() !== d1 ||
      end.getUTCFullYear() !== y2 ||
      end.getUTCMonth() !== m2 - 1 ||
      end.getUTCDate() !== d2
    ) {
      return null;
    }
    const diffDays = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
    if (!Number.isFinite(diffDays) || diffDays <= 0) return null;
    const endNext = new Date(Date.UTC(y2, m2 - 1, d2 + 1));
    const startPlus1Month = addCalendarMonthsUtc(y1, m1, d1, 1);
    const startPlus12Months = addCalendarMonthsUtc(y1, m1, d1, 12);
    if (endNext.getTime() >= startPlus12Months.getTime()) {
      return {
        months: Math.max(12, Math.round(diffDays / 30)),
        shortDays: null,
        underOneMonth: false,
      };
    }
    return {
      months: null,
      shortDays: diffDays,
      underOneMonth: endNext.getTime() < startPlus1Month.getTime(),
    };
  };

  const extractAllContractDurations = (inputText, { noticeStripped = false } = {}) => {
    const rawText = String(inputText ?? "")
      .replace(/[\u2013\u2014]/g, "-")
      .replace(/[ \t]+/g, " ");
    const dayWeekPrefixRe = noticeStripped ? NOTICE_PREFIX_RE : NOTICE_OR_TERMINATION_PREFIX_RE;
    const matches = [];
    let m;

    // Extract date ranges (numeric & Vietnamese word dates) BEFORE stripping calendar dates
    DATE_RANGE_DMY_RE.lastIndex = 0;
    while ((m = DATE_RANGE_DMY_RE.exec(rawText)) !== null) {
      const range = parseDateRangeDuration(
        Number(m[3]),
        Number(m[2]),
        Number(m[1]),
        Number(m[6]),
        Number(m[5]),
        Number(m[4])
      );
      if (range) {
        const rangePrefix = rawText.slice(Math.max(0, m.index - 120), m.index);
        matches.push({ ...range, isRenewal: INDEFINITE_CONVERSION_PREFIX_RE.test(rangePrefix) });
      }
    }

    DATE_RANGE_ISO_RE.lastIndex = 0;
    while ((m = DATE_RANGE_ISO_RE.exec(rawText)) !== null) {
      const range = parseDateRangeDuration(
        Number(m[1]),
        Number(m[2]),
        Number(m[3]),
        Number(m[4]),
        Number(m[5]),
        Number(m[6])
      );
      if (range) {
        const rangePrefix = rawText.slice(Math.max(0, m.index - 120), m.index);
        matches.push({ ...range, isRenewal: INDEFINITE_CONVERSION_PREFIX_RE.test(rangePrefix) });
      }
    }

    DATE_RANGE_VN_WORDS_RE.lastIndex = 0;
    while ((m = DATE_RANGE_VN_WORDS_RE.exec(rawText)) !== null) {
      const range = parseDateRangeDuration(
        Number(m[3]),
        Number(m[2]),
        Number(m[1]),
        Number(m[6]),
        Number(m[5]),
        Number(m[4])
      );
      if (range) {
        const rangePrefix = rawText.slice(Math.max(0, m.index - 120), m.index);
        matches.push({ ...range, isRenewal: INDEFINITE_CONVERSION_PREFIX_RE.test(rangePrefix) });
      }
    }

    const strippedText = stripCalendarDates(rawText);
    CONTRACT_DURATION_RE.lastIndex = 0;
    while ((m = CONTRACT_DURATION_RE.exec(strippedText)) !== null) {
      const lookbackStart = Math.max(0, m.index - 200);
      const lookbackSlice = strippedText.slice(lookbackStart, m.index);
      const renewalPrefix = strippedText.slice(Math.max(0, m.index - 120), m.index);
      const isRenewal = INDEFINITE_CONVERSION_PREFIX_RE.test(renewalPrefix);
      const relClauseStart = Math.max(
        0,
        lookbackSlice.lastIndexOf(",") + 1,
        lookbackSlice.lastIndexOf(";") + 1,
        lookbackSlice.lastIndexOf(".") + 1,
        lookbackSlice.lastIndexOf("\n") + 1
      );
      const clausePrefix = lookbackSlice.slice(relClauseStart);
      if (UNDER_ONE_MONTH_CARVEOUT_PREFIX_RE.test(clausePrefix)) continue;
      if (EXPIRY_LEAD_TIME_PREFIX_RE.test(clausePrefix)) continue;
      const afterRaw = strippedText.slice(m.index + m[0].length, m.index + m[0].length + 24);
      const afterClause = afterRaw.split(/[,;.\n]/)[0] || "";
      const isStrictUpper = m[1] !== undefined;
      if (isStrictUpper && INCIDENTAL_CLASS_REF_PREFIX_RE.test(clausePrefix)) continue;
      if (m[2] !== undefined || m[7] !== undefined) {
        if (!noticeStripped && (NOTICE_PREFIX_RE.test(clausePrefix) || NOTICE_PREFIX_RE.test(afterClause))) {
          continue;
        }
        const years = Number(m[2] ?? m[7]);
        const extraMonths = m[3] ? Number(m[3]) : 0;
        if (Number.isFinite(years) && years > 0) {
          const totalMonths = years * 12 + (Number.isFinite(extraMonths) ? extraMonths : 0);
          if (isStrictUpper && totalMonths <= 12) {
            matches.push({
              months: Math.max(1, totalMonths - 1),
              shortDays: null,
              underOneMonth: false,
              isRenewal,
            });
          } else {
            matches.push({
              months: totalMonths,
              shortDays: totalMonths < 12 ? totalMonths * 30 : null,
              underOneMonth: false,
              isRenewal,
            });
          }
        }
      } else if (m[4] !== undefined || m[8] !== undefined) {
        if (!noticeStripped && (NOTICE_PREFIX_RE.test(clausePrefix) || NOTICE_PREFIX_RE.test(afterClause))) {
          continue;
        }
        const months = Number(m[4] ?? m[8]);
        if (Number.isFinite(months) && months > 0) {
          if (isStrictUpper) {
            if (months <= 1) {
              matches.push({ months: null, shortDays: 29, underOneMonth: true, isRenewal });
            } else if (months <= 12) {
              matches.push({ months: months - 1, shortDays: null, underOneMonth: false, isRenewal });
            } else {
              matches.push({ months, shortDays: null, underOneMonth: false, isRenewal });
            }
          } else {
            matches.push({
              months,
              shortDays: months < 12 ? months * 30 : null,
              underOneMonth: false,
              isRenewal,
            });
          }
        }
      } else if (m[5] !== undefined || m[9] !== undefined) {
        if (
          (!noticeStripped && (dayWeekPrefixRe.test(clausePrefix) || NOTICE_PREFIX_RE.test(afterClause))) ||
          (TRONG_THOI_HAN_RE.test(m[0]) && DEADLINE_AFTER_RE.test(afterClause))
        ) {
          continue;
        }
        const weeks = Number(m[5] ?? m[9]);
        if (Number.isFinite(weeks) && weeks > 0) {
          const totalDays = isStrictUpper ? Math.max(1, weeks * 7 - 1) : weeks * 7;
          if (totalDays >= 365) {
            matches.push({
              months: Math.max(12, Math.round(totalDays / 30)),
              shortDays: null,
              underOneMonth: false,
              isRenewal,
            });
          } else {
            matches.push({
              months: null,
              shortDays: totalDays,
              underOneMonth: totalDays < 30,
              isRenewal,
            });
          }
        }
      } else if (m[6] !== undefined || m[10] !== undefined) {
        if (
          (!noticeStripped && (dayWeekPrefixRe.test(clausePrefix) || NOTICE_PREFIX_RE.test(afterClause))) ||
          (TRONG_THOI_HAN_RE.test(m[0]) && DEADLINE_AFTER_RE.test(afterClause))
        ) {
          continue;
        }
        const rawDays = Number(m[6] ?? m[10]);
        if (Number.isFinite(rawDays) && rawDays > 0) {
          const days = isStrictUpper ? Math.max(1, rawDays - 1) : rawDays;
          if (days >= 365) {
            matches.push({
              months: Math.max(12, Math.round(days / 30)),
              shortDays: null,
              underOneMonth: false,
              isRenewal,
            });
          } else {
            matches.push({
              months: null,
              shortDays: days,
              underOneMonth: days < 30,
              isRenewal,
            });
          }
        }
      }
    }

    return matches;
  };

  const extractContractDuration = (rawText, options) => {
    const all = extractAllContractDurations(rawText, options);
    if (all.length === 0) return { months: null, shortDays: null, underOneMonth: false };
    if (all[0].months !== null && all[0].months >= 12) return all[0];
    const concrete = all.find((d) => d.shortDays !== null);
    return concrete ?? all[0];
  };

  const UNDER_ONE_MONTH_CARVEOUT_PREFIX_RE =
    /(?:(?:ngoại\s+)?trừ|không\s*(?:được\s*)?áp\s*dụng|\bexcept(?:\s+for)?|\bexcluding|\bexclude|\bnot\s+applicable\s+to|\b(?:does|shall|must|will)\s+not\s+apply\s+to)\s*(?:đối\s*với\s*|cho\s*|với\s*)?(?:các\s*|những\s*)?(?:(?:người\s+lao\s+động|nhân\s+viên|employees?|workers?)\s+)?(?:(?:giao\s+kết|ký(?:\s+kết)?|entering\s+into(?:\s+a)?|signing(?:\s+a)?)\s+)?$/iu;
  const BARE_THOI_HAN_START_RE = /^\s*thời\s*hạn\b/iu;
  const PROBATION_PREFIX_WORD_RE = /(?:thử\s*việc|\bprobation\b)/giu;
  const CONTRACT_ANCHOR_WORD_RE = /(?:hợp\s*đồng|hđlđ|\bcontracts?\b)/iu;
  const hasUnexemptedUnderOneMonthPhrase = (sentence) => {
    for (const m of sentence.matchAll(UNDER_ONE_MONTH_CONTRACT_RE)) {
      const prefix = sentence.slice(Math.max(0, m.index - 80), m.index);
      if (UNDER_ONE_MONTH_CARVEOUT_PREFIX_RE.test(prefix)) continue;
      if (BARE_THOI_HAN_START_RE.test(m[0])) {
        let lastProbationEnd = -1;
        for (const pm of prefix.matchAll(PROBATION_PREFIX_WORD_RE)) {
          lastProbationEnd = pm.index + pm[0].length;
        }
        if (lastProbationEnd !== -1 && !CONTRACT_ANCHOR_WORD_RE.test(prefix.slice(lastProbationEnd))) {
          continue;
        }
      }
      return true;
    }
    return false;
  };

  const hasAffirmativeUnderOneMonthContract = (
    rawText,
    { requireProbationInSameSentence = false, splitCommas = false } = {}
  ) => {
    const splitRe = splitCommas ? /[.,;\n]/ : /[.;\n]/;
    for (const rawSentence of String(rawText ?? "").split(splitRe)) {
      const sentence = rawSentence.trim();
      if (!sentence || PROBATION_EXEMPTION_CLAUSE_RE.test(sentence)) continue;
      if (requireProbationInSameSentence) {
        PROBATION_TRIGGER_RE.lastIndex = 0;
        if (!PROBATION_TRIGGER_RE.test(sentence)) continue;
      }
      if (hasUnexemptedUnderOneMonthPhrase(sentence)) return true;
      for (const d of extractAllContractDurations(sentence)) {
        if (d.underOneMonth) return true;
      }
    }
    return false;
  };

  const docDurations = [];
  const renewalDocDurations = [];
  let hasDocUnderOneMonthPhrase = false;
  let hasDocUnder12Phrase = false;
  let hasUnresolvedDocDefinite = false;
  for (const rawSentence of fullDocLinesJoined.split(/[.;\n]/)) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;
    const isProbationExemption = PROBATION_EXEMPTION_CLAUSE_RE.test(sentence);
    const isProbationExemptionPolicy = PROBATION_EXEMPTION_POLICY_RE.test(sentence);
    const isConditionalPolicyTier = CONDITIONAL_POLICY_TIER_RE.test(sentence);
    const sentenceDurations = extractAllContractDurations(sentence);
    // Keep contract terms even when the same sentence waives probation ("20 ngày, không thử việc"),
    // but exclude durations from policy exemption rules ("không áp dụng thử việc đối với HĐ 20 ngày"),
    // conditional multi-tier policy / termination-led clauses, or future renewal/conversion clauses
    // (which only serve as fallback if no current contract term exists).
    if (!isConditionalPolicyTier) {
      for (const d of sentenceDurations) {
        if (!isProbationExemptionPolicy || !d.underOneMonth) {
          if (d.isRenewal) {
            renewalDocDurations.push(d);
          } else {
            docDurations.push(d);
          }
        }
      }
    }
    const sentenceIsTermDecl = !NON_TERM_DECL_SENTENCE_RE.test(sentence);
    const sentenceIsOnlyRenewal =
      INDEFINITE_CONVERSION_PREFIX_RE.test(sentence) &&
      sentenceDurations.every((d) => d.isRenewal);
    const explicitUnder1mMatch =
      !isProbationExemption && !sentenceIsOnlyRenewal && sentenceIsTermDecl
        ? EXPLICIT_TERM_UNDER_1M_RE.exec(sentence)
        : null;
    const sentenceExplicitUnder1mTerm =
      Boolean(explicitUnder1mMatch) &&
      !INCIDENTAL_CLASS_REF_PREFIX_RE.test(
        sentence.slice(Math.max(0, explicitUnder1mMatch.index - 80), explicitUnder1mMatch.index)
      );
    const sentenceUnder1m =
      !isProbationExemption &&
      !sentenceIsOnlyRenewal &&
      (sentenceExplicitUnder1mTerm ||
        sentenceDurations.some((d) => !d.isRenewal && d.underOneMonth));
    const under12Match =
      !sentenceIsOnlyRenewal && sentenceIsTermDecl
        ? UNDER_12_MONTHS_CONTRACT_RE.exec(sentence)
        : null;
    const sentenceUnder12 =
      Boolean(under12Match) &&
      !INCIDENTAL_CLASS_REF_PREFIX_RE.test(
        sentence.slice(Math.max(0, under12Match.index - 80), under12Match.index)
      );
    if (sentenceExplicitUnder1mTerm) hasDocUnderOneMonthPhrase = true;
    if (sentenceUnder12) hasDocUnder12Phrase = true;
    if (
      !sentenceIsOnlyRenewal &&
      !isConditionalPolicyTier &&
      Boolean(sentence.match(DOC_DEFINITE_PHRASE_RE)) &&
      sentenceDurations.length === 0 &&
      !sentenceUnder1m &&
      !sentenceUnder12 &&
      sentenceIsTermDecl
    ) {
      hasUnresolvedDocDefinite = true;
    }
  }

  // Fallback for bare "Thời hạn: 6 tháng" ONLY when no explicit contract term or indefinite phrase
  // exists elsewhere, AND only before the first numbered section or under an explicit contract-term heading.
  if (!hasDocIndefinite && docDurations.length === 0) {
    let allowBareTermLabel = true;
    for (const rawLine of joinedDocLines) {
      const ln = rawLine.trim();
      if (!ln) continue;
      if (BARE_TERM_LABEL_RE.test(ln)) {
        if (allowBareTermLabel && !PROBATION_EXEMPTION_CLAUSE_RE.test(ln)) {
          const rewritten = ln.replace(BARE_TERM_LABEL_RE, "thời hạn hợp đồng: ");
          const bareDurations = extractAllContractDurations(rewritten);
          for (const d of bareDurations) {
            docDurations.push(d);
          }
        }
        continue;
      }
      if (SECTION_HEADING_RE.test(ln)) {
        allowBareTermLabel =
          CONTRACT_TERM_HEADING_RE.test(ln) && !NON_CONTRACT_SECTION_RE.test(ln);
      } else if (NON_CONTRACT_SECTION_RE.test(ln)) {
        allowBareTermLabel = false;
      }
    }
  }
  if (
    !hasDocIndefinite &&
    !hasUnresolvedDocDefinite &&
    docDurations.length === 0 &&
    renewalDocDurations.length > 0
  ) {
    docDurations.push(...renewalDocDurations);
  }

  const hasDoc12Plus =
    docDurations.some((d) => d.months !== null && d.months >= 12) ||
    (hasUnresolvedDocDefinite &&
      docDurations.length === 0 &&
      !hasDocUnderOneMonthPhrase &&
      !hasDocUnder12Phrase);
  const docShortEntries = docDurations.filter(
    (d) => (d.months !== null && d.months < 12) || d.shortDays !== null
  );
  const hasExplicitDocShortDuration = docShortEntries.length > 0;
  const hasDocShortAny =
    hasExplicitDocShortDuration || hasDocUnderOneMonthPhrase || hasDocUnder12Phrase;
  const hasDocShortAtLeastOneMonth = docShortEntries.some((d) => !d.underOneMonth);
  const concreteShortDays = docShortEntries
    .map((d) => d.shortDays)
    .filter((d) => d !== null);
  const docShortDefiniteDays =
    concreteShortDays.length > 0 ? Math.max(...concreteShortDays) : null;
  const hasDocDefiniteAny = hasDocDefinite || hasDoc12Plus || hasExplicitDocShortDuration;
  const effectiveDocIndefinite =
    hasDocIndefinite ||
    (hasDocIndefiniteConversion && !hasDocDefiniteAny && !hasDocShortAny) ||
    (hasDocIndefinitePolicyMention &&
      !hasDocDefiniteAny &&
      !hasDocShortAny &&
      !hasDocDefinitePolicyMention);
  const effectiveDocDefinite =
    hasDocDefinite ||
    (hasDocDefinitePolicyMention &&
      !hasDocIndefinite &&
      !hasDocIndefiniteConversion &&
      !hasDocIndefinitePolicyMention &&
      !hasDocShortAny);

  // Only apply document-level fallback when the document describes a single unambiguous contract type;
  // incidental under-1m/under-12m phrase mentions must NOT downgrade an explicit indefinite or 12+m term.
  const unambiguousDocTermType =
    effectiveDocIndefinite && !hasDocDefiniteAny
      ? "indefinite"
      : !effectiveDocIndefinite && hasDoc12Plus && !hasExplicitDocShortDuration
        ? "definite_12_plus"
        : !effectiveDocIndefinite && !hasDoc12Plus && hasDocShortAny
          ? "short_definite"
          : !effectiveDocIndefinite && effectiveDocDefinite && !hasExplicitDocShortDuration
            ? "definite_12_plus"
            : null;
  const STANDALONE_PROBATION_TITLE_RE =
    /^(?:#{1,6}\s+)?[*_]{0,2}(?:hợp\s*đồng\s*thử\s*việc|\bprobation(?:ary)?\s+(?:contract|agreement)\b)/iu;
  const LABOR_CONTRACT_TITLE_RE =
    /(?:hợp\s*đồng\s*lao\s*động|\b(?:labor|employment)\s+contract\b)/iu;
  const firstNonEmptyDocLines = joinedDocLines
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 15);
  const firstContractTitleLine = firstNonEmptyDocLines.find(
    (l) => STANDALONE_PROBATION_TITLE_RE.test(l) || LABOR_CONTRACT_TITLE_RE.test(l)
  );
  const isStandaloneProbationContract =
    Boolean(firstContractTitleLine) &&
    STANDALONE_PROBATION_TITLE_RE.test(firstContractTitleLine) &&
    !LABOR_CONTRACT_TITLE_RE.test(firstContractTitleLine);
  const hasDocExplicitUnderOneMonth =
    hasDocUnderOneMonthPhrase || docShortEntries.some((d) => d.underOneMonth);
  const unambiguousDocUnderOneMonth =
    !isStandaloneProbationContract &&
    !effectiveDocIndefinite &&
    !hasDoc12Plus &&
    !hasDocShortAtLeastOneMonth &&
    hasDocExplicitUnderOneMonth;
  // Derive executive status only from employee job-title lines (ignore employer rep / signature blocks)
  const docHasEmployeeExecLine = lines.some((l) => {
    const ln = normalizeForMatch(l);
    return EXEC_ROLE_RE.test(ln) && !EMPLOYER_REP_LINE_RE.test(ln);
  });
  const docHasCollegeHint =
    fullDocNorm.includes("đại học") ||
    fullDocNorm.includes("cao đẳng") ||
    fullDocNorm.includes("kỹ sư") ||
    fullDocNorm.includes("college") ||
    fullDocNorm.includes("university");
  const docHasVocationalHint =
    fullDocNorm.includes("trung cấp") ||
    fullDocNorm.includes("công nhân kỹ thuật") ||
    fullDocNorm.includes("vocational");
  const docHasOtherRoleHint =
    fullDocNorm.includes("lao động phổ thông") ||
    fullDocNorm.includes("công việc khác") ||
    fullDocNorm.includes("unskilled") ||
    fullDocNorm.includes("general labor");
  const unambiguousDocExec =
    docHasEmployeeExecLine &&
    !fullDocNorm.includes("nhân viên") &&
    !fullDocNorm.includes("kỹ sư") &&
    !fullDocNorm.includes("kế toán");

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = String(lines[i] ?? "");
    const norm = normalizeForMatch(rawLine);
    const lineNum = i + 1;
    const excerpt = rawLine.trim().slice(0, 260);
    if (!excerpt) continue;

    // 1. Probation cap checks (Art. 25, Labor Code 45/2019/QH14)
    const isExecutiveLine = EXEC_ROLE_RE.test(norm) && !EMPLOYER_REP_LINE_RE.test(norm);
    const isCollegeLine =
      norm.includes("đại học") ||
      norm.includes("cao đẳng") ||
      norm.includes("college") ||
      norm.includes("university");
    const isVocationalLine =
      norm.includes("trung cấp") || norm.includes("công nhân kỹ thuật") || norm.includes("vocational");
    const isOtherRoleLine =
      norm.includes("lao động phổ thông") ||
      norm.includes("công việc khác") ||
      norm.includes("unskilled") ||
      norm.includes("general labor");

    // Strip calendar dates ("ngày 15 tháng 7 năm 2026", "tháng 1 năm 2026") before scanning probation durations
    const normNoDates = stripCalendarDates(norm);
    let maxProbationDays = null;
    PROBATION_TRIGGER_RE.lastIndex = 0;
    let trigMatch;
    while ((trigMatch = PROBATION_TRIGGER_RE.exec(normNoDates)) !== null) {
      const beforeTrigger = normNoDates.slice(Math.max(0, trigMatch.index - 24), trigMatch.index);
      // Skip post-probation transition clauses ("Sau khi kết thúc thử việc ký HĐLĐ 12 tháng")
      if (/(?:kết\s*thúc|hết\s*(?:thời\s*gian)?|sau\s*(?:khi)?|after\s+)\s*$/iu.test(beforeTrigger)) {
        continue;
      }
      // Also check duration directly preceding the trigger (e.g. "90 ngày thử việc" / "3 tháng thử việc")
      const preDays = PRE_PROBATION_DAYS_RE.exec(beforeTrigger);
      if (preDays) {
        const d = Number(preDays[1]);
        if (Number.isFinite(d) && (maxProbationDays === null || d > maxProbationDays)) {
          maxProbationDays = d;
        }
      }
      const preMonths = PRE_PROBATION_MONTHS_RE.exec(beforeTrigger);
      if (preMonths) {
        const d = Number(preMonths[1]) * 30;
        if (Number.isFinite(d) && (maxProbationDays === null || d > maxProbationDays)) {
          maxProbationDays = d;
        }
      }
      const afterTrigger = normNoDates.slice(
        trigMatch.index + trigMatch[0].length,
        trigMatch.index + trigMatch[0].length + 70
      );
      // Stop window at clause separator, notice phrase, or contract phrase (Unicode-safe word boundary for "ký")
      const clauseWindow =
        afterTrigger.split(
          /[,;.\n]|báo\s*trước|notice|hợp\s*đồng|hđlđ|(?<![\p{L}\p{N}])ký(?![\p{L}\p{N}])|contract/iu
        )[0] || "";
      DURATION_DAYS_RE.lastIndex = 0;
      let dm;
      while ((dm = DURATION_DAYS_RE.exec(clauseWindow)) !== null) {
        const d = Number(dm[1]);
        if (Number.isFinite(d) && (maxProbationDays === null || d > maxProbationDays)) {
          maxProbationDays = d;
        }
      }
      DURATION_MONTHS_RE.lastIndex = 0;
      let mm;
      while ((mm = DURATION_MONTHS_RE.exec(clauseWindow)) !== null) {
        const d = Number(mm[1]) * 30;
        if (Number.isFinite(d) && (maxProbationDays === null || d > maxProbationDays)) {
          maxProbationDays = d;
        }
      }
    }

    if (maxProbationDays !== null && Number.isFinite(maxProbationDays)) {
      const isUnderOneMonthLine =
        !isStandaloneProbationContract &&
        hasAffirmativeUnderOneMonthContract(norm, {
          requireProbationInSameSentence: true,
          splitCommas:
            unambiguousDocTermType === "indefinite" ||
            unambiguousDocTermType === "definite_12_plus",
        });
      if (maxProbationDays > 0 && (isUnderOneMonthLine || unambiguousDocUnderOneMonth)) {
        findings.push({
          source: "clause",
          ruleId: "labor-probation-short-term-prohibited",
          category: "labor_probation",
          severity: "critical",
          line: lineNum,
          employeeId: null,
          excerpt,
          statutoryRefs: ["45/2019/QH14 (Điều 24, Khoản 3)"],
          title: {
            en: `Probation (${maxProbationDays} days) is prohibited for labor contracts under 1 month (Art. 24(3) Labor Code 45/2019/QH14)`,
            vi: `Không được áp dụng thử việc (${maxProbationDays} ngày) đối với HĐLĐ có thời hạn dưới 01 tháng (Khoản 3 Điều 24 BLLĐ 45/2019/QH14)`,
          },
          riskSummary: {
            en: "Art. 24(3) of Labor Code 45/2019/QH14 strictly prohibits probation for contracts shorter than 1 month.",
            vi: "Khoản 3 Điều 24 Bộ luật Lao động 45/2019/QH14 nghiêm cấm áp dụng thử việc với hợp đồng dưới 01 tháng.",
          },
          remediation: {
            en: "Remove the probation clause (set probation to 0 days) for labor contracts under 1 month.",
            vi: "Loại bỏ điều khoản thử việc (0 ngày) đối với hợp đồng lao động có thời hạn dưới 01 tháng.",
          },
        });
      } else {
        const hasKnownTier =
          isExecutiveLine ||
          isOtherRoleLine ||
          isVocationalLine ||
          isCollegeLine ||
          unambiguousDocExec ||
          docHasOtherRoleHint ||
          docHasVocationalHint ||
          docHasCollegeHint;
        const cap =
          isExecutiveLine || unambiguousDocExec
            ? 180
            : isOtherRoleLine || (!isCollegeLine && !isVocationalLine && docHasOtherRoleHint)
              ? 6
              : isVocationalLine || (!isCollegeLine && docHasVocationalHint)
                ? 30
                : 60;
        if (maxProbationDays > cap) {
          findings.push({
            source: "clause",
            ruleId: "labor-probation-cap-exceeded",
            category: "labor_probation",
            severity: maxProbationDays > 180 ? "critical" : "high",
            line: lineNum,
            employeeId: null,
            excerpt,
            statutoryRefs: ["45/2019/QH14 (Điều 25)", "145/2020/NĐ-CP"],
            title: {
              en: `Probation period (${maxProbationDays} days) exceeds statutory cap (${cap} days) under Labor Code 45/2019/QH14 Art. 25`,
              vi: `Thời gian thử việc (${maxProbationDays} ngày) vượt trần luật định (${cap} ngày) theo Điều 25 BLLĐ 45/2019/QH14`,
            },
            riskSummary: {
              en: "Labor Code 45/2019/QH14 Art. 25 caps probation at 180 days (enterprise executives), 60 days (college+), 30 days (vocational/intermediate), and 6 working days (other roles).",
              vi: "Điều 25 Bộ luật Lao động 45/2019/QH14 giới hạn thử việc tối đa 180 ngày (người quản lý doanh nghiệp), 60 ngày (cao đẳng trở lên), 30 ngày (trung cấp/công nhân kỹ thuật), và 6 ngày làm việc (công việc khác).",
            },
            remediation: {
              en: `Reduce probation period to <= ${cap} days (or explicitly document enterprise executive status under Law 59/2020/QH14 if <= 180 days).`,
              vi: `Điều chỉnh thời gian thử việc không quá ${cap} ngày (hoặc ghi rõ chức danh người quản lý doanh nghiệp theo Luật Doanh nghiệp 59/2020/QH14 nếu <= 180 ngày).`,
            },
          });
        } else if (!hasKnownTier && maxProbationDays > 6) {
          findings.push({
            source: "clause",
            ruleId: "labor-probation-tier-unspecified",
            category: "labor_probation",
            severity: "medium",
            line: lineNum,
            employeeId: null,
            excerpt,
            statutoryRefs: ["45/2019/QH14 (Điều 25)"],
            title: {
              en: `Probation (${maxProbationDays} days) exceeds 6 working days without explicit qualification tier`,
              vi: `Thời gian thử việc (${maxProbationDays} ngày) vượt 6 ngày làm việc nhưng chưa ghi rõ trình độ/nhóm công việc`,
            },
            riskSummary: {
              en: "Art. 25 Labor Code 45/2019/QH14 permits >6 working days of probation only when the role requires vocational (<=30d), college+ (<=60d), or enterprise executive (<=180d) qualifications.",
              vi: "Điều 25 BLLĐ 45/2019/QH14 chỉ cho phép thử việc trên 6 ngày làm việc đối với vị trí đòi hỏi trình độ trung cấp (<=30 ngày), cao đẳng trở lên (<=60 ngày) hoặc người quản lý DN (<=180 ngày).",
            },
            remediation: {
              en: "State the required qualification tier explicitly in the contract or limit probation to <= 6 working days.",
              vi: "Ghi rõ yêu cầu trình độ/chức danh trong hợp đồng hoặc giới hạn thử việc tối đa 6 ngày làm việc.",
            },
          });
        }
      }
    }

    // 2. Overtime cap checks (Art. 107, Labor Code 45/2019/QH14 & Decree 145/2020/NĐ-CP)
    const otMonthMatch = OT_MONTH_RE.exec(norm);
    if (otMonthMatch) {
      const hours = Number(otMonthMatch[1]);
      if (hours > MAX_MONTHLY_OVERTIME_HOURS) {
        findings.push({
          source: "clause",
          ruleId: "labor-overtime-monthly-cap",
          category: "labor_overtime",
          severity: "high",
          line: lineNum,
          employeeId: null,
          excerpt,
          statutoryRefs: ["45/2019/QH14 (Điều 107)", "145/2020/NĐ-CP (Điều 60-62)"],
          title: {
            en: `Monthly overtime (${hours}h/month) exceeds statutory 40h/month cap (Labor Code 45/2019/QH14 Art. 107)`,
            vi: `Làm thêm giờ (${hours} giờ/tháng) vượt trần 40 giờ/tháng theo Điều 107 BLLĐ 45/2019/QH14`,
          },
          riskSummary: {
            en: "Standard statutory monthly overtime cannot exceed 40 hours/month under Art. 107 Labor Code 45/2019/QH14.",
            vi: "Điều 107 Bộ luật Lao động 45/2019/QH14 giới hạn số giờ làm thêm không quá 40 giờ trong 01 tháng.",
          },
          remediation: {
            en: "Cap monthly overtime at <= 40 hours/month and ensure employee written consent under Decree 145/2020/NĐ-CP.",
            vi: "Giới hạn làm thêm giờ tối đa 40 giờ/tháng và có sự đồng ý của người lao động theo Nghị định 145/2020/NĐ-CP.",
          },
        });
      }
    }

    const otYearMatch = OT_YEAR_RE.exec(norm);
    if (otYearMatch) {
      const hours = Number(otYearMatch[1]);
      if (hours > MAX_ANNUAL_OVERTIME_HOURS_SPECIAL) {
        findings.push({
          source: "clause",
          ruleId: "labor-overtime-annual-cap",
          category: "labor_overtime",
          severity: "critical",
          line: lineNum,
          employeeId: null,
          excerpt,
          statutoryRefs: ["45/2019/QH14 (Điều 107)", "145/2020/NĐ-CP (Điều 61-62)"],
          title: {
            en: `Annual overtime (${hours}h/year) exceeds absolute statutory 300h/year ceiling`,
            vi: `Làm thêm giờ (${hours} giờ/năm) vượt trần tuyệt đối 300 giờ/năm theo Điều 107 BLLĐ 45/2019/QH14`,
          },
          riskSummary: {
            en: "Even in special statutory sectors under Art. 107(3), annual overtime must never exceed 300 hours/year.",
            vi: "Ngay cả trong các ngành nghề đặc biệt tại Khoản 3 Điều 107 BLLĐ 2019, tổng giờ làm thêm không được vượt quá 300 giờ/năm.",
          },
          remediation: {
            en: "Reduce annual overtime cap to <= 200h/year (or <= 300h/year only for eligible Art. 107(3) sectors with provincial notice).",
            vi: "Giảm trần làm thêm giờ xuống <= 200 giờ/năm (hoặc <= 300 giờ/năm chỉ khi thuộc ngành nghề Điều 107.3 và đã thông báo Sở LĐTBXH/Sở Nội vụ).",
          },
        });
      } else if (hours > MAX_ANNUAL_OVERTIME_HOURS_STANDARD) {
        findings.push({
          source: "clause",
          ruleId: "labor-overtime-annual-special-sector",
          category: "labor_overtime",
          severity: "medium",
          line: lineNum,
          employeeId: null,
          excerpt,
          statutoryRefs: ["45/2019/QH14 (Điều 107)", "145/2020/NĐ-CP (Điều 62)"],
          title: {
            en: `Annual overtime (${hours}h/year) exceeds standard 200h/year cap — verify special-sector eligibility & provincial notice`,
            vi: `Làm thêm giờ (${hours} giờ/năm) vượt mức thường 200 giờ/năm — cần thuộc ngành đặc biệt và thông báo cơ quan lao động`,
          },
          riskSummary: {
            en: "Overtime between 201 and 300 hours/year is permitted only in statutory special sectors (Art. 107(3)) with written notice to the provincial labor authority.",
            vi: "Làm thêm từ 201 đến 300 giờ/năm chỉ áp dụng cho ngành nghề đặc biệt (Khoản 3 Điều 107 BLLĐ) và phải thông báo bằng văn bản cho cơ quan chuyên môn về lao động cấp tỉnh.",
          },
          remediation: {
            en: "Cap at 200h/year for general roles, or document special-sector basis & provincial notification per Decree 145/2020/NĐ-CP Art. 62.",
            vi: "Giới hạn 200 giờ/năm cho ngành thông thường, hoặc bổ sung căn cứ ngành nghề đặc biệt và thông báo cấp tỉnh theo Điều 62 NĐ 145/2020/NĐ-CP.",
          },
        });
      }
    }

    // 3. Unlawful unilateral termination without notice/cause or insufficient notice (Art. 35 & 36, Decree 145/2020 Art. 7)
    const atWillMatch = AT_WILL_TERMINATION_RE.exec(norm);
    if (atWillMatch) {
      const prefix = norm.slice(Math.max(0, atWillMatch.index - 40), atWillMatch.index);
      const isNoCauseAtWill = AT_WILL_NO_CAUSE_RE.test(norm);
      const isStatutoryExemption = !isNoCauseAtWill && STATUTORY_NO_NOTICE_EXEMPTION_RE.test(norm);
      if (!NEGATION_PREFIX_RE.test(prefix) && !isStatutoryExemption) {
        findings.push({
          source: "clause",
          ruleId: "labor-unilateral-termination-notice",
          category: "labor_termination",
          severity: "critical",
          line: lineNum,
          employeeId: null,
          excerpt,
          statutoryRefs: ["45/2019/QH14 (Điều 35, Điều 36)", "145/2020/NĐ-CP (Điều 7)"],
          title: {
            en: "Unlawful at-will / immediate unilateral termination clause without statutory cause or advance notice",
            vi: "Điều khoản đơn phương chấm dứt hợp đồng ngay lập tức không báo trước / không căn cứ luật định",
          },
          riskSummary: {
            en: "Vietnam Labor Code 45/2019/QH14 Art. 36 prohibits at-will employer termination; employers need statutory grounds and 45 days (indefinite), 30 days (12-36m), or 3 working days (<12m) advance notice (120 days for enterprise executives under Decree 145/2020/NĐ-CP Art. 7).",
            vi: "Điều 36 Bộ luật Lao động 45/2019/QH14 yêu cầu người sử dụng lao động có căn cứ luật định và báo trước tối thiểu 45 ngày (HĐLĐ không xác định thời hạn), 30 ngày (12-36 tháng), hoặc 3 ngày làm việc (<12 tháng); riêng người quản lý doanh nghiệp tối thiểu 120 ngày theo Điều 7 NĐ 145/2020/NĐ-CP.",
          },
          remediation: {
            en: "Replace with statutory unilateral termination grounds and advance notice periods under Art. 35 & Art. 36 Labor Code 45/2019/QH14 and Decree 145/2020/NĐ-CP Art. 7.",
            vi: "Sửa lại điều khoản theo đúng căn cứ và thời hạn báo trước tại Điều 35, Điều 36 BLLĐ 45/2019/QH14 và Điều 7 NĐ 145/2020/NĐ-CP.",
          },
        });
      }
    } else if (
      (norm.includes("chấm dứt") || norm.includes("terminat")) &&
      !norm.includes("thử việc") &&
      !norm.includes("probation")
    ) {
      // Split single-line multi-tier clauses using Unicode-safe word boundaries
      const noticeSegments = norm.split(
        /[,;]|(?<![\p{L}\p{N}])(?:và|hoặc|and|or)(?![\p{L}\p{N}])/iu
      );
      let prevSegmentHadNotice = false;
      for (const rawSeg of noticeSegments) {
        const seg = rawSeg.trim();
        if (!seg) continue;
        const segHasContractTier =
          /(?:không\s*xác\s*định|xác\s*định\s*thời\s*hạn|\bindefinite\b|\bdefinite\b|dưới\s*12\s*tháng|under\s*12\s*months|quản\s*lý\s*doanh\s*nghiệp|enterprise\s+(?:executive|manager))/iu.test(
            seg
          );
        const segIsSettlementOrHandover =
          /(?:thanh\s*toán|bàn\s*giao|quyết\s*toán|payment|settlement|handover)/iu.test(seg);
        const explicitNoticeMatch = TERMINATION_NOTICE_RE.exec(seg);
        const m =
          explicitNoticeMatch ||
          (prevSegmentHadNotice && segHasContractTier && !segIsSettlementOrHandover
            ? DURATION_DAYS_RE.exec(seg)
            : null);
        DURATION_DAYS_RE.lastIndex = 0;
        if (!m) continue;
        prevSegmentHadNotice = true;
        const noticeDays = Number(m[1]);
        const segExec = EXEC_ROLE_RE.test(seg) && !EMPLOYER_REP_LINE_RE.test(seg);
        const noticeValueRe = new RegExp(
          `(?<!\\d)${m[1]}\\s*${PAREN_WORD_OPT}(?:ngày|days?)$`,
          "iu"
        );
        const strippedMatchSpan = m[0].replace(noticeValueRe, "");
        const segWithoutNotice = `${seg.slice(0, m.index)}${strippedMatchSpan} ${seg.slice(m.index + m[0].length)}`;
        const segDuration = extractContractDuration(segWithoutNotice, { noticeStripped: true });
        const segMonths = segDuration.months;
        const segShortDefiniteDays = segDuration.shortDays;
        const segExplicitDefinite12Plus = segMonths !== null && segMonths >= 12;
        const segShortDefinite =
          new RegExp(
            `(?:(?<!không )dưới\\s*12\\s*${PAREN_TERM_OPT}tháng|<\\s*12\\s*${PAREN_TERM_OPT}tháng|(?<!not )under\\s*12\\s*${PAREN_TERM_OPT}months|(?<!not )(?<!no )less\\s+than\\s+12\\s*${PAREN_TERM_OPT}months|<\\s*12\\s*${PAREN_TERM_OPT}months)`,
            "iu"
          ).test(seg) ||
          (segMonths !== null && segMonths < 12) ||
          (segMonths === null && segShortDefiniteDays !== null);
        const segIndefinite =
          seg.includes("không xác định thời hạn") || /\bindefinite\b/iu.test(seg);
        const segDefinite12Plus =
          !segShortDefinite &&
          !segIndefinite &&
          (seg.includes("xác định thời hạn") || /\bdefinite\b/iu.test(seg));

        const computeExecShortNotice = (days) =>
          days !== null ? Math.max(3, Math.ceil(days / 4)) : 3;

        const segHasExplicitTier = segIndefinite || segDefinite12Plus || segShortDefinite;
        const applyDocExecOverride =
          unambiguousDocExec && (unambiguousDocTermType !== null || !segHasExplicitTier);

        let minNotice = 3;
        if (segExec || applyDocExecOverride) {
          if (segIndefinite || segExplicitDefinite12Plus) {
            minNotice = 120;
          } else if (segShortDefinite) {
            minNotice = computeExecShortNotice(
              segShortDefiniteDays ??
                (unambiguousDocTermType === "short_definite" ? docShortDefiniteDays : null)
            );
          } else if (unambiguousDocTermType === "short_definite") {
            minNotice = computeExecShortNotice(docShortDefiniteDays);
          } else {
            minNotice = 120;
          }
        } else if (segShortDefinite) {
          minNotice = 3;
        } else if (segIndefinite) {
          minNotice = 45;
        } else if (segExplicitDefinite12Plus) {
          minNotice = 30;
        } else if (unambiguousDocTermType === "short_definite" && hasExplicitDocShortDuration) {
          minNotice = 3;
        } else if (segDefinite12Plus) {
          minNotice = 30;
        } else if (unambiguousDocTermType === "short_definite") {
          minNotice = 3;
        } else if (unambiguousDocTermType === "indefinite") {
          minNotice = 45;
        } else if (unambiguousDocTermType === "definite_12_plus") {
          minNotice = 30;
        } else if (effectiveDocIndefinite) {
          minNotice = 45;
        } else if (hasDoc12Plus && hasExplicitDocShortDuration) {
          minNotice = 30;
        }

        if (Number.isFinite(noticeDays) && noticeDays < minNotice) {
          findings.push({
            source: "clause",
            ruleId: "labor-termination-notice-insufficient",
            category: "labor_termination",
            severity: "high",
            line: lineNum,
            employeeId: null,
            excerpt,
            statutoryRefs: ["45/2019/QH14 (Điều 35, Điều 36)", "145/2020/NĐ-CP (Điều 7)"],
            title: {
              en: `Termination advance notice (${noticeDays} days) is below statutory minimum (${minNotice} days)`,
              vi: `Thời hạn báo trước chấm dứt HĐLĐ (${noticeDays} ngày) thấp hơn mức tối thiểu luật định (${minNotice} ngày)`,
            },
            riskSummary: {
              en: "Labor Code 45/2019/QH14 Art. 35/36 & Decree 145/2020/NĐ-CP Art. 7 require >= 120 days (enterprise executives, or >= 1/4 contract duration for <12m), >= 45 days (indefinite), >= 30 days (12-36m), or >= 3 working days (<12m).",
              vi: "Điều 35, 36 BLLĐ 45/2019/QH14 & Điều 7 NĐ 145/2020/NĐ-CP yêu cầu báo trước tối thiểu 120 ngày (người quản lý DN, hoặc >= 1/4 thời hạn HĐ nếu dưới 12 tháng), 45 ngày (không xác định thời hạn), 30 ngày (12-36 tháng), hoặc 3 ngày làm việc (<12 tháng).",
            },
            remediation: {
              en: `Increase termination advance notice to >= ${minNotice} days.`,
              vi: `Điều chỉnh thời hạn báo trước chấm dứt hợp đồng lên tối thiểu ${minNotice} ngày.`,
            },
          });
        }
      }
    }

    // 4. Unlawful compulsory BHXH opt-out / cash-in-lieu clause (skip negated prohibitions)
    const bhxhMatch = BHXH_OPTOUT_RE.exec(norm);
    if (bhxhMatch) {
      const prefix = norm.slice(Math.max(0, bhxhMatch.index - 40), bhxhMatch.index);
      if (!NEGATION_PREFIX_RE.test(prefix)) {
        findings.push({
          source: "clause",
          ruleId: "bhxh-compulsory-opt-out-prohibited",
          category: "social_insurance",
          severity: "critical",
          line: lineNum,
          employeeId: null,
          excerpt,
          statutoryRefs: [
            postBhxh2025 ? "41/2024/QH15 (Điều 2)" : "58/2014/QH13 (Điều 2)",
            "45/2019/QH14 (Điều 168)",
          ],
          title: {
            en: "Unlawful compulsory Social Insurance (BHXH) opt-out or cash-in-lieu clause",
            vi: "Thỏa thuận không tham gia hoặc trả tiền mặt thay cho đóng BHXH bắt buộc là trái luật",
          },
          riskSummary: {
            en: postBhxh2025
              ? "Under Social Insurance Law 41/2024/QH15 (effective 2025-07-01), compulsory BHXH cannot be waived by agreement and covers full-time workers, eligible part-time workers (>= reference level), non-salaried enterprise managers, and registered HKD owners."
              : "Compulsory BHXH under Art. 168 Labor Code 45/2019/QH14 and Social Insurance Law cannot be waived for eligible employees; note Law 41/2024/QH15 further expands coverage from 2025-07-01.",
            vi: postBhxh2025
              ? "Theo Luật BHXH 41/2024/QH15 (hiệu lực 01/07/2025), không được thỏa thuận miễn đóng BHXH bắt buộc; phạm vi bắt buộc mở rộng sang lao động bán thời gian đủ ngưỡng tham chiếu, người quản lý không hưởng lương và chủ hộ kinh doanh có đăng ký."
              : "Không được thỏa thuận không tham gia BHXH bắt buộc cho đối tượng thuộc diện đóng theo Điều 168 BLLĐ 2019; lưu ý Luật BHXH 41/2024/QH15 mở rộng thêm đối tượng từ 01/07/2025.",
          },
          remediation: {
            en: `Remove the BHXH opt-out/cash-in-lieu clause and enroll all eligible workers under ${postBhxh2025 ? "Law 41/2024/QH15" : "applicable Social Insurance Law"}.`,
            vi: `Bỏ điều khoản miễn đóng/trả tiền thay BHXH và đăng ký đóng BHXH bắt buộc đầy đủ theo ${postBhxh2025 ? "Luật BHXH 41/2024/QH15" : "Luật BHXH hiện hành"}.`,
          },
        });
      }
    }
  }

  return findings;
}

/**
 * Validates and normalizes a single employee onboarding record.
 */
export function validateEmployeeRecord(
  raw,
  idx,
  defaultAsOfDate,
  { overrideAsOfDate = null } = {}
) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`employees[${idx}] must be a JSON object`);
  }
  const employeeId =
    typeof raw.employee_id === "string" && raw.employee_id.trim()
      ? raw.employee_id.trim().slice(0, 64)
      : `EMP-${String(idx + 1).padStart(3, "0")}`;

  if (typeof raw.worker_type !== "string" || !WORKER_TYPE_SET.has(raw.worker_type.trim())) {
    throw new Error(
      `employees[${idx}] (${employeeId}) invalid worker_type "${String(raw.worker_type ?? "")}" (expected ${WORKER_TYPES.join("|")})`
    );
  }
  const workerType = raw.worker_type.trim();

  let contractTermMonths = null;
  if (raw.contract_term_months !== null && raw.contract_term_months !== undefined) {
    if (
      typeof raw.contract_term_months !== "number" ||
      !Number.isFinite(raw.contract_term_months) ||
      raw.contract_term_months < 0 ||
      raw.contract_term_months > 600
    ) {
      throw new Error(`employees[${idx}] (${employeeId}) contract_term_months must be null or 0..600`);
    }
    contractTermMonths = raw.contract_term_months;
  }

  const probationDays = raw.probation_days ?? 0;
  if (
    typeof probationDays !== "number" ||
    !Number.isInteger(probationDays) ||
    probationDays < 0 ||
    probationDays > 1000
  ) {
    throw new Error(`employees[${idx}] (${employeeId}) probation_days must be an integer 0..1000`);
  }

  if (
    workerType === "part_time" &&
    (raw.monthly_salary_vnd === undefined || raw.monthly_salary_vnd === null)
  ) {
    throw new Error(
      `employees[${idx}] (${employeeId}) monthly_salary_vnd is required for part_time workers to evaluate Law 41/2024/QH15 Art. 2(1)(l)`
    );
  }
  const monthlySalaryVnd = raw.monthly_salary_vnd ?? 0;
  if (
    typeof monthlySalaryVnd !== "number" ||
    !Number.isFinite(monthlySalaryVnd) ||
    monthlySalaryVnd < 0 ||
    monthlySalaryVnd > MAX_SALARY_VND
  ) {
    throw new Error(`employees[${idx}] (${employeeId}) monthly_salary_vnd must be a number 0..${MAX_SALARY_VND}`);
  }

  if (typeof raw.bhxh_enrolled !== "boolean") {
    throw new Error(`employees[${idx}] (${employeeId}) bhxh_enrolled must be a boolean`);
  }

  if (raw.special_overtime_sector !== undefined && typeof raw.special_overtime_sector !== "boolean") {
    throw new Error(
      `employees[${idx}] (${employeeId}) special_overtime_sector must be a boolean when provided`
    );
  }

  let qualificationTier = null;
  if (raw.qualification_tier !== undefined && raw.qualification_tier !== null) {
    if (
      typeof raw.qualification_tier !== "string" ||
      !Object.hasOwn(QUALIFICATION_TIERS, raw.qualification_tier.trim())
    ) {
      throw new Error(
        `employees[${idx}] (${employeeId}) invalid qualification_tier "${String(raw.qualification_tier)}"`
      );
    }
    qualificationTier = raw.qualification_tier.trim();
  }

  let hkdTaxMethod = null;
  if (raw.hkd_tax_method !== undefined && raw.hkd_tax_method !== null) {
    if (
      typeof raw.hkd_tax_method !== "string" ||
      !VALID_HKD_TAX_METHODS.has(raw.hkd_tax_method.trim())
    ) {
      throw new Error(
        `employees[${idx}] (${employeeId}) invalid hkd_tax_method "${String(raw.hkd_tax_method)}" (expected declaration|presumptive|unknown)`
      );
    }
    hkdTaxMethod = raw.hkd_tax_method.trim();
  }

  const overtimeHoursMonth = raw.overtime_hours_month ?? 0;
  if (
    typeof overtimeHoursMonth !== "number" ||
    !Number.isFinite(overtimeHoursMonth) ||
    overtimeHoursMonth < 0 ||
    overtimeHoursMonth > 744
  ) {
    throw new Error(`employees[${idx}] (${employeeId}) overtime_hours_month must be 0..744`);
  }

  const overtimeHoursYear = raw.overtime_hours_year ?? 0;
  if (
    typeof overtimeHoursYear !== "number" ||
    !Number.isFinite(overtimeHoursYear) ||
    overtimeHoursYear < 0 ||
    overtimeHoursYear > 8784
  ) {
    throw new Error(`employees[${idx}] (${employeeId}) overtime_hours_year must be 0..8784`);
  }

  let terminationNoticeDays = null;
  if (raw.termination_notice_days !== undefined && raw.termination_notice_days !== null) {
    if (
      typeof raw.termination_notice_days !== "number" ||
      !Number.isInteger(raw.termination_notice_days) ||
      raw.termination_notice_days < 0 ||
      raw.termination_notice_days > 365
    ) {
      throw new Error(`employees[${idx}] (${employeeId}) termination_notice_days must be an integer 0..365`);
    }
    terminationNoticeDays = raw.termination_notice_days;
  }

  // Explicit caller asOfDate (--as-of) takes precedence over per-record as_of_date
  const asOfDate = overrideAsOfDate
    ? overrideAsOfDate
    : raw.as_of_date
      ? validateIsoDate(raw.as_of_date, `employees[${idx}].as_of_date`)
      : defaultAsOfDate;

  let citedDocuments = [];
  if (raw.cited_documents !== undefined && raw.cited_documents !== null) {
    if (!Array.isArray(raw.cited_documents)) {
      throw new Error(
        `employees[${idx}] (${employeeId}) cited_documents must be an array of non-empty strings`
      );
    }
    if (raw.cited_documents.length > 30) {
      throw new Error(
        `employees[${idx}] (${employeeId}) cited_documents exceeds maximum of 30 entries`
      );
    }
    citedDocuments = raw.cited_documents.map((item, docIdx) => {
      if (typeof item !== "string" || !item.trim()) {
        throw new Error(
          `employees[${idx}] (${employeeId}) cited_documents[${docIdx}] must be a non-empty string`
        );
      }
      if (item.trim().length > 256) {
        throw new Error(
          `employees[${idx}] (${employeeId}) cited_documents[${docIdx}] exceeds 256 characters`
        );
      }
      return item.trim();
    });
  }

  return {
    employee_id: employeeId,
    full_name:
      typeof raw.full_name === "string" && raw.full_name.trim()
        ? raw.full_name.trim().slice(0, 120)
        : employeeId,
    worker_type: workerType,
    qualification_tier: qualificationTier,
    hkd_tax_method: hkdTaxMethod,
    contract_term_months: contractTermMonths,
    probation_days: probationDays,
    monthly_salary_vnd: monthlySalaryVnd,
    bhxh_enrolled: raw.bhxh_enrolled,
    overtime_hours_month: overtimeHoursMonth,
    overtime_hours_year: overtimeHoursYear,
    special_overtime_sector: Boolean(raw.special_overtime_sector),
    termination_notice_days: terminationNoticeDays,
    as_of_date: asOfDate,
    cited_documents: citedDocuments,
  };
}

/**
 * Evaluates statutory BHXH (58/2014/QH13 -> 41/2024/QH15) & Labor Code 45/2019/QH14 rules
 * for one normalized employee record at its `as_of_date`.
 */
export function evaluateEmployeeCompliance(
  emp,
  { referenceLevelVnd = null } = {}
) {
  const hasExplicitRefOverride = referenceLevelVnd !== null && referenceLevelVnd !== undefined;
  if (
    hasExplicitRefOverride &&
    (typeof referenceLevelVnd !== "number" ||
      !Number.isFinite(referenceLevelVnd) ||
      referenceLevelVnd <= 0 ||
      referenceLevelVnd > MAX_SALARY_VND)
  ) {
    throw new Error("referenceLevelVnd must be a positive finite number");
  }
  const resolvedRef = resolveBhxhReferenceLevel(emp.as_of_date);
  const effectiveRefLevelVnd = hasExplicitRefOverride ? referenceLevelVnd : resolvedRef.amountVnd;
  const matchesStatutoryRef = effectiveRefLevelVnd === resolvedRef.amountVnd;
  const findings = [];
  const postBhxh2025 = emp.as_of_date >= BHXH_LAW_41_2024_EFFECTIVE_DATE;
  const isAtLeastOneMonth = emp.contract_term_months === null || emp.contract_term_months >= 1;

  // 1. Social Insurance (BHXH) eligibility & Law 58/2014/QH13 -> 41/2024/QH15 transition
  if (emp.worker_type === "full_time") {
    if (isAtLeastOneMonth && !emp.bhxh_enrolled) {
      findings.push({
        source: "onboarding",
        ruleId: "bhxh-full-time-unenrolled",
        category: "social_insurance",
        severity: "critical",
        line: 1,
        employeeId: emp.employee_id,
        excerpt: `${emp.employee_id}: full_time, term=${emp.contract_term_months ?? "indefinite"}m, bhxh_enrolled=false`,
        statutoryRefs: [postBhxh2025 ? "41/2024/QH15 (Điều 2)" : "58/2014/QH13 (Điều 2)"],
        title: {
          en: `[${emp.employee_id}] Full-time worker (>= 1 month contract) missing compulsory BHXH enrollment`,
          vi: `[${emp.employee_id}] Nhân viên toàn thời gian (HĐLĐ >= 1 tháng) chưa đăng ký BHXH bắt buộc`,
        },
        riskSummary: {
          en: `Full-time employees under >= 1-month or indefinite contracts must be enrolled in compulsory BHXH under ${postBhxh2025 ? "Law 41/2024/QH15" : "Law 58/2014/QH13"}.`,
          vi: `Người lao động làm việc theo HĐLĐ >= 1 tháng hoặc không xác định thời hạn bắt buộc tham gia BHXH theo ${postBhxh2025 ? "Luật BHXH 41/2024/QH15" : "Luật BHXH 58/2014/QH13"}.`,
        },
        remediation: {
          en: "Enroll the employee in compulsory BHXH/BHYT/BHTN (Form TK1-TS) before payroll release.",
          vi: "Lập hồ sơ đăng ký BHXH/BHYT/BHTN bắt buộc (Mẫu TK1-TS) trước khi chi trả lương.",
        },
      });
    }
  } else if (emp.worker_type === "part_time") {
    const meetsSalaryThreshold = emp.monthly_salary_vnd >= effectiveRefLevelVnd;
    if (isAtLeastOneMonth && meetsSalaryThreshold && !emp.bhxh_enrolled) {
      if (postBhxh2025) {
        findings.push({
          source: "onboarding",
          ruleId: "bhxh-41-2024-part-time-compulsory",
          category: "social_insurance",
          severity: "critical",
          line: 1,
          employeeId: emp.employee_id,
          excerpt: `${emp.employee_id}: part_time, salary=${emp.monthly_salary_vnd} VND >= ${effectiveRefLevelVnd} VND, bhxh_enrolled=false (as_of=${emp.as_of_date})`,
          statutoryRefs: matchesStatutoryRef
            ? ["41/2024/QH15 (Điều 2, Khoản 1, Điểm l)", resolvedRef.decreeDocNumber]
            : ["41/2024/QH15 (Điều 2, Khoản 1, Điểm l)", "caller-supplied --reference-level override"],
          title: {
            en: `[${emp.employee_id}] Part-time worker earning >= ${effectiveRefLevelVnd.toLocaleString("en-US")} VND/month requires compulsory BHXH under Law 41/2024/QH15`,
            vi: `[${emp.employee_id}] Lao động bán thời gian có lương >= ${effectiveRefLevelVnd.toLocaleString("en-US")} đồng/tháng bắt buộc đóng BHXH theo Luật 41/2024/QH15`,
          },
          riskSummary: {
            en: "Effective 2025-07-01, Law 41/2024/QH15 Art. 2(1)(l) mandates compulsory BHXH for part-time workers on >= 1-month contracts whose monthly salary meets or exceeds the statutory reference level.",
            vi: "Từ 01/07/2025, Điểm l Khoản 1 Điều 2 Luật BHXH 41/2024/QH15 mở rộng BHXH bắt buộc cho người lao động không trọn thời gian (HĐLĐ >= 1 tháng) có tiền lương tháng >= mức tham chiếu.",
          },
          remediation: {
            en: "Enroll the part-time employee in compulsory BHXH under Law 41/2024/QH15 before onboarding completion.",
            vi: "Đăng ký tham gia BHXH bắt buộc cho lao động bán thời gian theo Luật 41/2024/QH15 trước khi hoàn tất onboarding.",
          },
        });
      } else {
        findings.push({
          source: "onboarding",
          ruleId: "bhxh-41-2024-upcoming-transition",
          category: "social_insurance",
          severity: "medium",
          line: 1,
          employeeId: emp.employee_id,
          excerpt: `${emp.employee_id}: part_time pre-2025-07-01 (${emp.as_of_date}), salary=${emp.monthly_salary_vnd} VND`,
          statutoryRefs: ["58/2014/QH13", "41/2024/QH15 (effective 2025-07-01)"],
          title: {
            en: `[${emp.employee_id}] Upcoming BHXH transition: part-time worker becomes compulsory on 2025-07-01 (Law 41/2024/QH15)`,
            vi: `[${emp.employee_id}] Lưu ý chuyển tiếp BHXH: lao động bán thời gian sẽ thuộc diện bắt buộc từ 01/07/2025 (Luật 41/2024/QH15)`,
          },
          riskSummary: {
            en: `As of ${emp.as_of_date} (under Law 58/2014/QH13), part-time expansion is not yet operative, but this worker will require compulsory BHXH starting 2025-07-01.`,
            vi: `Tại ngày ${emp.as_of_date} (Luật 58/2014/QH13), quy định mở rộng chưa có hiệu lực, nhưng nhân sự này sẽ bắt buộc tham gia BHXH từ 01/07/2025.`,
          },
          remediation: {
            en: "Schedule BHXH enrollment effective 2025-07-01 and budget employer contributions under Law 41/2024/QH15.",
            vi: "Lên kế hoạch đăng ký BHXH từ 01/07/2025 và dự toán chi phí đóng BHXH theo Luật 41/2024/QH15.",
          },
        });
      }
    }
  } else if (emp.worker_type === "enterprise_manager_no_salary") {
    if (!emp.bhxh_enrolled) {
      if (postBhxh2025) {
        findings.push({
          source: "onboarding",
          ruleId: "bhxh-41-2024-enterprise-manager-compulsory",
          category: "social_insurance",
          severity: "critical",
          line: 1,
          employeeId: emp.employee_id,
          excerpt: `${emp.employee_id}: enterprise_manager_no_salary, bhxh_enrolled=false (as_of=${emp.as_of_date})`,
          statutoryRefs: ["41/2024/QH15 (Điều 2, Khoản 1, Điểm n)", "59/2020/QH14"],
          title: {
            en: `[${emp.employee_id}] Non-salaried enterprise manager requires compulsory BHXH under Law 41/2024/QH15 Art. 2(1)(n)`,
            vi: `[${emp.employee_id}] Người quản lý doanh nghiệp không hưởng lương bắt buộc đóng BHXH theo Luật 41/2024/QH15`,
          },
          riskSummary: {
            en: "Effective 2025-07-01, Law 41/2024/QH15 Art. 2(1)(n) mandates compulsory BHXH for enterprise managers, controllers, and capital representatives who do not receive a salary.",
            vi: "Từ 01/07/2025, Điểm n Khoản 1 Điều 2 Luật BHXH 41/2024/QH15 quy định người quản lý doanh nghiệp, kiểm soát viên không hưởng tiền lương thuộc diện đóng BHXH bắt buộc.",
          },
          remediation: {
            en: "Register the non-salaried enterprise manager for compulsory BHXH (selecting a valid contribution base >= reference level).",
            vi: "Đăng ký BHXH bắt buộc cho người quản lý doanh nghiệp không hưởng lương (chọn mức tiền lương làm căn cứ đóng >= mức tham chiếu).",
          },
        });
      } else {
        findings.push({
          source: "onboarding",
          ruleId: "bhxh-41-2024-upcoming-transition",
          category: "social_insurance",
          severity: "medium",
          line: 1,
          employeeId: emp.employee_id,
          excerpt: `${emp.employee_id}: enterprise_manager_no_salary pre-2025-07-01 (${emp.as_of_date})`,
          statutoryRefs: ["58/2014/QH13", "41/2024/QH15 (effective 2025-07-01)"],
          title: {
            en: `[${emp.employee_id}] Upcoming BHXH transition: non-salaried enterprise manager becomes compulsory on 2025-07-01`,
            vi: `[${emp.employee_id}] Lưu ý chuyển tiếp BHXH: người quản lý không hưởng lương bắt buộc đóng từ 01/07/2025`,
          },
          riskSummary: {
            en: `As of ${emp.as_of_date}, Law 58/2014/QH13 does not cover non-salaried enterprise managers, but Law 41/2024/QH15 mandates coverage from 2025-07-01.`,
            vi: `Tại ngày ${emp.as_of_date}, Luật 58/2014/QH13 chưa bắt buộc, nhưng Luật BHXH 41/2024/QH15 bắt buộc tham gia từ 01/07/2025.`,
          },
          remediation: {
            en: "Prepare compulsory BHXH enrollment dossier effective 2025-07-01.",
            vi: "Chuẩn bị hồ sơ đăng ký BHXH bắt buộc áp dụng từ 01/07/2025.",
          },
        });
      }
    }
  } else if (emp.worker_type === "household_business_owner") {
    if (!emp.bhxh_enrolled) {
      if (postBhxh2025) {
        const isPresumptiveDeferred =
          emp.hkd_tax_method === "presumptive" && emp.as_of_date < HKD_PRESUMPTIVE_PHASEIN_DATE;
        if (isPresumptiveDeferred) {
          findings.push({
            source: "onboarding",
            ruleId: "bhxh-41-2024-hkd-phase-in-advisory",
            category: "social_insurance",
            severity: "medium",
            line: 1,
            employeeId: emp.employee_id,
            excerpt: `${emp.employee_id}: household_business_owner (hkd_tax_method=presumptive), bhxh_enrolled=false (as_of=${emp.as_of_date})`,
            statutoryRefs: ["41/2024/QH15 (Điều 2, Khoản 1, Điểm m)", "158/2025/NĐ-CP"],
            title: {
              en: `[${emp.employee_id}] Non-declaration HKD owner phases into compulsory BHXH on 2029-07-01 (Decree 158/2025/NĐ-CP)`,
              vi: `[${emp.employee_id}] Chủ hộ kinh doanh không nộp thuế theo phương pháp kê khai thuộc lộ trình BHXH bắt buộc từ 01/07/2029 (NĐ 158/2025/NĐ-CP)`,
            },
            riskSummary: {
              en: "Under Decree 158/2025/NĐ-CP, declaration-method HKD owners enroll from 2025-07-01 while other registered HKD owners phase in on 2029-07-01.",
              vi: "Theo Nghị định 158/2025/NĐ-CP, chủ HKD nộp thuế theo phương pháp kê khai tham gia từ 01/07/2025, các chủ HKD có đăng ký khác tham gia từ 01/07/2029.",
            },
            remediation: {
              en: "Verify current HKD tax method; if converted to declaration method, enroll in compulsory BHXH immediately.",
              vi: "Xác nhận phương pháp tính thuế hiện hành của HKD; nếu chuyển sang phương pháp kê khai thì phải đăng ký BHXH bắt buộc ngay.",
            },
          });
        } else {
          findings.push({
            source: "onboarding",
            ruleId: "bhxh-41-2024-hkd-owner-compulsory",
            category: "social_insurance",
            severity: "critical",
            line: 1,
            employeeId: emp.employee_id,
            excerpt: `${emp.employee_id}: household_business_owner (tax_method=${emp.hkd_tax_method || "unspecified"}), bhxh_enrolled=false (as_of=${emp.as_of_date})`,
            statutoryRefs: ["41/2024/QH15 (Điều 2, Khoản 1, Điểm m)", "158/2025/NĐ-CP"],
            title: {
              en: `[${emp.employee_id}] Registered household business owner (chủ HKD) requires compulsory BHXH under Law 41/2024/QH15 Art. 2(1)(m)`,
              vi: `[${emp.employee_id}] Chủ hộ kinh doanh có đăng ký kinh doanh thuộc diện BHXH bắt buộc theo Luật 41/2024/QH15`,
            },
            riskSummary: {
              en: "Effective 2025-07-01, Law 41/2024/QH15 Art. 2(1)(m) & Decree 158/2025/NĐ-CP require compulsory BHXH for declaration-method registered household business owners (and all registered HKD owners from 2029-07-01).",
              vi: "Từ 01/07/2025, Điểm m Khoản 1 Điều 2 Luật BHXH 41/2024/QH15 & Nghị định 158/2025/NĐ-CP bắt buộc tham gia BHXH với chủ HKD kê khai thuế (và toàn bộ chủ HKD có đăng ký từ 01/07/2029).",
            },
            remediation: {
              en: "Register compulsory BHXH under Law 41/2024/QH15 & Decree 158/2025/NĐ-CP (or explicitly record hkd_tax_method='presumptive' if deferred until 2029-07-01).",
              vi: "Đăng ký đóng BHXH bắt buộc theo Luật 41/2024/QH15 & Nghị định 158/2025/NĐ-CP (hoặc ghi rõ hkd_tax_method='presumptive' nếu thuộc diện lộ trình 01/07/2029).",
            },
          });
        }
      } else {
        findings.push({
          source: "onboarding",
          ruleId: "bhxh-41-2024-upcoming-transition",
          category: "social_insurance",
          severity: "medium",
          line: 1,
          employeeId: emp.employee_id,
          excerpt: `${emp.employee_id}: household_business_owner pre-2025-07-01 (${emp.as_of_date})`,
          statutoryRefs: ["58/2014/QH13", "41/2024/QH15 (effective 2025-07-01)"],
          title: {
            en: `[${emp.employee_id}] Upcoming BHXH transition: registered household business owner becomes compulsory on 2025-07-01`,
            vi: `[${emp.employee_id}] Lưu ý chuyển tiếp BHXH: chủ hộ kinh doanh có đăng ký sẽ bắt buộc đóng từ 01/07/2025`,
          },
          riskSummary: {
            en: `As of ${emp.as_of_date}, Law 58/2014/QH13 does not mandate compulsory BHXH for HKD owners, but Law 41/2024/QH15 takes effect on 2025-07-01.`,
            vi: `Tại ngày ${emp.as_of_date}, Luật 58/2014/QH13 chưa bắt buộc, nhưng Luật BHXH 41/2024/QH15 có hiệu lực từ 01/07/2025.`,
          },
          remediation: {
            en: "Prepare HKD owner BHXH registration ahead of 2025-07-01.",
            vi: "Chuẩn bị đăng ký BHXH bắt buộc cho chủ HKD trước ngày 01/07/2025.",
          },
        });
      }
    }
  }

  // 2. Statutory probation checks (Labor Code 45/2019/QH14 Art. 24(3) & Art. 25)
  if (emp.probation_days > 0) {
    if (emp.contract_term_months !== null && emp.contract_term_months < 1) {
      findings.push({
        source: "onboarding",
        ruleId: "labor-probation-short-term-prohibited",
        category: "labor_probation",
        severity: "critical",
        line: 1,
        employeeId: emp.employee_id,
        excerpt: `${emp.employee_id}: contract_term_months=${emp.contract_term_months}, probation_days=${emp.probation_days}`,
        statutoryRefs: ["45/2019/QH14 (Điều 24, Khoản 3)"],
        title: {
          en: `[${emp.employee_id}] Probation prohibited for labor contracts under 1 month (Art. 24(3) Labor Code 45/2019/QH14)`,
          vi: `[${emp.employee_id}] Không được áp dụng thử việc đối với HĐLĐ có thời hạn dưới 01 tháng (Khoản 3 Điều 24 BLLĐ 2019)`,
        },
        riskSummary: {
          en: "Art. 24(3) of Labor Code 45/2019/QH14 strictly prohibits probation for contracts shorter than 1 month.",
          vi: "Khoản 3 Điều 24 Bộ luật Lao động 45/2019/QH14 nghiêm cấm áp dụng thử việc với hợp đồng dưới 01 tháng.",
        },
        remediation: {
          en: "Set probation_days to 0 for contracts under 1 month.",
          vi: "Đặt thời gian thử việc bằng 0 ngày đối với hợp đồng dưới 01 tháng.",
        },
      });
    } else {
      const explicitTier = emp.qualification_tier;
      const tier =
        explicitTier ||
        (emp.worker_type === "enterprise_manager_no_salary" ? "enterprise_executive" : "college_or_higher");
      const cap = QUALIFICATION_TIERS[tier] ?? 60;
      if (emp.probation_days > cap) {
        findings.push({
          source: "onboarding",
          ruleId: "labor-probation-cap-exceeded",
          category: "labor_probation",
          severity: emp.probation_days > 180 ? "critical" : "high",
          line: 1,
          employeeId: emp.employee_id,
          excerpt: `${emp.employee_id}: tier=${tier}, probation_days=${emp.probation_days} > cap=${cap}`,
          statutoryRefs: ["45/2019/QH14 (Điều 25)", "145/2020/NĐ-CP"],
          title: {
            en: `[${emp.employee_id}] Probation (${emp.probation_days}d) exceeds statutory ${cap}-day cap for tier "${tier}"`,
            vi: `[${emp.employee_id}] Thử việc (${emp.probation_days} ngày) vượt trần ${cap} ngày cho nhóm "${tier}" (Điều 25 BLLĐ 2019)`,
          },
          riskSummary: {
            en: "Labor Code 45/2019/QH14 Art. 25 caps probation at 180d (enterprise executive), 60d (college+), 30d (vocational), and 6 working days (other).",
            vi: "Điều 25 BLLĐ 45/2019/QH14 giới hạn thử việc tối đa 180 ngày (quản lý DN), 60 ngày (CĐ/ĐH+), 30 ngày (trung cấp/KTV), và 6 ngày làm việc (khác).",
          },
          remediation: {
            en: `Lower probation_days to <= ${cap} days before signing the contract.`,
            vi: `Giảm thời gian thử việc xuống <= ${cap} ngày trước khi ký hợp đồng.`,
          },
        });
      } else if (!explicitTier && emp.probation_days > 6) {
        findings.push({
          source: "onboarding",
          ruleId: "labor-probation-tier-unspecified",
          category: "labor_probation",
          severity: "medium",
          line: 1,
          employeeId: emp.employee_id,
          excerpt: `${emp.employee_id}: qualification_tier=unspecified, probation_days=${emp.probation_days} > 6`,
          statutoryRefs: ["45/2019/QH14 (Điều 25)"],
          title: {
            en: `[${emp.employee_id}] Probation (${emp.probation_days}d) exceeds 6 working days while qualification_tier is unspecified`,
            vi: `[${emp.employee_id}] Thử việc (${emp.probation_days} ngày) vượt 6 ngày làm việc nhưng chưa khai báo qualification_tier`,
          },
          riskSummary: {
            en: "Under Art. 25 Labor Code 45/2019/QH14, probation above 6 working days requires documented vocational (<=30d), college+ (<=60d), or enterprise executive (<=180d) qualification.",
            vi: "Theo Điều 25 BLLĐ 45/2019/QH14, thử việc trên 6 ngày làm việc phải tương ứng trình độ trung cấp (<=30 ngày), cao đẳng trở lên (<=60 ngày) hoặc người quản lý DN (<=180 ngày).",
          },
          remediation: {
            en: "Specify qualification_tier (enterprise_executive|college_or_higher|vocational_intermediate|other) or reduce probation_days to <= 6.",
            vi: "Khai báo rõ qualification_tier (enterprise_executive|college_or_higher|vocational_intermediate|other) hoặc giảm thử việc xuống <= 6 ngày.",
          },
        });
      }
    }
  }

  // 3. Statutory overtime caps (Labor Code 45/2019/QH14 Art. 107, Decree 145/2020/NĐ-CP & Resolution 17/2022/UBTVQH15)
  const res17Active = emp.as_of_date >= RES_17_2022_EFFECTIVE_DATE;
  if (emp.overtime_hours_month > MAX_MONTHLY_OVERTIME_HOURS_RES_17) {
    findings.push({
      source: "onboarding",
      ruleId: "labor-overtime-monthly-cap",
      category: "labor_overtime",
      severity: "critical",
      line: 1,
      employeeId: emp.employee_id,
      excerpt: `${emp.employee_id}: overtime_hours_month=${emp.overtime_hours_month} > ${MAX_MONTHLY_OVERTIME_HOURS_RES_17}`,
      statutoryRefs: ["45/2019/QH14 (Điều 107)", "17/2022/UBTVQH15"],
      title: {
        en: `[${emp.employee_id}] Monthly overtime (${emp.overtime_hours_month}h) exceeds absolute 60h/month ceiling`,
        vi: `[${emp.employee_id}] Giờ làm thêm tháng (${emp.overtime_hours_month}h) vượt trần tuyệt đối 60 giờ/tháng`,
      },
      riskSummary: {
        en: "Monthly overtime exceeds both Labor Code 45/2019/QH14 Art. 107 (40h/month) and Resolution 17/2022/UBTVQH15 (60h/month maximum).",
        vi: "Số giờ làm thêm tháng vượt cả trần 40 giờ/tháng (Điều 107 BLLĐ 2019) và trần tối đa 60 giờ/tháng (Nghị quyết 17/2022/UBTVQH15).",
      },
      remediation: {
        en: "Reduce monthly overtime to <= 40h/month (or <= 60h/month only when eligible under Resolution 17/2022/UBTVQH15).",
        vi: "Giảm giờ làm thêm tháng xuống <= 40 giờ/tháng (hoặc <= 60 giờ/tháng chỉ khi đủ điều kiện Nghị quyết 17/2022/UBTVQH15).",
      },
    });
  } else if (emp.overtime_hours_month > MAX_MONTHLY_OVERTIME_HOURS) {
    if (res17Active && emp.special_overtime_sector) {
      findings.push({
        source: "onboarding",
        ruleId: "labor-overtime-monthly-res17-conditional",
        category: "labor_overtime",
        severity: "medium",
        line: 1,
        employeeId: emp.employee_id,
        excerpt: `${emp.employee_id}: overtime_hours_month=${emp.overtime_hours_month} (41..60h, special_overtime_sector=true, as_of=${emp.as_of_date})`,
        statutoryRefs: ["45/2019/QH14 (Điều 107)", "17/2022/UBTVQH15 (Điều 2)"],
        title: {
          en: `[${emp.employee_id}] Monthly overtime (${emp.overtime_hours_month}h) relies on Resolution 17/2022/UBTVQH15 (41-60h/month) — verify worker consent & exclusions`,
          vi: `[${emp.employee_id}] Làm thêm ${emp.overtime_hours_month} giờ/tháng áp dụng Nghị quyết 17/2022/UBTVQH15 (41-60h) — cần đối chiếu đồng thuận & nhóm loại trừ`,
        },
        riskSummary: {
          en: "Resolution 17/2022/UBTVQH15 conditionally allows 41-60h/month overtime where the 300h/year regime applies, subject to employee consent, excluded-worker restrictions, and provincial notice.",
          vi: "Nghị quyết 17/2022/UBTVQH15 cho phép làm thêm trên 40 đến 60 giờ/tháng khi thuộc diện 300 giờ/năm, với điều kiện người lao động đồng ý, không thuộc nhóm loại trừ và có thông báo cơ quan lao động.",
        },
        remediation: {
          en: "Verify worker is not in an excluded group under Resolution 17/2022/UBTVQH15 and retain written consent.",
          vi: "Xác nhận người lao động không thuộc nhóm loại trừ của Nghị quyết 17/2022/UBTVQH15 và lưu văn bản đồng ý.",
        },
      });
    } else {
      findings.push({
        source: "onboarding",
        ruleId: "labor-overtime-monthly-cap",
        category: "labor_overtime",
        severity: "high",
        line: 1,
        employeeId: emp.employee_id,
        excerpt: `${emp.employee_id}: overtime_hours_month=${emp.overtime_hours_month} > ${MAX_MONTHLY_OVERTIME_HOURS}`,
        statutoryRefs: ["45/2019/QH14 (Điều 107)", "145/2020/NĐ-CP (Điều 60-62)", "17/2022/UBTVQH15"],
        title: {
          en: `[${emp.employee_id}] Monthly overtime (${emp.overtime_hours_month}h) exceeds standard 40h/month cap`,
          vi: `[${emp.employee_id}] Giờ làm thêm tháng (${emp.overtime_hours_month}h) vượt trần tiêu chuẩn 40 giờ/tháng`,
        },
        riskSummary: {
          en: "Art. 107 Labor Code 45/2019/QH14 caps standard monthly overtime at 40h/month (41-60h requires documented 300h/year Resolution 17/2022/UBTVQH15 eligibility).",
          vi: "Điều 107 BLLĐ 45/2019/QH14 giới hạn làm thêm tiêu chuẩn tối đa 40 giờ/tháng (mức 41-60 giờ đòi hỏi đủ điều kiện 300 giờ/năm theo Nghị quyết 17/2022/UBTVQH15).",
        },
        remediation: {
          en: "Adjust shift scheduling so monthly overtime stays <= 40h, or verify & document Resolution 17/2022/UBTVQH15 eligibility.",
          vi: "Điều chỉnh lịch ca để làm thêm <= 40 giờ/tháng, hoặc xác minh & lập hồ sơ đủ điều kiện Nghị quyết 17/2022/UBTVQH15.",
        },
      });
    }
  }

  const annualLimit = emp.special_overtime_sector
    ? MAX_ANNUAL_OVERTIME_HOURS_SPECIAL
    : MAX_ANNUAL_OVERTIME_HOURS_STANDARD;
  if (emp.overtime_hours_year > annualLimit) {
    findings.push({
      source: "onboarding",
      ruleId: "labor-overtime-annual-cap",
      category: "labor_overtime",
      severity: emp.overtime_hours_year > MAX_ANNUAL_OVERTIME_HOURS_SPECIAL ? "critical" : "high",
      line: 1,
      employeeId: emp.employee_id,
      excerpt: `${emp.employee_id}: overtime_hours_year=${emp.overtime_hours_year} > ${annualLimit}`,
      statutoryRefs: ["45/2019/QH14 (Điều 107)", "145/2020/NĐ-CP (Điều 61-62)"],
      title: {
        en: `[${emp.employee_id}] Annual overtime (${emp.overtime_hours_year}h) exceeds statutory ${annualLimit}h/year cap`,
        vi: `[${emp.employee_id}] Giờ làm thêm năm (${emp.overtime_hours_year}h) vượt trần ${annualLimit} giờ/năm`,
      },
      riskSummary: {
        en: `Labor Code 45/2019/QH14 Art. 107 caps annual overtime at 200h/year (or 300h/year only in eligible special sectors with provincial notification).`,
        vi: `Điều 107 BLLĐ 45/2019/QH14 giới hạn làm thêm tối đa 200 giờ/năm (hoặc 300 giờ/năm chỉ cho ngành đặc biệt có thông báo cấp tỉnh).`,
      },
      remediation: {
        en: `Keep annual overtime <= ${annualLimit} hours/year.`,
        vi: `Giới hạn giờ làm thêm năm <= ${annualLimit} giờ/năm.`,
      },
    });
  } else if (
    emp.special_overtime_sector &&
    emp.overtime_hours_year > MAX_ANNUAL_OVERTIME_HOURS_STANDARD
  ) {
    findings.push({
      source: "onboarding",
      ruleId: "labor-overtime-annual-special-sector",
      category: "labor_overtime",
      severity: "medium",
      line: 1,
      employeeId: emp.employee_id,
      excerpt: `${emp.employee_id}: special_overtime_sector=true, overtime_hours_year=${emp.overtime_hours_year}`,
      statutoryRefs: ["45/2019/QH14 (Điều 107, Khoản 4)", "145/2020/NĐ-CP (Điều 62)"],
      title: {
        en: `[${emp.employee_id}] Special-sector overtime (${emp.overtime_hours_year}h/year) requires written provincial labor authority notification`,
        vi: `[${emp.employee_id}] Làm thêm >200 giờ/năm ngành đặc biệt (${emp.overtime_hours_year}h) bắt buộc thông báo cơ quan lao động cấp tỉnh`,
      },
      riskSummary: {
        en: "Art. 107(4) & Decree 145/2020/NĐ-CP Art. 62 require written notification to the provincial labor authority when organizing >200h to 300h/year overtime.",
        vi: "Khoản 4 Điều 107 BLLĐ & Điều 62 NĐ 145/2020/NĐ-CP yêu cầu thông báo bằng văn bản cho cơ quan chuyên môn về lao động cấp tỉnh khi làm thêm từ trên 200 đến 300 giờ/năm.",
      },
      remediation: {
        en: "File Form 02/PLIV written notice within 15 days of organizing >200h/year overtime.",
        vi: "Gửi thông báo bằng văn bản trong vòng 15 ngày kể từ ngày bắt đầu tổ chức làm thêm trên 200 giờ/năm.",
      },
    });
  }

  // 4. Unilateral termination advance notice check (Art. 35 & Art. 36 Labor Code 45/2019/QH14 & Decree 145/2020/NĐ-CP Art. 7)
  if (emp.termination_notice_days !== null) {
    const isExecutive =
      emp.qualification_tier === "enterprise_executive" ||
      emp.worker_type === "enterprise_manager_no_salary";
    const requiredNotice = isExecutive
      ? emp.contract_term_months === null || emp.contract_term_months >= 12
        ? 120
        : Math.max(3, Math.ceil((emp.contract_term_months * 30) / 4))
      : emp.contract_term_months === null
        ? 45
        : emp.contract_term_months >= 12
          ? 30
          : 3;
    if (emp.termination_notice_days < requiredNotice) {
      findings.push({
        source: "onboarding",
        ruleId: "labor-termination-notice-insufficient",
        category: "labor_termination",
        severity: "high",
        line: 1,
        employeeId: emp.employee_id,
        excerpt: `${emp.employee_id}: role=${isExecutive ? "enterprise_executive" : "standard"}, contract_term_months=${emp.contract_term_months ?? "indefinite"}, termination_notice_days=${emp.termination_notice_days} < ${requiredNotice}`,
        statutoryRefs: ["45/2019/QH14 (Điều 35, Điều 36)", "145/2020/NĐ-CP (Điều 7)"],
        title: {
          en: `[${emp.employee_id}] Termination advance notice (${emp.termination_notice_days}d) is below statutory minimum (${requiredNotice}d)`,
          vi: `[${emp.employee_id}] Thời hạn báo trước chấm dứt HĐLĐ (${emp.termination_notice_days} ngày) thấp hơn mức tối thiểu (${requiredNotice} ngày)`,
        },
        riskSummary: {
          en: isExecutive
            ? "Decree 145/2020/NĐ-CP Art. 7 requires >= 120 days notice for enterprise executives on indefinite or >=12-month contracts (or >= 1/4 contract duration for <12 months)."
            : "Labor Code 45/2019/QH14 Art. 35/36 requires >= 45 days (indefinite), >= 30 days (12-36m), or >= 3 working days (<12m) advance notice.",
          vi: isExecutive
            ? "Điều 7 Nghị định 145/2020/NĐ-CP yêu cầu báo trước tối thiểu 120 ngày đối với người quản lý doanh nghiệp (HĐLĐ không xác định thời hạn hoặc >=12 tháng), hoặc >= 1/4 thời hạn hợp đồng nếu dưới 12 tháng."
            : "Điều 35 & 36 BLLĐ 45/2019/QH14 yêu cầu báo trước tối thiểu 45 ngày (không xác định thời hạn), 30 ngày (12-36 tháng), hoặc 3 ngày làm việc (<12 tháng).",
        },
        remediation: {
          en: `Increase contract termination_notice_days to >= ${requiredNotice} days.`,
          vi: `Nâng thời hạn báo trước trong hợp đồng lên tối thiểu ${requiredNotice} ngày.`,
        },
      });
    }
  }

  return findings;
}

async function verifyCitationList(
  citations,
  { asOfDate, offline, client }
) {
  if (!offline) {
    // Match exact cache-key dimensions (kind + doc/uri + article + date + claim hash) to prevent fan-out bypass
    const uniqueRequestKeys = new Set(
      citations.map((item) => {
        const key = item.canonicalUri || item.citedDocNumber || item.raw;
        const claimPart =
          item.kind === "canonical_uri" || item.batchDedupe
            ? "dedupe"
            : createHash("sha256")
                .update(String(item.claimText || "").slice(0, 1000))
                .digest("hex")
                .slice(0, 12);
        return `${item.kind}:${String(key).toLowerCase()}:${item.citedArticle || ""}:${item.asOfDate || asOfDate}:${claimPart}`;
      })
    );
    if (uniqueRequestKeys.size > MAX_LIVE_CITATIONS_PER_AUDIT) {
      throw new Error(
        `Too many unique live citation checks (${uniqueRequestKeys.size}) for a single audit (maximum ${MAX_LIVE_CITATIONS_PER_AUDIT})`
      );
    }
  }
  const results = [];
  const upstreamErrors = [];

  for (const item of citations) {
    const itemDate = item.asOfDate || asOfDate;
    if (offline) {
      results.push(verifyCitationOffline(item, itemDate));
      continue;
    }
    try {
      if (item.kind === "canonical_uri") {
        results.push(await client.checkEffectiveness(item, itemDate));
      } else {
        results.push(await client.verifyCitation(item, itemDate));
      }
    } catch (err) {
      const msg = redactSecrets(err?.message || String(err), client.getSecretsToRedact());
      upstreamErrors.push({
        target: item.citedDocNumber || item.canonicalUri || item.raw,
        message: msg,
      });
      results.push({
        ...item,
        mode: "live",
        asOfDate: itemDate,
        docNumber: item.citedDocNumber || null,
        canonicalUri: item.canonicalUri || null,
        verdict: "upstream_error",
        status: "UPSTREAM_ERROR",
        severity: "critical",
        verified: false,
        superseded: false,
        isVbhn: Boolean(item.isVbhn),
        operativeEvidence: [],
        vbhnEvidence: [],
        resolvedUrl: null,
        warnings: [msg],
        finding: makeUpstreamFailureFinding(item.citedDocNumber || item.canonicalUri || item.raw, msg, {
          line: item.line || 1,
          employeeId: item.employeeId || null,
          employeeIndex: item.employeeIndex ?? null,
        }),
      });
    }
  }

  const operative = [];
  const consolidatedVbhn = [];
  const findings = [];
  for (const r of results) {
    if (r.isVbhn) consolidatedVbhn.push(r);
    else operative.push(r);
    if (r.finding) findings.push(r.finding);
  }

  return {
    mode: offline ? "offline_dry_run" : "live",
    asOfDate,
    totalCitations: results.length,
    operativeCount: operative.length,
    vbhnCount: consolidatedVbhn.length,
    expiredOrSupersededCount: results.filter((r) => r.superseded || r.verdict === "expired").length,
    operative,
    consolidatedVbhn,
    results,
    findings,
    upstreamErrors,
  };
}

/**
 * Audits a Vietnam labor contract template or HR policy (`.md` or `.txt`).
 */
export async function auditHrDocument({
  filePath = null,
  content = null,
  filename = "inline-contract.md",
  workspaceRoot = process.cwd(),
  asOfDate = null,
  offline = false,
  includeImpact = false,
  includeTemplates = false,
  entityProfile = { entity_type: "llc" },
  apiKey = "",
  baseUrl = DEFAULT_DOS_LAW_BASE_URL,
  allowLoopback = false,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  nowImpl = () => new Date(),
} = {}) {
  const effectiveAsOf = asOfDate
    ? validateIsoDate(asOfDate, "as_of_date")
    : formatVietnamIsoDate(nowImpl());

  let text;
  let relPath = filename;
  let format = extname(filename).replace(/^\./, "").toLowerCase() || "md";
  let byteSize;

  if (filePath !== null && filePath !== undefined) {
    assertSafeWorkspaceRoot(workspaceRoot);
    const resolved = resolveSafeWorkspacePath(workspaceRoot, filePath, { mustExist: true });
    const ext = extname(resolved.absPath).toLowerCase();
    if (ext !== ".md" && ext !== ".txt") {
      throw new Error(`Unsupported HR document format "${ext}" (expected .md or .txt)`);
    }
    const st = statSync(resolved.absPath);
    if (!st.isFile()) {
      throw new Error(`Document path is not a regular file: "${filePath}"`);
    }
    if (st.size > MAX_DOCUMENT_BYTES) {
      throw new Error(
        `Document size (${st.size} bytes) exceeds maximum allowed (${MAX_DOCUMENT_BYTES} bytes)`
      );
    }
    text = readFileSync(resolved.absPath, "utf8");
    relPath = resolved.relPath;
    format = ext.slice(1);
    byteSize = st.size;
  } else if (typeof content === "string") {
    byteSize = Buffer.byteLength(content, "utf8");
    if (byteSize === 0) {
      throw new Error("Document content must be a non-empty string");
    }
    if (byteSize > MAX_DOCUMENT_BYTES) {
      throw new Error(
        `Document content (${byteSize} bytes) exceeds maximum allowed (${MAX_DOCUMENT_BYTES} bytes)`
      );
    }
    text = content;
  } else {
    throw new Error("Either filePath or content is required to audit an HR document");
  }

  const lines = text.split(/\r?\n/);
  const clauseFindings = evaluateContractClauses(lines, effectiveAsOf);
  const extracted = extractLegalCitations(lines);

  const client = offline
    ? null
    : new DosLawHrClient({
        apiKey,
        baseUrl,
        allowLoopback,
        timeoutMs,
        fetchImpl,
      });

  const citationResult = await verifyCitationList(extracted.all, {
    asOfDate: effectiveAsOf,
    offline,
    client,
  });

  const upstreamErrors = [...citationResult.upstreamErrors];
  const extraFindings = [];

  let complianceImpact = null;
  if (includeImpact) {
    if (offline) {
      complianceImpact = buildOfflineBhxhImpact({
        dateA: effectiveAsOf >= BHXH_LAW_41_2024_EFFECTIVE_DATE ? "2025-06-30" : effectiveAsOf,
        dateB: effectiveAsOf,
        entityProfile,
      });
    } else {
      try {
        complianceImpact = await client.assessComplianceImpact({
          docUri: "vn/luat/2024/41-2024-qh15",
          dateA: effectiveAsOf >= BHXH_LAW_41_2024_EFFECTIVE_DATE ? "2025-06-30" : effectiveAsOf,
          dateB: effectiveAsOf,
          entityProfile,
          domains: ["labor", "social_insurance"],
        });
      } catch (err) {
        const msg = redactSecrets(err?.message || String(err), client.getSecretsToRedact());
        upstreamErrors.push({ target: "/compliance/impact", message: msg });
        extraFindings.push(makeUpstreamFailureFinding("/compliance/impact", msg));
      }
    }
  }

  let templates = null;
  if (includeTemplates) {
    if (offline) {
      templates = {
        mode: "offline_dry_run",
        as_of_date: effectiveAsOf,
        items: OFFLINE_HR_TEMPLATES,
      };
    } else {
      try {
        templates = await client.listTemplates({
          q: "hợp đồng lao động",
          domain: "labor",
          asOfDate: effectiveAsOf,
        });
      } catch (err) {
        const msg = redactSecrets(err?.message || String(err), client.getSecretsToRedact());
        upstreamErrors.push({ target: "/templates", message: msg });
        extraFindings.push(makeUpstreamFailureFinding("/templates", msg));
      }
    }
  }

  const allFindings = sortFindings([
    ...clauseFindings,
    ...citationResult.findings,
    ...extraFindings,
  ]);
  const decision = computeDecision(allFindings, {
    hasUpstreamFailure: upstreamErrors.length > 0,
  });

  const secretsToRedact = apiKey ? [apiKey] : [];
  return redactObjectDeep(
    {
      tool: { name: TOOL_NAME, version: PACKAGE_VERSION },
      kind: "hr_document",
      mode: offline ? "offline_dry_run" : "live",
      asOfDate: effectiveAsOf,
      decision,
      document: {
        relPath,
        format,
        byteSize,
        lineCount: lines.length,
      },
      clauseFindings,
      citations: citationResult,
      complianceImpact,
      templates,
      upstreamErrors,
      allFindings,
      summary: summarizeFindings(allFindings),
      disclaimer: BILINGUAL_DISCLAIMER,
    },
    secretsToRedact
  );
}

/**
 * Audits a JSON employee / onboarding batch against Vietnam Labor Code 45/2019/QH14,
 * Decree 145/2020/NĐ-CP, and Social Insurance Law 58/2014/QH13 -> 41/2024/QH15.
 */
export async function auditOnboardingBatch({
  filePath = null,
  batch = null,
  workspaceRoot = process.cwd(),
  asOfDate = null,
  referenceLevelVnd = null,
  offline = false,
  includeImpact = false,
  includeTemplates = false,
  apiKey = "",
  baseUrl = DEFAULT_DOS_LAW_BASE_URL,
  allowLoopback = false,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  nowImpl = () => new Date(),
} = {}) {
  const hasExplicitRefOverride = referenceLevelVnd !== null && referenceLevelVnd !== undefined;
  if (
    hasExplicitRefOverride &&
    (typeof referenceLevelVnd !== "number" ||
      !Number.isFinite(referenceLevelVnd) ||
      referenceLevelVnd <= 0 ||
      referenceLevelVnd > MAX_SALARY_VND)
  ) {
    throw new Error("referenceLevelVnd must be a positive finite number");
  }

  let rawBatch;
  let relPath = "inline-onboarding-batch.json";

  if (filePath !== null && filePath !== undefined) {
    assertSafeWorkspaceRoot(workspaceRoot);
    const resolved = resolveSafeWorkspacePath(workspaceRoot, filePath, { mustExist: true });
    const ext = extname(resolved.absPath).toLowerCase();
    if (ext !== ".json") {
      throw new Error(`Unsupported onboarding batch format "${ext}" (expected .json)`);
    }
    const st = statSync(resolved.absPath);
    if (!st.isFile()) {
      throw new Error(`Onboarding batch path is not a regular file: "${filePath}"`);
    }
    if (st.size > MAX_DOCUMENT_BYTES) {
      throw new Error(
        `Batch file size (${st.size} bytes) exceeds maximum allowed (${MAX_DOCUMENT_BYTES} bytes)`
      );
    }
    try {
      rawBatch = JSON.parse(readFileSync(resolved.absPath, "utf8"));
    } catch {
      throw new Error(`Invalid JSON in onboarding batch file "${filePath}"`);
    }
    relPath = resolved.relPath;
  } else if (batch !== null && batch !== undefined) {
    rawBatch = batch;
  } else {
    throw new Error("Either filePath or batch is required to audit an onboarding batch");
  }

  const rawEmployees = Array.isArray(rawBatch)
    ? rawBatch
    : rawBatch && typeof rawBatch === "object" && Array.isArray(rawBatch.employees)
      ? rawBatch.employees
      : null;

  if (!rawEmployees || rawEmployees.length === 0) {
    throw new Error("Onboarding batch must provide a non-empty employees array");
  }
  if (rawEmployees.length > MAX_BATCH_EMPLOYEES) {
    throw new Error(
      `Onboarding batch size (${rawEmployees.length}) exceeds maximum allowed (${MAX_BATCH_EMPLOYEES})`
    );
  }

  const explicitOverrideAsOf = asOfDate ? validateIsoDate(asOfDate, "as_of_date") : null;
  const batchAsOf = explicitOverrideAsOf
    ? explicitOverrideAsOf
    : rawBatch && typeof rawBatch === "object" && rawBatch.as_of_date
      ? validateIsoDate(rawBatch.as_of_date, "batch.as_of_date")
      : formatVietnamIsoDate(nowImpl());

  const batchId =
    rawBatch && typeof rawBatch === "object" && typeof rawBatch.batch_id === "string" && rawBatch.batch_id.trim()
      ? rawBatch.batch_id.trim().slice(0, 128)
      : "onboarding-batch";
  const entityProfile = sanitizeEntityProfile(
    rawBatch && typeof rawBatch === "object" ? rawBatch.entity_profile : null
  );

  const normalizedEmployees = rawEmployees.map((emp, idx) =>
    validateEmployeeRecord(emp, idx, batchAsOf, {
      overrideAsOfDate: explicitOverrideAsOf,
    })
  );

  // Reject duplicate normalized employee_id fail-closed to prevent finding overwrite/bypass
  const seenEmployeeIds = new Set();
  for (let idx = 0; idx < normalizedEmployees.length; idx += 1) {
    const id = normalizedEmployees[idx].employee_id;
    if (seenEmployeeIds.has(id)) {
      throw new Error(`Duplicate employee_id "${id}" at employees[${idx}]; employee_id values must be unique`);
    }
    seenEmployeeIds.add(id);
  }

  const client = offline
    ? null
    : new DosLawHrClient({
        apiKey,
        baseUrl,
        allowLoopback,
        timeoutMs,
        fetchImpl,
      });

  const employeeReports = [];
  const allCitationInputs = [];
  const employeeRuleFindingsByIndex = new Map();

  for (let idx = 0; idx < normalizedEmployees.length; idx += 1) {
    const emp = normalizedEmployees[idx];
    const empFindings = evaluateEmployeeCompliance(emp, { referenceLevelVnd });
    employeeRuleFindingsByIndex.set(idx, empFindings);

    for (const rawDoc of emp.cited_documents) {
      const normalizedEntry = normalizeCitationText(rawDoc).trim();
      const extractedEntry = extractLegalCitations([normalizedEntry]);
      if (extractedEntry.all.length > 0) {
        for (const item of extractedEntry.all) {
          allCitationInputs.push({
            ...item,
            line: 1,
            employeeId: emp.employee_id,
            employeeIndex: idx,
            batchDedupe: true,
            asOfDate: emp.as_of_date,
            claimText: `Employee ${emp.employee_id} (${emp.worker_type}) cites ${item.citedDocNumber || item.canonicalUri || rawDoc}`,
          });
        }
      } else {
        const lower = normalizedEntry.toLowerCase();
        if (lower.startsWith("vn/")) {
          const syntaxError = validateCanonicalUriSyntax(lower);
          allCitationInputs.push({
            kind: "canonical_uri",
            raw: normalizedEntry,
            canonicalUri: lower,
            citedDocNumber: null,
            citedArticle: null,
            line: 1,
            employeeId: emp.employee_id,
            employeeIndex: idx,
            batchDedupe: true,
            asOfDate: emp.as_of_date,
            claimText: `Employee ${emp.employee_id} (${emp.worker_type}) cites ${normalizedEntry}`,
            invalidSyntax: Boolean(syntaxError),
            syntaxError,
            isVbhn: isConsolidatedVbhn(lower),
          });
        } else {
          const normalizedNum = normalizeDocNumber(normalizedEntry);
          allCitationInputs.push({
            kind: "doc_number",
            raw: normalizedEntry,
            citedDocNumber: normalizedNum,
            citedArticle: null,
            canonicalUri: null,
            line: 1,
            employeeId: emp.employee_id,
            employeeIndex: idx,
            batchDedupe: true,
            asOfDate: emp.as_of_date,
            claimText: `Employee ${emp.employee_id} (${emp.worker_type}) cites ${normalizedNum}`,
            invalidSyntax: false,
            syntaxError: null,
            isVbhn: isConsolidatedVbhn(normalizedNum),
          });
        }
      }
    }
  }

  const citationResult = await verifyCitationList(allCitationInputs, {
    asOfDate: batchAsOf,
    offline,
    client,
  });

  const upstreamErrors = [...citationResult.upstreamErrors];
  const extraFindings = [];

  for (let idx = 0; idx < normalizedEmployees.length; idx += 1) {
    const emp = normalizedEmployees[idx];
    const ruleFindings = employeeRuleFindingsByIndex.get(idx) || [];
    const empCitationFindings = citationResult.findings.filter(
      (f) => f.employeeIndex === idx || (f.employeeIndex === undefined && f.employeeId === emp.employee_id)
    );
    const empAllFindings = sortFindings([...ruleFindings, ...empCitationFindings]);
    const empHasUpstreamErr = empCitationFindings.some(
      (f) => f.ruleId === "upstream-verification-failed"
    );
    const empReferenceLevelVnd = hasExplicitRefOverride
      ? referenceLevelVnd
      : resolveBhxhReferenceLevelVnd(emp.as_of_date);
    employeeReports.push({
      employee_id: emp.employee_id,
      full_name: emp.full_name,
      worker_type: emp.worker_type,
      qualification_tier: emp.qualification_tier,
      hkd_tax_method: emp.hkd_tax_method,
      contract_term_months: emp.contract_term_months,
      probation_days: emp.probation_days,
      monthly_salary_vnd: emp.monthly_salary_vnd,
      reference_level_vnd: empReferenceLevelVnd,
      bhxh_enrolled: emp.bhxh_enrolled,
      as_of_date: emp.as_of_date,
      decision: computeDecision(empAllFindings, { hasUpstreamFailure: empHasUpstreamErr }),
      findings: empAllFindings,
      summary: summarizeFindings(empAllFindings),
    });
  }

  let complianceImpact = null;
  if (includeImpact) {
    if (offline) {
      complianceImpact = buildOfflineBhxhImpact({
        dateA: batchAsOf >= BHXH_LAW_41_2024_EFFECTIVE_DATE ? "2025-06-30" : batchAsOf,
        dateB: batchAsOf,
        entityProfile,
      });
    } else {
      try {
        complianceImpact = await client.assessComplianceImpact({
          docUri: "vn/luat/2024/41-2024-qh15",
          dateA: batchAsOf >= BHXH_LAW_41_2024_EFFECTIVE_DATE ? "2025-06-30" : batchAsOf,
          dateB: batchAsOf,
          entityProfile,
          domains: ["labor", "social_insurance"],
        });
      } catch (err) {
        const msg = redactSecrets(err?.message || String(err), client.getSecretsToRedact());
        upstreamErrors.push({ target: "/compliance/impact", message: msg });
        extraFindings.push(makeUpstreamFailureFinding("/compliance/impact", msg));
      }
    }
  }

  let templates = null;
  if (includeTemplates) {
    if (offline) {
      templates = {
        mode: "offline_dry_run",
        as_of_date: batchAsOf,
        items: OFFLINE_HR_TEMPLATES,
      };
    } else {
      try {
        templates = await client.listTemplates({
          q: "bảo hiểm xã hội",
          domain: "social_insurance",
          asOfDate: batchAsOf,
        });
      } catch (err) {
        const msg = redactSecrets(err?.message || String(err), client.getSecretsToRedact());
        upstreamErrors.push({ target: "/templates", message: msg });
        extraFindings.push(makeUpstreamFailureFinding("/templates", msg));
      }
    }
  }

  const allFindings = sortFindings([
    ...employeeReports.flatMap((e) => e.findings),
    ...extraFindings,
  ]);
  const decision = computeDecision(allFindings, {
    hasUpstreamFailure: upstreamErrors.length > 0,
  });

  const decisionCounts = {
    allow: employeeReports.filter((e) => e.decision === "ALLOW").length,
    warn: employeeReports.filter((e) => e.decision === "WARN").length,
    hold: employeeReports.filter((e) => e.decision === "HOLD").length,
  };

  const effectiveBatchReferenceLevelVnd = hasExplicitRefOverride
    ? referenceLevelVnd
    : resolveBhxhReferenceLevelVnd(batchAsOf);
  const referenceLevelsApplied = [...new Set(employeeReports.map((e) => e.reference_level_vnd))].sort(
    (a, b) => a - b
  );

  const secretsToRedact = apiKey ? [apiKey] : [];
  return redactObjectDeep(
    {
      tool: { name: TOOL_NAME, version: PACKAGE_VERSION },
      kind: "onboarding_batch",
      mode: offline ? "offline_dry_run" : "live",
      asOfDate: batchAsOf,
      referenceLevelVnd: effectiveBatchReferenceLevelVnd,
      referenceLevelsApplied,
      decision,
      batch: {
        batchId,
        relPath,
        entityProfile,
        employeeCount: employeeReports.length,
        decisionCounts,
      },
      employees: employeeReports,
      citations: citationResult,
      complianceImpact,
      templates,
      upstreamErrors,
      allFindings,
      summary: summarizeFindings(allFindings),
      disclaimer: BILINGUAL_DISCLAIMER,
    },
    secretsToRedact
  );
}

/**
 * Unified auto-detecting target auditor (`.json` -> onboarding batch, `.md`/`.txt` -> HR document).
 */
export async function auditHrTarget(options) {
  const ext = extname(String(options?.filePath || "")).toLowerCase();
  if (ext === ".json") {
    return auditOnboardingBatch(options);
  }
  return auditHrDocument(options);
}
