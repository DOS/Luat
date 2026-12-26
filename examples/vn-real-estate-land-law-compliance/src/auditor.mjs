/**
 * Zero-dependency Vietnam Real Estate, Land Law (31/2024/QH15), Housing Law (27/2023/QH15),
 * Real Estate Business Law (29/2023/QH15) & VAT Cashless Compliance Engine
 * (`examples/vn-real-estate-land-law-compliance/src/auditor.mjs`).
 *
 * Audits:
 * 1. Real estate sale, off-plan sale, deposit, lease, and land-use-right transfer contracts (`.md`, `.txt`)
 * 2. JSON project / transaction batches (`transaction_type`: `off_plan_sale` | `off_plan_lease_purchase` |
 *    `deposit_off_plan` | `existing_property_sale` | `land_use_right_transfer` | `commercial_lease`)
 *
 * Canonical DOS Legal Core REST v1 endpoints (`https://api.dos.ai/v1/law`, per `docs/openapi-v1.yaml`):
 * - `POST /v1/law/citations/verify`
 * - `POST /v1/law/effectiveness`
 * - `POST /v1/law/compliance/impact` (server-bound tenant identity via Bearer token only)
 * - `GET  /v1/law/templates`
 *
 * Deterministic `--offline` mode provides point-in-time fixtures for:
 * - `2024-08-01` triple-law cutover (accelerated by Law `43/2024/QH15`):
 *   - Land Law `45/2013/QH13` -> `31/2024/QH15`
 *   - Housing Law `65/2014/QH13` -> `27/2023/QH15`
 *   - Real Estate Business Law `66/2014/QH13` -> `29/2023/QH15`
 * - Off-plan housing statutory payment caps under Law `29/2023/QH15` (Art. 23(5), Art. 24, Art. 25, Art. 26)
 * - Mandatory non-cash bank payment for real-estate business enterprises (Art. 48 Law `29/2023/QH15`)
 * - VAT Law `48/2024/QH15` & Decree `181/2025/NĐ-CP` `5,000,000 VND` cashless threshold (`2025-07-01`)
 * - `#545` Enterprise Registration Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` (`2025-07-01`)
 * - Consolidated VBHN (*Văn bản hợp nhất*) non-operative primary-source separation
 *
 * @license Apache-2.0
 */

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { extname } from "node:path";
import {
  ASCII_CONTROL_RE,
  assertSafeWorkspaceRoot,
  BILINGUAL_DISCLAIMER,
  buildLuatAppUriUrl,
  DEFAULT_DOS_LAW_BASE_URL,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  fetchJsonStrict,
  formatVietnamIsoDate,
  isConsolidatedVbhn,
  MAX_BATCH_TRANSACTIONS,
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

export const TRIPLE_LAW_EFFECTIVE_DATE = "2024-08-01";
export const VAT_48_2024_EFFECTIVE_DATE = "2025-07-01";
export const DECREE_168_2025_EFFECTIVE_DATE = "2025-07-01";

export const OFFPLAN_DEPOSIT_CAP_PERCENT = 5; // Art. 23(5) Law 29/2023/QH15
export const OFFPLAN_INITIAL_PAYMENT_CAP_PERCENT = 30; // Art. 25(1) Law 29/2023/QH15 (including deposit)
export const OFFPLAN_PREHANDOVER_CAP_DOMESTIC_PERCENT = 70; // Art. 25(1) Law 29/2023/QH15
export const OFFPLAN_PREHANDOVER_CAP_FDI_PERCENT = 50; // Art. 25(2) Law 29/2023/QH15
export const OFFPLAN_PREHANDOVER_CAP_LEASE_PURCHASE_PERCENT = 50; // Art. 25(2) Law 29/2023/QH15
export const OFFPLAN_PRE_LURC_CAP_PERCENT = 95; // Art. 25(3) Law 29/2023/QH15

export const VAT_CASHLESS_THRESHOLD_2025_VND = 5_000_000; // Law 48/2024/QH15 & Decree 181/2025/NĐ-CP
export const VAT_CASHLESS_THRESHOLD_LEGACY_VND = 20_000_000; // Law 13/2008/QH12 & Decree 209/2013/NĐ-CP
export const MAX_CONTRACT_VALUE_VND = 1e15;
export const MAX_LIVE_CITATIONS_PER_AUDIT = 100;
export const DEFAULT_AUDIT_DEADLINE_MS = 60_000;
export const MAX_CONSECUTIVE_UPSTREAM_FAILURES = 3;

export const SEVERITY_RANK = Object.freeze({
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  none: 0,
});

export const TRANSACTION_TYPES = Object.freeze([
  "off_plan_sale",
  "off_plan_lease_purchase",
  "deposit_off_plan",
  "existing_property_sale",
  "land_use_right_transfer",
  "commercial_lease",
]);
const TRANSACTION_TYPE_SET = new Set(TRANSACTION_TYPES);

export const DEVELOPER_TYPES = Object.freeze(["domestic", "fdi", "individual"]);
const DEVELOPER_TYPE_SET = new Set(DEVELOPER_TYPES);

export const PAYMENT_METHODS = Object.freeze(["bank_transfer", "cash", "mixed_cash_bank"]);
const PAYMENT_METHOD_SET = new Set(PAYMENT_METHODS);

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
  "45/2013/QH13": Object.freeze({
    doc_number: "45/2013/QH13",
    canonical_uri: "vn/luat/2013/45-2013-qh13",
    title: "Luật Đất đai 2013 (hết hiệu lực từ 01/08/2024)",
    valid_from: "2014-07-01",
    expired_on: "2024-08-01",
    replaced_by_doc_number: "31/2024/QH15",
    replaced_by_uri: "vn/luat/2024/31-2024-qh15",
    is_vbhn: false,
  }),
  "31/2024/QH15": Object.freeze({
    doc_number: "31/2024/QH15",
    canonical_uri: "vn/luat/2024/31-2024-qh15",
    title: "Luật Đất đai 2024 (hiệu lực từ 01/08/2024 theo Luật 43/2024/QH15)",
    valid_from: "2024-08-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "65/2014/QH13": Object.freeze({
    doc_number: "65/2014/QH13",
    canonical_uri: "vn/luat/2014/65-2014-qh13",
    title: "Luật Nhà ở 2014 (hết hiệu lực từ 01/08/2024)",
    valid_from: "2015-07-01",
    expired_on: "2024-08-01",
    replaced_by_doc_number: "27/2023/QH15",
    replaced_by_uri: "vn/luat/2023/27-2023-qh15",
    is_vbhn: false,
  }),
  "27/2023/QH15": Object.freeze({
    doc_number: "27/2023/QH15",
    canonical_uri: "vn/luat/2023/27-2023-qh15",
    title: "Luật Nhà ở 2023 (hiệu lực từ 01/08/2024 theo Luật 43/2024/QH15)",
    valid_from: "2024-08-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "66/2014/QH13": Object.freeze({
    doc_number: "66/2014/QH13",
    canonical_uri: "vn/luat/2014/66-2014-qh13",
    title: "Luật Kinh doanh bất động sản 2014 (hết hiệu lực từ 01/08/2024)",
    valid_from: "2015-07-01",
    expired_on: "2024-08-01",
    replaced_by_doc_number: "29/2023/QH15",
    replaced_by_uri: "vn/luat/2023/29-2023-qh15",
    is_vbhn: false,
  }),
  "29/2023/QH15": Object.freeze({
    doc_number: "29/2023/QH15",
    canonical_uri: "vn/luat/2023/29-2023-qh15",
    title: "Luật Kinh doanh bất động sản 2023 (hiệu lực từ 01/08/2024 theo Luật 43/2024/QH15)",
    valid_from: "2024-08-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "43/2024/QH15": Object.freeze({
    doc_number: "43/2024/QH15",
    canonical_uri: "vn/luat/2024/43-2024-qh15",
    title: "Luật sửa đổi, bổ sung một số điều của Luật Đất đai 31/2024/QH15, Luật Nhà ở 27/2023/QH15, Luật Kinh doanh bất động sản 29/2023/QH15",
    valid_from: "2024-08-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "96/2024/NĐ-CP": Object.freeze({
    doc_number: "96/2024/NĐ-CP",
    canonical_uri: "vn/nd/2024/96-nd-cp",
    title: "Nghị định quy định chi tiết một số điều của Luật Kinh doanh bất động sản",
    valid_from: "2024-08-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "95/2024/NĐ-CP": Object.freeze({
    doc_number: "95/2024/NĐ-CP",
    canonical_uri: "vn/nd/2024/95-nd-cp",
    title: "Nghị định quy định chi tiết một số điều của Luật Nhà ở",
    valid_from: "2024-08-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "101/2024/NĐ-CP": Object.freeze({
    doc_number: "101/2024/NĐ-CP",
    canonical_uri: "vn/nd/2024/101-nd-cp",
    title: "Nghị định quy định về điều tra cơ bản đất đai; đăng ký, cấp Giấy chứng nhận quyền sử dụng đất, quyền sở hữu tài sản gắn liền với đất",
    valid_from: "2024-08-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "102/2024/NĐ-CP": Object.freeze({
    doc_number: "102/2024/NĐ-CP",
    canonical_uri: "vn/nd/2024/102-nd-cp",
    title: "Nghị định quy định chi tiết thi hành một số điều của Luật Đất đai",
    valid_from: "2024-08-01",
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
  "13/2008/QH12": Object.freeze({
    doc_number: "13/2008/QH12",
    canonical_uri: "vn/luat/2008/13-2008-qh12",
    title: "Luật Thuế giá trị gia tăng 2008 (hết hiệu lực từ 01/07/2025)",
    valid_from: "2009-01-01",
    expired_on: "2025-07-01",
    replaced_by_doc_number: "48/2024/QH15",
    replaced_by_uri: "vn/luat/2024/48-2024-qh15",
    is_vbhn: false,
  }),
  "48/2024/QH15": Object.freeze({
    doc_number: "48/2024/QH15",
    canonical_uri: "vn/luat/2024/48-2024-qh15",
    title: "Luật Thuế giá trị gia tăng 2024 (hiệu lực từ 01/07/2025)",
    valid_from: "2025-07-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "181/2025/NĐ-CP": Object.freeze({
    doc_number: "181/2025/NĐ-CP",
    canonical_uri: "vn/nd/2025/181-nd-cp",
    title: "Nghị định quy định chi tiết thi hành một số điều của Luật Thuế giá trị gia tăng (ngưỡng 5.000.000 đồng không dùng tiền mặt)",
    valid_from: "2025-07-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "91/2015/QH13": Object.freeze({
    doc_number: "91/2015/QH13",
    canonical_uri: "vn/bl/2015/91-2015-qh13",
    uri_aliases: Object.freeze(["vn/luat/2015/91-2015-qh13"]),
    title: "Bộ luật Dân sự 2015",
    valid_from: "2017-01-01",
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
  "04/VBHN-VPQH": Object.freeze({
    doc_number: "04/VBHN-VPQH",
    canonical_uri: "vn/vbhn/2020/04-vbhn-vpqh",
    title: "Văn bản hợp nhất tham khảo (không phải văn bản quy phạm pháp luật gốc)",
    valid_from: "2020-07-15",
    expired_on: null,
    is_vbhn: true,
    primary_doc_number: "31/2024/QH15, 27/2023/QH15 & 29/2023/QH15",
    primary_uri: "vn/luat/2023/29-2023-qh15",
  }),
  "21/VBHN-VPQH": Object.freeze({
    doc_number: "21/VBHN-VPQH",
    canonical_uri: "vn/vbhn/2022/21-vbhn-vpqh",
    title: "Văn bản hợp nhất Luật Đất đai / Nhà ở (chỉ mang tính biên tập tham khảo)",
    valid_from: "2022-05-01",
    expired_on: null,
    is_vbhn: true,
    primary_doc_number: "31/2024/QH15 & 27/2023/QH15",
    primary_uri: "vn/luat/2024/31-2024-qh15",
  }),
});

export const OFFLINE_REAL_ESTATE_TEMPLATES = Object.freeze([
  Object.freeze({
    id: "decree96:mau-ia-mua-ban-can-ho",
    title: "Mẫu Hợp đồng mua bán căn hộ chung cư (Mẫu số Ia, Phụ lục I Nghị định 96/2024/NĐ-CP)",
    form_code: "MAU-IA-96-2024",
    source_type: "official_decree_appendix",
    domain: "real_estate",
    issuing_body: "Chính phủ",
    legal_basis_doc_uri: "vn/nd/2024/96-nd-cp",
    legal_basis_doc_number: "96/2024/NĐ-CP",
    effectiveness_status: "valid",
    download_url: "https://luat.app/law/vn/nd/2024/96-nd-cp",
    file_type: "docx",
    reader_node_uri: "vn/luat/2023/29-2023-qh15/art-25",
    procedure_code: null,
    updated_at: "2024-08-01T00:00:00Z",
  }),
  Object.freeze({
    id: "decree101:don-dang-ky-bien-dong-dat-dai",
    title: "Đơn đăng ký biến động đất đai, tài sản gắn liền với đất (Mẫu số 11/ĐK — Nghị định 101/2024/NĐ-CP)",
    form_code: "11/ĐK",
    source_type: "official_decree_appendix",
    domain: "land",
    issuing_body: "Chính phủ",
    legal_basis_doc_uri: "vn/nd/2024/101-nd-cp",
    legal_basis_doc_number: "101/2024/NĐ-CP",
    effectiveness_status: "valid",
    download_url: "https://luat.app/law/vn/nd/2024/101-nd-cp",
    file_type: "docx",
    reader_node_uri: "vn/luat/2024/31-2024-qh15/art-133",
    procedure_code: null,
    updated_at: "2024-08-01T00:00:00Z",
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

function stripMarkdownEmphasis(text) {
  return String(text ?? "")
    .replace(/\*\*|__/g, "")
    .replace(/(?<![\p{L}\p{N}])\*|\*(?![\p{L}\p{N}])/gu, "");
}

function normalizeForMatch(text) {
  return stripMarkdownEmphasis(normalizeCitationText(text)).toLowerCase().replace(/\s+/g, " ");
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

    // 2. Vietnamese statutory document numbers (parse preceding article before deduplication)
    STATUTORY_NUMBER_RE.lastIndex = 0;
    let docMatch;
    let lastDocEnd = 0;
    while ((docMatch = STATUTORY_NUMBER_RE.exec(rawLine)) !== null) {
      const docNumber = normalizeDocNumber(docMatch[1]);
      const prefixStart = Math.max(lastDocEnd, docMatch.index - 40);
      const prefixWindow = rawLine.slice(prefixStart, docMatch.index);
      lastDocEnd = docMatch.index + docMatch[0].length;
      let citedArticle = null;
      PRECEDING_ARTICLE_RE.lastIndex = 0;
      let artMatch;
      while ((artMatch = PRECEDING_ARTICLE_RE.exec(prefixWindow)) !== null) {
        citedArticle = artMatch[1];
      }

      const dedupeKey = `doc:${lineNum}:${docNumber}:${(citedArticle || "").toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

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
        transactionId: citation.transactionId || null,
        transactionIndex: citation.transactionIndex ?? null,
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
        transactionId: citation.transactionId || null,
        transactionIndex: citation.transactionIndex ?? null,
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
          transactionId: citation.transactionId || null,
          transactionIndex: citation.transactionIndex ?? null,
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
          transactionId: citation.transactionId || null,
          transactionIndex: citation.transactionIndex ?? null,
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
      transactionId: citation.transactionId || null,
      transactionIndex: citation.transactionIndex ?? null,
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
 * Deterministic offline regulatory impact summary for the 2024-08-01 Vietnam Real Estate Triple-Law cutover
 * (Land 31/2024/QH15, Housing 27/2023/QH15, Real Estate Business 29/2023/QH15) & 2025-07-01 VAT 48/2024/QH15.
 */
export function buildOfflineRealEstateImpact({
  docUri = "vn/luat/2023/29-2023-qh15",
  dateA = "2024-07-31",
  dateB = "2026-07-01",
  entityProfile = { entity_type: "jsc" },
} = {}) {
  const validUri = validateCanonicalUri(docUri);
  const validA = validateIsoDate(dateA, "date_a");
  const validB = validateIsoDate(dateB, "date_b");
  if (validA > validB) {
    throw new Error(`date_a (${validA}) must be <= date_b (${validB})`);
  }
  const crossesTripleLaw = validA < TRIPLE_LAW_EFFECTIVE_DATE && validB >= TRIPLE_LAW_EFFECTIVE_DATE;
  const crossesVat2025 = validA < VAT_48_2024_EFFECTIVE_DATE && validB >= VAT_48_2024_EFFECTIVE_DATE;
  const hasMaterialChange = crossesTripleLaw || crossesVat2025;

  const addedObligations = [];
  const modifiedObligations = [];
  const affectedRuleCodes = [];
  const actionItems = [];

  if (crossesTripleLaw) {
    addedObligations.push(
      {
        rule_code: "RE-29-2023-DEPOSIT-5PCT",
        domain: "real_estate",
        title: "Off-plan housing deposit capped at <= 5% and only after meeting statutory sales eligibility (Art. 23(5), Law 29/2023/QH15)",
        effective_from: TRIPLE_LAW_EFFECTIVE_DATE,
      },
      {
        rule_code: "RE-29-2023-NON-CASH-BANK",
        domain: "real_estate",
        title: "Real estate project developers and real estate business/service enterprises must receive payments via lawful bank accounts in Vietnam (Art. 48, Law 29/2023/QH15)",
        effective_from: TRIPLE_LAW_EFFECTIVE_DATE,
      },
      {
        rule_code: "RE-29-2023-ACTUAL-PRICE",
        domain: "real_estate",
        title: "Contracts must record actual transaction prices truthfully; dual-price under-declaration is prohibited (Art. 47, Law 29/2023/QH15)",
        effective_from: TRIPLE_LAW_EFFECTIVE_DATE,
      }
    );
    modifiedObligations.push(
      {
        rule_code: "RE-29-2023-INSTALLMENT-CAPS",
        domain: "real_estate",
        change_summary:
          "First installment <= 30% explicitly includes deposit; pre-handover cap <= 70% (domestic) / <= 50% (FDI & lease-purchase); pre-LURC cap <= 95% (Art. 25, Law 29/2023/QH15).",
      },
      {
        rule_code: "LAND-31-2024-SUPERSEDES-45-2013",
        domain: "land",
        change_summary:
          "Land Law 31/2024/QH15 supersedes 45/2013/QH13 and Housing Law 27/2023/QH15 supersedes 65/2014/QH13 from 2024-08-01 under Law 43/2024/QH15.",
      }
    );
    affectedRuleCodes.push(
      "RE-29-2023-DEPOSIT-5PCT",
      "RE-29-2023-INSTALLMENT-CAPS",
      "RE-29-2023-NON-CASH-BANK",
      "RE-29-2023-ACTUAL-PRICE",
      "LAND-31-2024-SUPERSEDES-45-2013"
    );
    actionItems.push(
      "Replace all contract citations of 45/2013/QH13, 65/2014/QH13, and 66/2014/QH13 with 31/2024/QH15, 27/2023/QH15, and 29/2023/QH15 (effective 2024-08-01).",
      "Cap off-plan housing deposits at <= 5% (only post-eligibility), initial installment at <= 30% (including deposit), pre-handover at <= 70% (domestic) / <= 50% (FDI), and pre-LURC at <= 95%.",
      "Route all real estate enterprise receipts through domestic bank accounts per Art. 48 Law 29/2023/QH15."
    );
  }

  if (crossesVat2025) {
    addedObligations.push({
      rule_code: "VAT-48-2024-CASHLESS-5M",
      domain: "tax",
      title: "Non-cash payment vouchers required for input VAT credit on purchases >= 5,000,000 VND (Art. 14(2)(b) Law 48/2024/QH15 & Decree 181/2025/NĐ-CP)",
      effective_from: VAT_48_2024_EFFECTIVE_DATE,
    });
    affectedRuleCodes.push("VAT-48-2024-CASHLESS-5M");
    actionItems.push(
      "Enforce non-cash payment vouchers for all VAT-creditable property/brokerage/lease payments >= 5,000,000 VND from 2025-07-01 (Law 48/2024/QH15).",
      "Update enterprise registration references from Decree 01/2021/NĐ-CP to Decree 168/2025/NĐ-CP (#545)."
    );
  }

  if (actionItems.length === 0) {
    actionItems.push(
      "Continue monitoring provincial land price tables and implementing decrees under Laws 31/2024/QH15, 27/2023/QH15, and 29/2023/QH15."
    );
  }

  return {
    mode: "offline_dry_run",
    target_uri: validUri,
    date_a: validA,
    date_b: validB,
    entity_profile: sanitizeEntityProfile(entityProfile),
    impact_level: hasMaterialChange ? "high" : "low",
    added_obligations: addedObligations,
    modified_obligations: modifiedObligations,
    removed_obligations: [],
    affected_rule_codes: affectedRuleCodes,
    action_items: actionItems,
    transition_notes: [
      "Laws 31/2024/QH15 (Land), 27/2023/QH15 (Housing), and 29/2023/QH15 (Real Estate Business) took effect on 2024-08-01 per Law 43/2024/QH15.",
      "VAT Law 48/2024/QH15 (5,000,000 VND cashless threshold) and Enterprise Registration Decree 168/2025/NĐ-CP took effect on 2025-07-01.",
    ],
    diff_summary: {
      operative_amending_acts: [
        {
          doc_uri: "vn/luat/2024/31-2024-qh15",
          doc_number: "31/2024/QH15",
          effective_date: TRIPLE_LAW_EFFECTIVE_DATE,
        },
        {
          doc_uri: "vn/luat/2023/27-2023-qh15",
          doc_number: "27/2023/QH15",
          effective_date: TRIPLE_LAW_EFFECTIVE_DATE,
        },
        {
          doc_uri: "vn/luat/2023/29-2023-qh15",
          doc_number: "29/2023/QH15",
          effective_date: TRIPLE_LAW_EFFECTIVE_DATE,
        },
      ],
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
  const safe = { entity_type: "jsc" };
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
 * Zero-dependency DOS Legal Core REST v1 client for Vietnam Real Estate / Land Law compliance checks.
 * Tenant identity is strictly server-bound via the Bearer API key (never sent in request bodies).
 */
export class DosLawRealEstateClient {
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
      throw new Error("cited_doc_number must be 1..128 characters");
    }
    const rawClaim =
      String(citation.claimText || `Reference to ${docNumber}`).trim() || `Reference to ${docNumber}`;
    const claimText = redactSecrets(rawClaim, this.getSecretsToRedact()).slice(0, 1000);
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

    if (verdict === "expired" || verdict === "contradicted") {
      status = verdict === "expired" ? "EXPIRED_SUPERSEDED" : "CONTRADICTED";
      severity = "critical";
      finding = {
        source: "citation",
        ruleId: verdict === "expired" ? "citation-expired-superseded" : "citation-contradicted",
        category: "citation_verification",
        severity: "critical",
        line: citation.line || 1,
        transactionId: citation.transactionId || null,
        transactionIndex: citation.transactionIndex ?? null,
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
        transactionId: citation.transactionId || null,
        transactionIndex: citation.transactionIndex ?? null,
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
        transactionId: citation.transactionId || null,
        transactionIndex: citation.transactionIndex ?? null,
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
        transactionId: citation.transactionId || null,
        transactionIndex: citation.transactionIndex ?? null,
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
        transactionId: citation.transactionId || null,
        transactionIndex: citation.transactionIndex ?? null,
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
        transactionId: citation.transactionId || null,
        transactionIndex: citation.transactionIndex ?? null,
        excerpt: claimText,
        title: {
          en: `Citation ${docNumber} only partially supported by primary text`,
          vi: `Trích dẫn ${docNumber} chỉ được xác minh một phần so với văn bản gốc`,
        },
        riskSummary: {
          en: `Claim citing ${docNumber} requires legal review against official primary text.`,
          vi: `Nội dung viện dẫn ${docNumber} cần đối chiếu thủ công với điều khoản gốc.`,
        },
        remediation: {
          en: `Align contract clause wording with exact statutory provisions of ${docNumber}.`,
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
          transactionId: citation.transactionId || null,
          transactionIndex: citation.transactionIndex ?? null,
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
          transactionId: citation.transactionId || null,
          transactionIndex: citation.transactionIndex ?? null,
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
          transactionId: citation.transactionId || null,
          transactionIndex: citation.transactionIndex ?? null,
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
    docUri = "vn/luat/2023/29-2023-qh15",
    dateA = "2024-07-31",
    dateB,
    entityProfile = { entity_type: "jsc" },
    domains = ["land", "real_estate", "housing"],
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
        : ["land", "real_estate", "housing"],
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
    q = "hợp đồng mua bán nhà ở",
    domain = "real_estate",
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
 * Evaluates fail-closed Real Estate compliance decision (`HOLD` | `WARN` | `ALLOW`).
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
  { line = 1, transactionId = null, transactionIndex = null } = {}
) {
  return {
    source: "upstream",
    ruleId: "upstream-verification-failed",
    category: "upstream_fail_closed",
    severity: "critical",
    line,
    transactionId,
    transactionIndex,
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

function parseVndAmountsWithAmbiguity(lineNorm) {
  let maxVal = null;
  let ambiguous = false;
  const record = (val) => {
    if (Number.isFinite(val) && (maxVal === null || val > maxVal)) {
      maxVal = val;
    }
  };

  let remaining = String(lineNorm ?? "");

  // 1. Compound Vietnamese amounts first ("4 tỷ 500 triệu", "1 tỷ 500 triệu 200 nghìn", "250 triệu 500 nghìn")
  const compoundTyRe =
    /(?<![\d.,])(\d{1,4})\s*(?:tỷ|tỉ)\s+(\d{1,3})\s*triệu(?:\s+(\d{1,3})\s*(?:nghìn|ngàn))?(?![\p{L}\p{N}])(?:\s*(?:đồng|vnd|vnđ|đ)(?![\p{L}\p{N}]))?/giu;
  remaining = remaining.replace(compoundTyRe, (_, tyStr, trieuStr, nghinStr) => {
    const val =
      Number(tyStr) * 1_000_000_000 +
      Number(trieuStr) * 1_000_000 +
      (nghinStr ? Number(nghinStr) * 1_000 : 0);
    record(val);
    return " [COMPOUND_VND] ";
  });

  const compoundTrieuRe =
    /(?<![\d.,])(\d{1,5})\s*triệu\s+(\d{1,3})\s*(?:nghìn|ngàn)(?![\p{L}\p{N}])(?:\s*(?:đồng|vnd|vnđ|đ)(?![\p{L}\p{N}]))?/giu;
  remaining = remaining.replace(compoundTrieuRe, (_, trieuStr, nghinStr) => {
    const val = Number(trieuStr) * 1_000_000 + Number(nghinStr) * 1_000;
    record(val);
    return " [COMPOUND_VND] ";
  });

  // 2. Full VND amounts (grouped like 4.500.000.000đ / 4.500.000.000 đồng or ungrouped 6..15 digits)
  const fullRe = /(?<![\d.,])(\d{1,3}(?:[.,]\d{3})+|\d{6,15})\s*(?:đồng|vnd|vnđ|đ)(?![\p{L}\p{N}])/giu;
  let m;
  while ((m = fullRe.exec(remaining)) !== null) {
    record(Number(m[1].replace(/[.,]/g, "")));
  }

  // 3. Million / triệu amounts (e.g. "15 triệu", "3,85 triệu", "3.85 triệu", "3.800 triệu")
  const trieuRe =
    /(?<![\d.,])(\d{1,3}(?:\.\d{3})+|\d{1,6}(?:[.,]\d{1,3})?)\s*(?:triệu|million)(?![\p{L}\p{N}])(?:\s*(?:đồng|vnd|vnđ|đ)(?![\p{L}\p{N}]))?/giu;
  while ((m = trieuRe.exec(remaining)) !== null) {
    const raw = m[1];
    if (/^\d{1,3}(?:\.\d{3})+$/.test(raw)) {
      record(Math.round(Number(raw.replace(/\./g, "")) * 1_000_000));
    } else if (/^\d{1,6},\d{1,3}$/.test(raw)) {
      record(Math.round(Number(raw.replace(",", ".")) * 1_000_000));
    } else if (/^\d{1,6}\.\d{1,2}$/.test(raw)) {
      record(Math.round(Number(raw) * 1_000_000));
    } else if (/^\d{1,6}$/.test(raw)) {
      record(Number(raw) * 1_000_000);
    } else {
      ambiguous = true;
    }
  }

  // 4. Billion / tỷ amounts (e.g. "4,125 tỷ", "4.5 tỷ", "4 tỷ"; mark "4.125 tỷ" dot+3digits as ambiguous)
  const tyRe =
    /(?<![\d.,])(\d{1,4}(?:[.,]\d{1,3})?)\s*(?:tỷ|tỉ|billion)(?![\p{L}\p{N}])(?:\s*(?:đồng|vnd|vnđ|đ)(?![\p{L}\p{N}]))?/giu;
  while ((m = tyRe.exec(remaining)) !== null) {
    const raw = m[1];
    if (/^\d{1,4},\d{1,3}$/.test(raw)) {
      record(Math.round(Number(raw.replace(",", ".")) * 1_000_000_000));
    } else if (/^\d{1,4}\.\d{1,2}$/.test(raw)) {
      record(Math.round(Number(raw) * 1_000_000_000));
    } else if (/^\d{1,4}$/.test(raw)) {
      record(Number(raw) * 1_000_000_000);
    } else {
      ambiguous = true;
    }
  }

  return { maxVal, ambiguous };
}

function parseMaxVndAmountFromText(lineNorm) {
  return parseVndAmountsWithAmbiguity(lineNorm).maxVal;
}

function maskGroupedAmounts(lineNorm) {
  return String(lineNorm ?? "").replace(/(?<!\d)\d{1,3}(?:[.,]\d{3})+(?!\d)/g, "[AMOUNT]");
}

function maskDepositModifierSpans(lineNorm) {
  return String(lineNorm ?? "")
    .replace(
      /\(?\s*(?:(?:đã|chưa|không)\s+)?(?:bao\s+gồm|gồm|trừ|khấu\s+trừ)\s+(?:cả\s+)?(?:(?:số|khoản)\s+)?(?:tiền\s+)?đặt\s+cọc\s*\)?/giu,
      " "
    )
    .replace(
      /\(?\s*(?:includ(?:ing|es)|exclud(?:ing|es)|deduct(?:ing|ed)?|in\s+addition\s+to)\s+(?:the\s+)?(?:deposit\s+amount|deposit)\s*\)?/giu,
      " "
    );
}

function normalizeCompoundLurcPhrase(lineNorm) {
  return String(lineNorm ?? "").replace(
    /giấy\s+chứng\s+nhận\s+quyền\s+sử\s+dụng\s+đất\s*,\s*quyền\s+sở\s+hữu\s+(?:nhà\s+ở\s+và\s+)?tài\s+sản(?:\s+khác)?\s+gắn\s+liền\s+với\s+đất/giu,
    "giấy chứng nhận"
  );
}

const STAGE_ANCHOR_NO_PCT_RE =
  /(?:trước\s+(?:(?:khi|thời\s+điểm|ngày)\s+)?bàn\s+giao|trước\s+khi[^.,;%\n]{0,70}?(?:giấy\s+chứng\s+nhận|sổ\s+hồng|sổ\s+đỏ)|(?:đợt|lần|installment)\s*1(?!\d)|lần\s+đầu|(?<!sau\s+khi\s+)(?:tiền\s+)?đặt\s+cọc|prior\s+to\s+handover|before\s+handover|prior\s+to\s+(?:lurc|pink\s+book)|before\s+(?:lurc|pink\s+book)|initial\s+(?:installment|payment)|first\s+(?:installment|payment))/iu;
const STAGE_OWN_ANCHOR_RE =
  /(?:trước\s+(?:(?:khi|thời\s+điểm|ngày)\s+)?bàn\s+giao|trước\s+khi[^.,;%\n]{0,70}?(?:giấy\s+chứng\s+nhận|sổ\s+hồng|sổ\s+đỏ)|(?:đợt|lần)\s*\d|lần\s+đầu|đặt\s+cọc|prior\s+to|before\s+(?:handover|lurc|pink\s+book)|initial|first\s+(?:installment|payment)|deposit)/iu;
const PENALTY_OR_INTEREST_CONTEXT_RE =
  /(?:lãi\s+suất|tiền\s+lãi|(?<![\p{L}\p{N}])lãi(?![\p{L}\p{N}])|phạt|bồi\s+thường|chậm\s+thanh\s+toán|chậm\s+hoàn\s+trả|\binterest(?:\s+rate)?\b|\bpenalty\b|\blate\s+fee\b)/iu;
const DEPOSIT_REFUND_OR_FORFEIT_RE =
  /(?:hoàn\s+trả|hoàn\s+lại|trả\s+lại|mất\s+(?:cọc|(?:số\s+|khoản\s+)?(?:tiền\s+)?đặt\s+cọc)|khấu\s+trừ|bồi\s+hoàn|\brefund(?:ed|ing)?\b|\bforfeit(?:ed|ure)?\b)/iu;
const TEMPORAL_DEPOSIT_REF_RE =
  /(?:(?:kể\s+)?từ\s+(?:ngày|thời\s+điểm)|sau\s+(?:khi|ngày)|(?:after|from)\s+(?:the\s+)?deposit\s+date)[^.,;%\n]{0,30}?(?:tiền\s+)?đặt\s+cọc/iu;
const RATE_UNIT_SUFFIX_RE = /^\s*\/\s*(?:năm|tháng|ngày|year|month|day)(?![\p{L}\p{N}])/iu;

const PARAGRAPH_BREAK_START_RE =
  /^\s*(?:#{1,6}\s|[-*•+]\s|\d+(?:\.\d+)*[.)]\s|[ivxlcdm]+[.)]\s|[a-z]\)\s|\||điều\s+\d|article\s+\d|(?:đợt|lần|installment)\s*\d|lần\s+đầu|bên\s+(?:bán|mua|a|b)\b|chủ\s+đầu\s+tư\b)/iu;

function buildLogicalParagraphs(lines) {
  const entries = [];
  let curr = null;
  const flush = () => {
    if (curr) {
      const raw = curr.parts.join(" ");
      entries.push({
        raw,
        norm: normalizeForMatch(raw),
        lineNum: curr.lineNum,
      });
      curr = null;
    }
  };
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? "";
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flush();
      continue;
    }
    const strippedForBreak = stripMarkdownEmphasis(trimmed);
    const startsNewBlock =
      !curr ||
      curr.isHeading ||
      PARAGRAPH_BREAK_START_RE.test(strippedForBreak) ||
      /[.;:!?]$/.test(curr.lastLine);
    if (startsNewBlock) {
      flush();
      curr = {
        parts: [trimmed],
        lastLine: trimmed,
        isHeading: /^\s*#{1,6}\s/.test(trimmed),
        lineNum: i + 1,
      };
    } else {
      curr.parts.push(trimmed);
      curr.lastLine = trimmed;
    }
  }
  flush();
  return entries;
}

function isPenaltyOrInterestMatch(clause, matchStart, matchEnd) {
  const before = clause.slice(Math.max(0, matchStart - 45), matchStart);
  const matched = clause.slice(matchStart, matchEnd);
  const after = clause.slice(matchEnd, Math.min(clause.length, matchEnd + 16));
  return (
    PENALTY_OR_INTEREST_CONTEXT_RE.test(before) ||
    PENALTY_OR_INTEREST_CONTEXT_RE.test(matched) ||
    RATE_UNIT_SUFFIX_RE.test(after)
  );
}

function normalizeInstallmentConjunctionLists(text) {
  return String(text ?? "").replace(
    /((?:đợt|lần|installment)\s*(?:\d{1,2}\s*,\s*)*\d{1,2})\s+(?:và|and)\s+(?:(?:đợt|lần|installment)\s*)?(\d{1,2})(?!\d)/giu,
    "$1, $2"
  );
}

function splitIntoClauses(lineNorm) {
  // Never split inside decimal numbers like "10.5%" or "98.5%", and normalize "Đợt 2, 3 và 4" before splitting on "và"
  const sentenceSegs = normalizeInstallmentConjunctionLists(lineNorm).split(/;+|\.(?!\d)|(?<!\d)\./);
  const clauses = [];
  for (const seg of sentenceSegs) {
    const rawParts = seg
      .split(
        /(?:\s+(?:và|hoặc|and|or)\s+|,\s+(?=(?:bên\s+(?:mua|bán)|chủ\s+đầu\s+tư|thanh\s+toán|(?:đợt|lần)\s*\d|lần\s+đầu|đặt\s+cọc|tiền\s+đặt\s+cọc|trước\s+khi|tổng\s+số|sau\s+khi|nghiêm\s+cấm|cấm|initial|first|deposit|prior\s+to|before)))/iu
      )
      .map((p) => p.trim())
      .filter(Boolean);

    // Re-join a leading stage-anchor segment without `%` to the following `%` segment unless the next segment is a penalty/interest rate or own stage
    for (let j = 0; j < rawParts.length; j += 1) {
      const curr = rawParts[j];
      const next = rawParts[j + 1];
      if (
        next &&
        !curr.includes("%") &&
        !/^sau\s+khi\b/iu.test(curr) &&
        !TEMPORAL_DEPOSIT_REF_RE.test(curr) &&
        !DEPOSIT_REFUND_OR_FORFEIT_RE.test(curr) &&
        !PENALTY_OR_INTEREST_CONTEXT_RE.test(curr) &&
        STAGE_ANCHOR_NO_PCT_RE.test(curr) &&
        next.includes("%") &&
        !STAGE_OWN_ANCHOR_RE.test(next) &&
        !PENALTY_OR_INTEREST_CONTEXT_RE.test(next) &&
        !/%\s*\/\s*(?:năm|tháng|ngày|year|month|day)/iu.test(next)
      ) {
        clauses.push(`${curr}, ${next}`);
        j += 1;
      } else {
        clauses.push(curr);
      }
    }
  }
  return clauses;
}

/**
 * Evaluates linear-time Vietnam Real Estate / Land Law / Housing Law / Real Estate Business Law
 * & VAT cashless clause rules against lines of a `.md` or `.txt` contract.
 */
export function evaluateRealEstateContractClauses(lines, asOfDate) {
  const findings = [];
  const postTripleLaw = asOfDate >= TRIPLE_LAW_EFFECTIVE_DATE;
  const postVat2025 = asOfDate >= VAT_48_2024_EFFECTIVE_DATE;

  const logicalEntries = buildLogicalParagraphs(lines);
  const normalizedLines = logicalEntries.map((e) => e.norm);
  const fullDocNorm = normalizedLines.join("\n");

  const isOffPlanContext =
    /(?:hình\s+thành\s+trong\s+tương\s+lai|off[\s-]?plan|future[\s-]?formed\s+(?:housing|property|construction)|chưa\s+bàn\s+giao)/iu.test(
      fullDocNorm
    );

  // Detect FDI developer & individual-only seller strictly from seller/developer identity blocks (including Markdown headings)
  const RECITAL_OR_COMPARISON_RE =
    /^(?:\s*[-*]\s*)?(?:căn\s+cứ|theo\s+(?:điều|khoản|luật|nghị\s+định))|(?:đối\s+với\s+(?:chủ\s+đầu\s+tư|tổ\s+chức\s+kinh\s+tế|doanh\s+nghiệp))/iu;
  const SELLER_IDENTITY_LINE_RE =
    /^(?:\s*(?:#{1,6}\s+|(?:\d+(?:\.\d+)*[.)]?|[ivxlcdm]+[.)]|[a-z][.)]|[-*•+])\s+))?(?:bên\s+bán|bên\s+cho\s+thuê\s+mua|chủ\s+đầu\s+tư(?:\s+dự\s+án)?|seller|developer|bên\s+a)\s*(?:\([^)]{0,120}\))?\s*(?:[:\-–]|là(?![\p{L}\p{N}])|$)/iu;
  const SELLER_BLOCK_END_RE =
    /^(?:#{1,6}\s|điều\s+\d|article\s+\d)|(?:bên\s+mua|bên\s+thuê\s+mua|bên\s+b\s*(?:\([^)]{0,120}\))?\s*[:\-–]|buyer\s*[:\-–]|đối\s+tượng\s+(?:mua\s+bán|thuê\s+mua|hợp\s+đồng))/iu;
  // Case-sensitive uppercase Roman-numeral section headings (I., II., ..., XXIX.) so lowercase Vietnamese sub-items c)/d) never close a seller block
  const ROMAN_SECTION_HEADING_RE = /^\s*(?:X{0,2}(?:IX|IV|VI{0,3}|I{1,3})|X{1,2})[.)]\s/;
  const FOREIGN_BANK_PHRASE_RE =
    /ngân\s+hàng[^.,;\n]{0,35}?(?:(?:100%\s+)?vốn\s+(?:đầu\s+tư\s+)?nước\s+ngoài|nước\s+ngoài|\bfdi\b)/giu;
  const FDI_POSITIVE_RE =
    /(?:(?:có\s+|100%\s+)?vốn\s+(?:đầu\s+tư\s+)?nước\s+ngoài|\bfdi\b|chủ\s+đầu\s+tư\s+nước\s+ngoài|foreign[\s-]?invested\s+(?:developer|enterprise|organization))/iu;
  const FDI_NEGATED_RE =
    /(?:không\s+(?:phải\s+(?:là\s+)?)?(?:tổ\s+chức\s+kinh\s+tế\s+|doanh\s+nghiệp\s+|chủ\s+đầu\s+tư\s+)?(?:(?:có\s+|100%\s+)?vốn\s+(?:đầu\s+tư\s+)?nước\s+ngoài|fdi)|not\s+(?:a\s+)?foreign[\s-]?invested)/iu;
  const INDIVIDUAL_NON_BUSINESS_RE =
    /(?:cá\s+nhân\s+không\s+kinh\s+doanh\s+bất\s+động\s+sản|private\s+individual\s+seller\s+not\s+in\s+real\s+estate\s+business)/iu;
  const SELLER_ENTERPRISE_OR_DEV_RE =
    /(?:công\s+ty|doanh\s+nghiệp|chủ\s+đầu\s+tư|tổ\s+chức\s+kinh\s+tế|\bcompany\b|\bcorporation\b|\bdeveloper\b|\benterprise\b)/iu;

  let isFdiDeveloper = false;
  let hasOutsideFdiMention = false;
  let sellerMarkedIndividual = false;
  let sellerIsEnterprise = false;
  let inSellerBlock = false;
  for (const entry of logicalEntries) {
    const line = entry.norm;
    if (!line) {
      continue;
    }
    const rawStripped = stripMarkdownEmphasis(entry.raw);
    if (SELLER_BLOCK_END_RE.test(line) || ROMAN_SECTION_HEADING_RE.test(rawStripped)) {
      inSellerBlock = false;
    }
    if (SELLER_IDENTITY_LINE_RE.test(line) && !RECITAL_OR_COMPARISON_RE.test(line)) {
      inSellerBlock = true;
    }
    if (!RECITAL_OR_COMPARISON_RE.test(line)) {
      const lineWithoutForeignBank = line.replace(FOREIGN_BANK_PHRASE_RE, " ");
      const hasPositiveFdi =
        FDI_POSITIVE_RE.test(lineWithoutForeignBank) && !FDI_NEGATED_RE.test(lineWithoutForeignBank);
      if (inSellerBlock) {
        if (hasPositiveFdi) {
          isFdiDeveloper = true;
        }
        if (SELLER_ENTERPRISE_OR_DEV_RE.test(line)) {
          sellerIsEnterprise = true;
        }
        if (INDIVIDUAL_NON_BUSINESS_RE.test(line)) {
          sellerMarkedIndividual = true;
        }
      } else if (hasPositiveFdi) {
        hasOutsideFdiMention = true;
      }
    }
  }
  const isIndividualOnly = sellerMarkedIndividual && !sellerIsEnterprise && !isOffPlanContext;

  // Detect lease-purchase ONLY from document title or contract-type/subject clauses (not recitals or "bán, cho thuê mua")
  const LEASE_PURCHASE_TITLE_OR_SUBJECT_RE =
    /(?:hợp\s+đồng\s+thuê\s+mua(?:\s+(?:nhà\s+ở|căn\s+hộ|công\s+trình))?|(?:đối\s+tượng|loại\s+hợp\s+đồng)[^.\n]{0,40}?thuê\s+mua(?:\s+(?:nhà\s+ở|căn\s+hộ|công\s+trình))?|lease[\s-]?purchase\s+(?:contract|agreement|apartment|housing))/iu;
  const SALE_OR_LEASE_PURCHASE_RECITAL_RE =
    /(?:bán\s*,\s*(?:cho\s+)?thuê\s+mua|sale\s*(?:\/|or)\s*lease[\s-]?purchase|^\s*căn\s+cứ)/iu;
  const isLeasePurchase = normalizedLines.some((line, idx) => {
    const isTitleOrSubject =
      idx < 5 ||
      /^#{1,4}\s/.test(line) ||
      /(?:hợp\s+đồng\s+thuê\s+mua|đối\s+tượng|loại\s+hợp\s+đồng|lease[\s-]?purchase\s+(?:contract|agreement))/iu.test(
        line
      );
    return (
      isTitleOrSubject &&
      !SALE_OR_LEASE_PURCHASE_RECITAL_RE.test(line) &&
      LEASE_PURCHASE_TITLE_OR_SUBJECT_RE.test(line)
    );
  });

  const isDepositOnlyDoc = normalizedLines.some(
    (line, idx) =>
      (idx < 5 || /^#{1,4}\s/.test(line)) &&
      /(?:hợp\s+đồng\s+đặt\s+cọc|thỏa\s+thuận\s+đặt\s+cọc|deposit\s+(?:agreement|contract))/iu.test(
        line
      )
  );

  // Extract unit/contract sale price in VND (excluding project investment totals & installment/deposit segments; conflicting prices become ambiguous)
  const CONTRACT_PRICE_LINE_RE =
    /(?:giá\s+bán|giá\s+mua\s+bán|giá\s+thuê\s+mua|tổng\s+giá\s+trị\s+hợp\s+đồng|giá\s+trị\s+hợp\s+đồng|sale\s+price|contract\s+(?:price|value))/iu;
  const PROJECT_INVESTMENT_EXCLUDE_RE =
    /(?:(?:tổng\s+)?(?:mức|giá\s+trị|vốn)\s+đầu\s+tư|đầu\s+tư\s+dự\s+án|quy\s+mô\s+dự\s+án|project\s+investment)/iu;
  const INSTALLMENT_OR_DEPOSIT_SEG_RE =
    /(?:đặt\s+cọc|(?:đợt|lần)\s*\d|lần\s+đầu|\binstallment\b|\bdeposit\b)/iu;
  let contractPriceVnd = null;
  let contractPriceAmbiguous = false;
  for (const line of normalizedLines) {
    for (const seg of line.split(/;+|\.(?!\d)|(?<!\d)\.|,\s+/u)) {
      if (PROJECT_INVESTMENT_EXCLUDE_RE.test(seg)) continue;
      if (seg.includes("%")) continue;
      const priceAnchorMatch = CONTRACT_PRICE_LINE_RE.exec(seg);
      if (!priceAnchorMatch) continue;
      // If a deposit phrase precedes "trên giá bán ...", parse only the price suffix; skip installment segments
      if (/(?:(?:đợt|lần)\s*\d|lần\s+đầu|\binstallment\b)/iu.test(seg)) continue;
      const priceSub = /(?:đặt\s+cọc|\bdeposit\b)/iu.test(seg)
        ? seg.slice(priceAnchorMatch.index)
        : seg;
      const parsed = parseVndAmountsWithAmbiguity(priceSub);
      if (parsed.ambiguous) {
        contractPriceAmbiguous = true;
      } else if (parsed.maxVal !== null && parsed.maxVal > 0) {
        if (contractPriceVnd === null) {
          contractPriceVnd = parsed.maxVal;
        } else if (contractPriceVnd !== parsed.maxVal) {
          contractPriceAmbiguous = true;
        }
      }
    }
  }

  // Per-clause percentage regexes (both `anchor ... %` and `% ... anchor` orders; never cross `%`)
  const DEPOSIT_CLAUSE_RE =
    /(?<!sau\s+khi\s+)(?:tiền\s+đặt\s+cọc|đặt\s+cọc|deposit)[^.%\n]{0,70}?(?<!\d)(\d{1,3}(?:[.,]\d{1,2})?)\s*%|(?<!\d)(\d{1,3}(?:[.,]\d{1,2})?)\s*%[^.%\n]{0,70}?(?:làm\s+|cho\s+|để\s+|as\s+|for\s+)?(?:tiền\s+đặt\s+cọc|đặt\s+cọc|deposit)/giu;
  const OTHER_STAGE_IN_GAP_RE =
    /(?:(?:đợt|lần)\s*\d|lần\s+đầu|bàn\s+giao|giấy\s+chứng\s+nhận|sổ\s+hồng|sổ\s+đỏ|initial|first\s+(?:installment|payment)|handover|lurc|pink\s+book)/iu;
  const INITIAL_PAYMENT_CLAUSE_RE =
    /(?:thanh\s+toán\s+(?:(?:đợt|lần|installment)\s*1(?!\d)|lần\s+đầu)|(?:đợt|lần|installment)\s*1(?!\d)|lần\s+đầu|initial\s+(?:installment|payment)|first\s+(?:installment|payment))[^.%\n]{0,80}?(?<!\d)(\d{1,3}(?:[.,]\d{1,2})?)\s*%|(?<!\d)(\d{1,3}(?:[.,]\d{1,2})?)\s*%[^.%\n]{0,70}?(?:trong\s+|cho\s+|tại\s+|ở\s+|for\s+|in\s+)?(?:(?:đợt|lần|installment)\s*1(?!\d)|lần\s+đầu|initial\s+(?:installment|payment)|first\s+(?:installment|payment))/giu;
  const INSTALLMENT_RANGE_RE =
    /(?:đợt|lần|installment)\s*(\d{1,2})\s*(?:đến|tới|-|–|to)\s*(?:(?:đợt|lần|installment)\s*)?(\d{1,2})(?!\d)[^.%\n]{0,60}?(?<!\d)(\d{1,3}(?:[.,]\d{1,2})?)\s*%/giu;
  const INSTALLMENT_LIST_RE =
    /(?:đợt|lần|installment)\s*((?:\d{1,2}\s*,\s*)+\d{1,2})(?!\d)[^.%\n]{0,60}?(?<!\d)(\d{1,3}(?:[.,]\d{1,2})?)\s*%/giu;
  const PER_INSTALLMENT_MODIFIER_RE =
    /(?:mỗi\s+(?:đợt|lần)|từng\s+(?:đợt|lần)|\beach\b|\bper\s+installment\b)/iu;
  const NUMBERED_INSTALLMENT_RE =
    /(?:đợt|lần|installment)\s*(\d{1,2})(?!\d)[^.%\n]{0,70}?(?<!\d)(\d{1,3}(?:[.,]\d{1,2})?)\s*%|(?<!\d)(\d{1,3}(?:[.,]\d{1,2})?)\s*%[^.%\n]{0,50}?(?:trong\s+|cho\s+|tại\s+|ở\s+)?(?:đợt|lần|installment)\s*(\d{1,2})(?!\d)/giu;
  const SINGLE_INSTALLMENT_PREFIX_RE =
    /(?:(?:^|[\s:;(\-])(?:đợt|lần|installment)\s*\d{1,2}(?!\d)|lần\s+đầu|(?:initial|first)\s+(?:installment|payment))/iu;
  const CUMULATIVE_WORDING_RE =
    /(?:tổng(?:\s+số)?|lũy\s+kế|không\s+(?:vượt\s+)?quá|tối\s+đa|thanh\s+toán\s+đủ|thu\s+đủ|\bcumulative\b|\btotal\b|\bup\s+to\b|\bnot\s+exceed(?:ing)?\b|\bmaximum\b)/iu;
  const AT_OR_POST_HANDOVER_RE =
    /(?:(?<!trước\s+)khi(?![^.,;%\n]{0,35}?(?<![\p{L}\p{N}])(?:chưa|không)(?![\p{L}\p{N}]))[^.,;%\n]{0,45}?(?:(?:nhận|được|cấp)\s+)?(?:bàn\s+giao|giấy\s+chứng\s+nhận|sổ\s+hồng|sổ\s+đỏ)|tại\s+thời\s+điểm\s+bàn\s+giao|sau\s+(?:khi\s+|ngày\s+|thời\s+điểm\s+)?[^.,;%\n]{0,35}?bàn\s+giao|(?:kể\s+)?từ\s+(?:ngày|thời\s+điểm)[^.,;%\n]{0,45}?bàn\s+giao|trước\s+khi[^.,;%\n]{0,70}?(?:giấy\s+chứng\s+nhận|sổ\s+hồng|sổ\s+đỏ)|khi[^.,;%\n]{0,35}?(?<![\p{L}\p{N}])chưa(?![\p{L}\p{N}])[^.,;%\n]{0,35}?(?:giấy\s+chứng\s+nhận|sổ\s+hồng|sổ\s+đỏ)|upon\s+(?:handover|lurc|pink\s+book)|after\s+handover)/iu;
  const AT_OR_POST_LURC_RE =
    /(?:(?<!trước\s+)khi(?![^.,;%\n]{0,35}?(?<![\p{L}\p{N}])(?:chưa|không)(?![\p{L}\p{N}]))[^.,;%\n]{0,45}?(?:(?:nhận|được|cấp)\s+)?(?:giấy\s+chứng\s+nhận|sổ\s+hồng|sổ\s+đỏ)|tại\s+thời\s+điểm[^.,;%\n]{0,30}?(?:cấp|nhận)\s+(?:giấy\s+chứng\s+nhận|sổ\s+hồng|sổ\s+đỏ)|sau\s+(?:khi\s+|ngày\s+|thời\s+điểm\s+)?[^.,;%\n]{0,35}?(?:giấy\s+chứng\s+nhận|sổ\s+hồng|sổ\s+đỏ)|(?:kể\s+)?từ\s+(?:ngày|thời\s+điểm)[^.,;%\n]{0,45}?(?:giấy\s+chứng\s+nhận|sổ\s+hồng|sổ\s+đỏ)|upon\s+(?:issuance\s+of\s+)?(?:the\s+)?(?:lurc|pink\s+book|certificate)|after\s+(?:lurc|pink\s+book))/iu;
  const INCLUDING_DEPOSIT_RE =
    /(?:(?:đã\s+)?(?:bao\s+gồm|gồm|trừ|khấu\s+trừ)\s+(?:cả\s+)?(?:(?:số|khoản)\s+)?(?:tiền\s+)?đặt\s+cọc|includ(?:ing|es)\s+(?:the\s+)?(?:deposit\s+amount|deposit)|deduct(?:ing|ed)?\s+(?:the\s+)?(?:deposit\s+amount|deposit))/iu;
  const EXCLUDING_DEPOSIT_RE =
    /(?:(?:chưa|không)\s+(?:bao\s+gồm|gồm)\s+(?:cả\s+)?(?:(?:số|khoản)\s+)?(?:tiền\s+)?đặt\s+cọc|exclud(?:ing|es)\s+(?:the\s+)?(?:deposit\s+amount|deposit)|in\s+addition\s+to\s+(?:the\s+)?(?:deposit\s+amount|deposit))/iu;
  const PREHANDOVER_CLAUSE_RE =
    /(?:trước\s+(?:(?:khi|thời\s+điểm|ngày)\s+)?bàn\s+giao|prior\s+to\s+handover|before\s+handover)[^.%\n]{0,70}?(?<!\d)(\d{1,3}(?:[.,]\d{1,2})?)\s*%|(?<!\d)(\d{1,3}(?:[.,]\d{1,2})?)\s*%[^.%\n]{0,70}?(?:trước\s+(?:(?:khi|thời\s+điểm|ngày)\s+)?bàn\s+giao|prior\s+to\s+handover|before\s+handover)/giu;
  const LURC_ANCHOR =
    "(?:(?:trước\\s+khi[^.,;%\\n]{0,70}?|khi[^.,;%\\n]{0,35}?(?<![\\p{L}\\p{N}])chưa(?![\\p{L}\\p{N}])[^.,;%\\n]{0,35}?)(?:(?:được\\s+)?(?:cấp|nhận)\\s+)?(?:giấy\\s+chứng\\s+nhận|sổ\\s+hồng|sổ\\s+đỏ)|(?:prior\\s+to|before)[^.,;%\\n]{0,50}?(?:lurc|pink\\s+book|certificate(?:\\s+of\\s+land\\s+use)?(?:\\s+issuance)?))";
  const PRE_LURC_CLAUSE_RE = new RegExp(
    `${LURC_ANCHOR}[^.%\\n]{0,75}?(?<!\\d)(\\d{1,3}(?:[.,]\\d{1,2})?)\\s*%|(?<!\\d)(\\d{1,3}(?:[.,]\\d{1,2})?)\\s*%[^.%\\n]{0,75}?${LURC_ANCHOR}`,
    "giu"
  );

  // Supports BOTH orders ("đặt cọc ... trước khi đủ điều kiện" AND "trước khi đủ điều kiện ... đặt cọc"), evaluated on full sentences
  const PRE_ELIGIBILITY_DEPOSIT_RE =
    /(?:đặt\s+cọc[^.;\n]{0,80}?trước\s+khi[^.;\n]{0,50}?(?:đủ\s+điều\s+kiện|thông\s+báo\s+đủ\s+điều\s+kiện)|trước\s+khi[^.;\n]{0,50}?(?:đủ\s+điều\s+kiện|thông\s+báo\s+đủ\s+điều\s+kiện)[^.;\n]{0,70}?đặt\s+cọc|giữ\s+chỗ\s+không\s+hoàn\s+lại\s+trước\s+khi\s+đủ\s+điều\s+kiện|deposit\s+(?:collected\s+)?(?:prior\s+to|before)\s+(?:sales\s+)?eligibility|(?:prior\s+to|before)\s+(?:sales\s+)?eligibility[^.;\n]{0,60}?deposit)/giu;

  const ELIGIBILITY_POSITIVE_RE =
    /(?:(?<!(?:chưa|không)\s+)(?:đã\s+có|kèm\s+theo|được\s+cấp|căn\s+cứ)(?:(?!(?<![\p{L}\p{N}])(?:chưa|không|nhưng|song|mà)(?![\p{L}\p{N}]))[^.\n]){0,50}?(?:văn\s+bản\s+)?(?:thông\s+báo\s+)?đủ\s+điều\s+kiện|(?:dự\s+án|nhà\s+ở)\s+đã\s+đủ\s+điều\s+kiện\s+(?:đưa\s+vào\s+kinh\s+doanh|bán|mở\s+bán)|sales\s+eligibility\s+notice\s+(?:issued|obtained|attached))/iu;
  const ELIGIBILITY_MISSING_EXPLICIT_RE =
    /(?:(?:(?:chưa|không)\s+(?:có|được\s+cấp|nhận\s+được)|thiếu)\s+(?:văn\s+bản\s+)?(?:thông\s+báo\s+)?đủ\s+điều\s+kiện|(?:chưa|không)\s+đủ\s+điều\s+kiện\s+(?:đưa\s+vào\s+kinh\s+doanh|bán|mở\s+bán|kinh\s+doanh)|without\s+(?:a\s+)?sales\s+eligibility\s+notice|not\s+(?:yet\s+)?eligible\s+for\s+sale)/iu;
  const BANK_GUARANTEE_POSITIVE_RE =
    /(?:(?<!(?:chưa|không)\s+)(?:(?:đã\s+)?được\s+ngân\s+hàng[^.\n]{0,45}?bảo\s+lãnh|chấp\s+thuận\s+cấp\s+bảo\s+lãnh|thư\s+bảo\s+lãnh\s+ngân\s+hàng|cung\s+cấp\s+(?:quyền\s+)?lựa\s+chọn[^.\n]{0,45}?bảo\s+lãnh)|bank\s+guarantee\s+(?:approval|letter|offered|option))/iu;

  const CASH_PAYMENT_RE =
    /(?:(?:thanh\s+toán|nộp|thu|trả|chi\s+trả|đặt\s+cọc|nhận|giao)[^.,;\n]{0,80}?(?:bằng\s+)?tiền\s+mặt|(?:phương\s+thức|hình\s+thức)\s+thanh\s+toán[^.;\n]{0,80}?tiền\s+mặt|tiền\s+mặt\s+(?:được\s+chấp\s+nhận|là\s+phương\s+thức|có\s+thể\s+được\s+(?:dùng|sử\s+dụng))|(?:dùng|sử\s+dụng)\s+tiền\s+mặt[^.,;\n]{0,60}?(?:để\s+)?(?:thanh\s+toán|đặt\s+cọc|chi\s+trả|trả)|pay(?:ment|able|s)?[^.,;\n]{0,60}?(?:in|by)\s+cash|\bpayment\s+methods?[^.;\n]{0,60}?\bcash\b|\bcash\s+is\s+accepted\b|\bcash\s+payment\b)/iu;
  // Stop negated span at Unicode-bounded contrastive/mandatory words ("mà", "nhưng", "phí", "phải", "chỉ", "và", "đối với", "chuyển khoản"),
  // while permitting chained payment verbs like "không được thanh toán, đặt cọc bằng tiền mặt".
  const CASH_NEGATED_SPAN_RE =
    /(?:(?:thanh\s+toán\s+)?không\s+(?:bằng\s+)?tiền\s+mặt|tiền\s+mặt\s+không\s+(?:được\s+)?chấp\s+nhận|(?:(?:không\s+(?:được\s+(?:phép\s+)?)?(?:chấp\s+nhận|áp\s+dụng|cho\s+phép|thanh\s+toán|nộp|thu|trả|chi\s+trả|đặt\s+cọc|nhận|giao|dùng|sử\s+dụng)|(?:nghiêm\s+cấm|cấm)(?:\s+(?:hành\s+vi\s+)?(?:thanh\s+toán|nộp|thu|trả|chi\s+trả|đặt\s+cọc|nhận|giao|dùng|sử\s+dụng))?)(?:\s*(?:,|hoặc|và)\s*(?:thanh\s+toán|nộp|thu|trả|chi\s+trả|đặt\s+cọc|nhận|giao|dùng|sử\s+dụng)){0,4})(?:(?!(?<![\p{L}\p{N}])(?:mà|nhưng|song|hoặc|phí|phải|chỉ|và|but|however|instead|fee|must|shall|only|and)(?![\p{L}\p{N}])|chuyển\s+khoản|đối\s+với)[^.,;\n]){0,75}?(?:bằng\s+)?tiền\s+mặt|non[\s-]?cash(?:\s+payment)?|cashless(?:\s+payment)?|no\s+cash\s+payment|\bcash\s+is\s+not\s+accepted\b|(?:must|shall|will|may)\s+not\s+(?:pay|be\s+(?:made|paid|settled|accepted))(?:(?!(?<![\p{L}\p{N}])(?:but|however|instead|fee|must|shall|only|and)(?![\p{L}\p{N}]))[^.,;\n]){0,50}?(?:in|by)\s+cash)/giu;

  const NO_BANK_GUARANTEE_RE =
    /(?:miễn\s+nghĩa\s+vụ\s+bảo\s+lãnh\s+ngân\s+hàng\s+của\s+chủ\s+đầu\s+tư|không\s+có\s+bảo\s+lãnh\s+ngân\s+hàng|(?:chưa|không)\s+được\s+ngân\s+hàng[^.,;\n]{0,45}?bảo\s+lãnh|(?:chưa|không)\s+có\s+(?:văn\s+bản\s+)?chấp\s+thuận\s+cấp\s+bảo\s+lãnh|chủ\s+đầu\s+tư\s+(?:không|chưa)\s+(?:cấp|cung\s+cấp|thực\s+hiện)\s+bảo\s+lãnh\s+ngân\s+hàng|no\s+bank\s+guarantee\s+(?:is\s+)?(?:provided|offered)|developer\s+waives\s+bank\s+guarantee)/giu;

  const DUAL_PRICE_RE =
    /(?:hợp\s+đồng\s+hai\s+giá|ghi\s+giá\s+thấp\s+hơn\s+(?:giá\s+)?(?:giao\s+dịch\s+)?thực\s+tế|kê\s+khai\s+giá\s+thấp\s+hơn\s+thực\s+tế|dual[\s-]?price\s+contract|under[\s-]?declare\s+(?:the\s+)?contract\s+price)/giu;

  // Local preceding negation checkers (applied ONLY to text directly preceding the matched phrase in the same clause)
  const PRECEDING_STRICT_PROHIBITION_RE =
    /(?:nghiêm\s+cấm|cấm\s+(?:hành\s+vi\s+)?|strictly\s+prohibited|prohibited\s+from)[^.,;\n]{0,30}$/iu;
  const PRECEDING_CLAUSE_NEGATION_RE =
    /(?:nghiêm\s+cấm|cấm\s+(?:hành\s+vi\s+)?|không\s+(?:được(?:\s+phép)?|chấp\s+nhận|thu|nhận|yêu\s+cầu|ghi|kê\s+khai|lập|ký|áp\s+dụng|thỏa\s+thuận|miễn)|must\s+not|shall\s+not|may\s+not|prohibited\s+from|strictly\s+prohibited)[^.,;\n]{0,45}$/iu;
  const CONDITIONAL_OR_PROTECTIVE_PREFIX_RE =
    /(?:không\s+được|nghiêm\s+cấm|cấm|chỉ\s+(?:được\s+)?(?:thu|ký)[^.,;\n]{0,45}?(?:sau\s+khi|khi)|(?<![\p{L}\p{N}])(?:khi|nếu|trong\s+trường\s+hợp)(?![\p{L}\p{N}]))[^.,;\n]{0,55}$/iu;
  const FUTURE_CONDITION_PREFIX_RE =
    /(?:sau\s+khi|trước\s+khi|(?<![\p{L}\p{N}])(?:khi|nếu)(?![\p{L}\p{N}]))[^.,;\n]{0,35}$/iu;
  const INTERNAL_PRE_ELIG_NEGATION_RE =
    /(?:không\s+(?:được\s+)?(?:thu|nhận|yêu\s+cầu|chấp\s+nhận|phép)|nghiêm\s+cấm|cấm|must\s+not|shall\s+not|not\s+be\s+collected|prohibited)/iu;

  const hasPrecedingNegation = (clause, matchIndex, strictOnly = false) => {
    const prefix = clause.slice(Math.max(0, matchIndex - 55), matchIndex);
    return strictOnly
      ? PRECEDING_STRICT_PROHIBITION_RE.test(prefix)
      : PRECEDING_CLAUSE_NEGATION_RE.test(prefix);
  };

  const DEPOSIT_ANCHOR_RE = /(?<!sau\s+khi\s+)(?:tiền\s+đặt\s+cọc|đặt\s+cọc|deposit)/iu;

  // Extract VND deposit amount strictly from the deposit-bound sentence/clause (never sibling price or penalty clauses)
  const extractVndDepositFromUnmaskedLine = (lineNorm) => {
    const rawSegs = lineNorm.split(/;+|\.(?!\d)|(?<!\d)\.|,\s+/u);
    let foundAmount = null;
    let foundAmbiguous = false;
    for (const seg of rawSegs) {
      const cleanedSeg = maskDepositModifierSpans(seg);
      const anchorMatch = DEPOSIT_ANCHOR_RE.exec(cleanedSeg);
      if (!anchorMatch) continue;
      if (OTHER_STAGE_IN_GAP_RE.test(cleanedSeg)) continue;
      if (PENALTY_OR_INTEREST_CONTEXT_RE.test(cleanedSeg)) continue;
      if (DEPOSIT_REFUND_OR_FORFEIT_RE.test(cleanedSeg)) continue;
      if (TEMPORAL_DEPOSIT_REF_RE.test(cleanedSeg)) continue;
      if (hasPrecedingNegation(cleanedSeg, anchorMatch.index, true)) continue;
      if (cleanedSeg.includes("%")) continue;

      // Bound the deposit substring so an inline "trên giá bán 3.800.000.000 đồng" never leaks into the deposit amount
      let depositSub = cleanedSeg;
      const priceMatch = CONTRACT_PRICE_LINE_RE.exec(cleanedSeg);
      if (priceMatch) {
        depositSub =
          priceMatch.index > anchorMatch.index
            ? cleanedSeg.slice(0, priceMatch.index)
            : cleanedSeg.slice(anchorMatch.index);
      }
      const parsed = parseVndAmountsWithAmbiguity(depositSub);
      if (parsed.ambiguous) {
        foundAmbiguous = true;
      } else if (parsed.maxVal !== null && parsed.maxVal > 0) {
        foundAmount = foundAmount === null ? parsed.maxVal : Math.max(foundAmount, parsed.maxVal);
      }
    }
    return { amount: foundAmount, ambiguous: foundAmbiguous };
  };

  // Pre-scan deposit percentage (including reverse order & clause-scoped VND-derived deposit %)
  let detectedDepositPct = 0;
  if (isOffPlanContext) {
    for (const norm of normalizedLines) {
      if (!norm) continue;
      const clauses = splitIntoClauses(normalizeCompoundLurcPhrase(maskGroupedAmounts(norm)));
      let foundPctOnLine = false;
      for (const clause of clauses) {
        const depCandidate = maskDepositModifierSpans(clause);
        DEPOSIT_CLAUSE_RE.lastIndex = 0;
        let depMatch;
        while ((depMatch = DEPOSIT_CLAUSE_RE.exec(depCandidate)) !== null) {
          if (hasPrecedingNegation(depCandidate, depMatch.index, true)) continue;
          if (isPenaltyOrInterestMatch(depCandidate, depMatch.index, depMatch.index + depMatch[0].length)) continue;
          if (DEPOSIT_REFUND_OR_FORFEIT_RE.test(depCandidate.slice(0, depMatch.index + depMatch[0].length))) continue;
          if (TEMPORAL_DEPOSIT_REF_RE.test(depCandidate)) continue;
          if (OTHER_STAGE_IN_GAP_RE.test(depMatch[0])) continue;
          if (depMatch[2] && OTHER_STAGE_IN_GAP_RE.test(depCandidate.slice(0, depMatch.index))) continue;
          const pctStr = depMatch[1] || depMatch[2];
          const pct = Number(pctStr.replace(",", "."));
          if (Number.isFinite(pct) && pct <= 100) {
            detectedDepositPct = Math.max(detectedDepositPct, pct);
            foundPctOnLine = true;
          }
        }
      }
      if (!foundPctOnLine && contractPriceVnd && !contractPriceAmbiguous) {
        const depVndInfo = extractVndDepositFromUnmaskedLine(norm);
        if (
          !depVndInfo.ambiguous &&
          depVndInfo.amount !== null &&
          depVndInfo.amount > 0 &&
          depVndInfo.amount <= contractPriceVnd
        ) {
          detectedDepositPct = Math.max(
            detectedDepositPct,
            (depVndInfo.amount * 100) / contractPriceVnd
          );
        }
      }
    }
  }

  let hasEvaluatedDepositCap = false;
  let hasEvaluatedInitialCap = false;
  let hasEvaluatedPreHandoverCap = false;
  let hasEvaluatedPreLurcCap = false;
  let hasPreHandoverCapFinding = false;
  let hasPreLurcCapFinding = false;
  let maxObservedPreHandoverPct = 0;
  let hasUnresolvedVndOnlyOffPlanClause = false;
  let hasSalesEligibilityEvidence = false;
  let hasExplicitMissingEligibility = false;
  let hasBankGuaranteeEvidence = false;
  let hasExplicitMissingBankGuarantee = false;
  let installment1ExcludesDeposit = false;
  let hasInitialDepositInclusionClarity = false;
  let maxObservedInitialPct = 0;
  let hasUnresolvedInstallmentRange = false;
  let hasUnresolvedPreLurcInstallment = false;
  let hasAtOrPostHandoverPreLurcInstallment = false;
  let postLurcRetainedPct = 0;
  let unnumberedPreLurcSum = 0;
  let unnumberedPreLurcLast = null;
  const preHandoverInstallments = new Map(); // installmentNum -> { pct, line, excerpt }
  const preLurcInstallments = new Map(); // installmentNum -> { pct, line, excerpt }
  const GENERIC_PCT_RE = /(?<!\d)(\d{1,3}(?:[.,]\d{1,2})?)\s*%/gu;

  for (let i = 0; i < logicalEntries.length; i += 1) {
    const entry = logicalEntries[i];
    const lineNum = entry.lineNum;
    const excerpt = entry.raw.slice(0, 320);
    const norm = entry.norm;
    if (!norm) continue;
    const pctNorm = normalizeCompoundLurcPhrase(maskGroupedAmounts(norm));

    // Track positive/negative Art. 24 sales eligibility notice & Art. 26 bank guarantee evidence (clause-scoped)
    if (isOffPlanContext) {
      const eligMissingMatch = ELIGIBILITY_MISSING_EXPLICIT_RE.exec(norm);
      if (eligMissingMatch) {
        const prefixBeforeMissing = norm.slice(Math.max(0, eligMissingMatch.index - 65), eligMissingMatch.index);
        if (!CONDITIONAL_OR_PROTECTIVE_PREFIX_RE.test(prefixBeforeMissing)) {
          hasExplicitMissingEligibility = true;
          findings.push({
            source: "clause",
            ruleId: "re-offplan-eligibility-notice-missing",
            category: "offplan_eligibility",
            severity: "critical",
            line: lineNum,
            excerpt,
            statutoryRefs: postTripleLaw
              ? ["29/2023/QH15 (Điều 24 Khoản 4)"]
              : ["66/2014/QH13 (Điều 55 Khoản 2)"],
            title: {
              en: "Contract states project lacks provincial housing authority sales eligibility notice",
              vi: "Hợp đồng ghi nhận dự án chưa có văn bản thông báo đủ điều kiện mở bán của Sở Xây dựng",
            },
            riskSummary: {
              en: "Art. 24(4) Law 29/2023/QH15 requires a written sales eligibility notice from the provincial housing authority before selling or lease-purchasing off-plan housing.",
              vi: "Khoản 4 Điều 24 Luật 29/2023/QH15 bắt buộc phải có văn bản thông báo đủ điều kiện bán, cho thuê mua của Sở Xây dựng trước khi ký hợp đồng.",
            },
            remediation: {
              en: "Obtain the provincial housing authority's written sales eligibility notice prior to signing.",
              vi: "Hoàn tất thủ tục xin văn bản thông báo đủ điều kiện của Sở Xây dựng trước khi ký kết hợp đồng.",
            },
          });
        }
      } else {
        const eligPosMatch = ELIGIBILITY_POSITIVE_RE.exec(norm);
        if (eligPosMatch) {
          const prefixBeforePos = norm.slice(Math.max(0, eligPosMatch.index - 40), eligPosMatch.index);
          const explicitlyAlreadyIssued = /đã\s+(?:có|được\s+cấp|đủ\s+điều\s+kiện)/iu.test(eligPosMatch[0]);
          if (explicitlyAlreadyIssued || !FUTURE_CONDITION_PREFIX_RE.test(prefixBeforePos)) {
            hasSalesEligibilityEvidence = true;
          }
        }
      }

      if (BANK_GUARANTEE_POSITIVE_RE.test(norm) && !NO_BANK_GUARANTEE_RE.test(norm)) {
        hasBankGuaranteeEvidence = true;
      }
      NO_BANK_GUARANTEE_RE.lastIndex = 0;
    }

    // 1. Pre-eligibility deposit collection (sentence-level BEFORE comma split, supporting both word orders)
    const sentences = pctNorm.split(/;+|\.(?!\d)|(?<!\d)\./);
    for (const sent of sentences) {
      PRE_ELIGIBILITY_DEPOSIT_RE.lastIndex = 0;
      let preEligMatch;
      while ((preEligMatch = PRE_ELIGIBILITY_DEPOSIT_RE.exec(sent)) !== null) {
        if (hasPrecedingNegation(sent, preEligMatch.index, false)) continue;
        // Check internal negation between the two anchors (works for both orders!)
        if (INTERNAL_PRE_ELIG_NEGATION_RE.test(preEligMatch[0])) continue;
        findings.push({
          source: "clause",
          ruleId: "re-offplan-deposit-before-eligibility",
          category: "offplan_payment_caps",
          severity: postTripleLaw ? "critical" : "medium",
          line: lineNum,
          excerpt,
          statutoryRefs: ["29/2023/QH15 (Điều 23 Khoản 5, Điều 24)"],
          title: {
            en: "Off-plan deposit collected prior to meeting statutory sales eligibility conditions",
            vi: "Thu tiền đặt cọc nhà ở hình thành trong tương lai trước khi dự án đủ điều kiện đưa vào kinh doanh",
          },
          riskSummary: {
            en: postTripleLaw
              ? "Under Art. 23(5) Law 29/2023/QH15 (effective 2024-08-01), project developers may only collect a deposit after housing/construction works satisfy all Art. 24 conditions for putting into business."
              : "Transition advisory: from 2024-08-01, Art. 23(5) Law 29/2023/QH15 prohibits collecting off-plan deposits before the project meets Art. 24 eligibility conditions.",
            vi: postTripleLaw
              ? "Theo Khoản 5 Điều 23 Luật 29/2023/QH15 (hiệu lực từ 01/08/2024), chủ đầu tư dự án bất động sản chỉ được thu tiền đặt cọc khi nhà ở, công trình xây dựng đã có đủ các điều kiện đưa vào kinh doanh theo Điều 24."
              : "Cảnh báo chuyển tiếp: từ 01/08/2024, Khoản 5 Điều 23 Luật 29/2023/QH15 cấm thu tiền đặt cọc trước khi dự án đủ điều kiện đưa vào kinh doanh.",
          },
          remediation: {
            en: "Remove pre-eligibility deposit collection and obtain written provincial housing authority eligibility notice under Art. 24(4) before collecting any deposit.",
            vi: "Loại bỏ điều khoản thu cọc trước khi đủ điều kiện; chỉ thu cọc sau khi dự án có văn bản thông báo đủ điều kiện bán nhà ở hình thành trong tương lai của Sở Xây dựng.",
          },
        });
      }
    }

    const clauses = splitIntoClauses(pctNorm);

    for (const clause of clauses) {
      const depositClause = maskDepositModifierSpans(clause);

      // 2. Off-plan payment caps & bank guarantee (Law 29/2023/QH15)
      if (isOffPlanContext) {
        // 2a. Off-plan deposit cap <= 5% (Art. 23(5))
        DEPOSIT_CLAUSE_RE.lastIndex = 0;
        let depMatch;
        while ((depMatch = DEPOSIT_CLAUSE_RE.exec(depositClause)) !== null) {
          if (hasPrecedingNegation(depositClause, depMatch.index, true)) continue;
          if (isPenaltyOrInterestMatch(depositClause, depMatch.index, depMatch.index + depMatch[0].length)) continue;
          if (DEPOSIT_REFUND_OR_FORFEIT_RE.test(depositClause.slice(0, depMatch.index + depMatch[0].length))) continue;
          if (TEMPORAL_DEPOSIT_REF_RE.test(depositClause)) continue;
          if (OTHER_STAGE_IN_GAP_RE.test(depMatch[0])) continue;
          if (depMatch[2] && OTHER_STAGE_IN_GAP_RE.test(depositClause.slice(0, depMatch.index))) continue;
          const pctStr = depMatch[1] || depMatch[2];
          const pct = Number(pctStr.replace(",", "."));
          if (Number.isFinite(pct) && pct <= 100) {
            hasEvaluatedDepositCap = true;
            if (pct > OFFPLAN_DEPOSIT_CAP_PERCENT) {
              findings.push({
                source: "clause",
                ruleId: postTripleLaw ? "re-offplan-deposit-cap" : "re-offplan-deposit-cap-transition",
                category: "offplan_payment_caps",
                severity: postTripleLaw ? "critical" : "medium",
                line: lineNum,
                excerpt,
                statutoryRefs: ["29/2023/QH15 (Điều 23 Khoản 5)"],
                title: {
                  en: `Off-plan housing deposit (${pct}%) exceeds statutory 5% ceiling`,
                  vi: `Tiền đặt cọc nhà ở hình thành trong tương lai (${pct}%) vượt trần luật định 5%`,
                },
                riskSummary: {
                  en: postTripleLaw
                    ? `Art. 23(5) Law 29/2023/QH15 (effective 2024-08-01) caps developer off-plan deposits at <= ${OFFPLAN_DEPOSIT_CAP_PERCENT}% of the sale/lease-purchase price.`
                    : `Transition advisory: from 2024-08-01, Art. 23(5) Law 29/2023/QH15 caps off-plan deposits at <= ${OFFPLAN_DEPOSIT_CAP_PERCENT}%.`,
                  vi: postTripleLaw
                    ? `Khoản 5 Điều 23 Luật Kinh doanh bất động sản 29/2023/QH15 (hiệu lực từ 01/08/2024) giới hạn tiền đặt cọc không quá ${OFFPLAN_DEPOSIT_CAP_PERCENT}% giá bán, cho thuê mua.`
                    : `Cảnh báo chuyển tiếp: từ 01/08/2024, Khoản 5 Điều 23 Luật 29/2023/QH15 giới hạn tiền đặt cọc tối đa ${OFFPLAN_DEPOSIT_CAP_PERCENT}%.`,
                },
                remediation: {
                  en: `Reduce contract deposit percentage to <= ${OFFPLAN_DEPOSIT_CAP_PERCENT}% of the sale price.`,
                  vi: `Điều chỉnh mức đặt cọc xuống không quá ${OFFPLAN_DEPOSIT_CAP_PERCENT}% giá bán căn hộ/nhà ở.`,
                },
              });
            }
          }
        }

        // 2a-vnd. Deposit stated only in VND (handled once per line from the unmasked deposit clause)
        // (see line-level check right after the clause loop below)

        // 2b. Initial installment <= 30% including deposit (Art. 25(1))
        INITIAL_PAYMENT_CLAUSE_RE.lastIndex = 0;
        let initMatch;
        while ((initMatch = INITIAL_PAYMENT_CLAUSE_RE.exec(clause)) !== null) {
          if (hasPrecedingNegation(clause, initMatch.index, true)) continue;
          if (isPenaltyOrInterestMatch(clause, initMatch.index, initMatch.index + initMatch[0].length)) continue;
          const pctStr = initMatch[1] || initMatch[2];
          const rawInitPct = Number(pctStr.replace(",", "."));
          if (Number.isFinite(rawInitPct) && rawInitPct <= 100) {
            hasEvaluatedInitialCap = true;
            maxObservedInitialPct = Math.max(maxObservedInitialPct, rawInitPct);
            const excludesDeposit = EXCLUDING_DEPOSIT_RE.test(clause);
            const includesDepositExplicitly = INCLUDING_DEPOSIT_RE.test(clause);
            if (excludesDeposit) {
              installment1ExcludesDeposit = true;
              hasInitialDepositInclusionClarity = true;
            } else if (includesDepositExplicitly) {
              hasInitialDepositInclusionClarity = true;
            }
            if (!/lũy\s+kế|cumulative/iu.test(clause)) {
              if (!AT_OR_POST_HANDOVER_RE.test(clause) && !preHandoverInstallments.has(1)) {
                preHandoverInstallments.set(1, { pct: rawInitPct, line: lineNum, excerpt });
              }
              if (!AT_OR_POST_LURC_RE.test(clause) && !preLurcInstallments.has(1)) {
                preLurcInstallments.set(1, { pct: rawInitPct, line: lineNum, excerpt });
              }
            }
            const effectiveInitPct = excludesDeposit ? rawInitPct + detectedDepositPct : rawInitPct;
            if (effectiveInitPct > OFFPLAN_INITIAL_PAYMENT_CAP_PERCENT) {
              findings.push({
                source: "clause",
                ruleId: "re-offplan-initial-payment-cap",
                category: "offplan_payment_caps",
                severity:
                  postTripleLaw || rawInitPct > OFFPLAN_INITIAL_PAYMENT_CAP_PERCENT
                    ? "critical"
                    : "medium",
                line: lineNum,
                excerpt,
                statutoryRefs: postTripleLaw
                  ? ["29/2023/QH15 (Điều 25 Khoản 1)"]
                  : ["66/2014/QH13 (Điều 57)", "29/2023/QH15 (Điều 25 Khoản 1)"],
                title: {
                  en: `Off-plan initial installment (${effectiveInitPct}%${excludesDeposit ? ` = ${rawInitPct}% + ${detectedDepositPct}% deposit` : ""}) exceeds 30% statutory cap`,
                  vi: `Thanh toán lần đầu (${effectiveInitPct}%${excludesDeposit ? ` = ${rawInitPct}% + ${detectedDepositPct}% đặt cọc` : ""}) vượt trần 30% giá trị hợp đồng`,
                },
                riskSummary: {
                  en: "Art. 25(1) Law 29/2023/QH15 strictly caps the first payment at <= 30% of contract value, explicitly including the deposit.",
                  vi: "Khoản 1 Điều 25 Luật 29/2023/QH15 giới hạn thanh toán lần đầu không quá 30% giá trị hợp đồng, đã bao gồm cả tiền đặt cọc.",
                },
                remediation: {
                  en: "Cap initial installment (inclusive of deposit) at <= 30% of total contract value.",
                  vi: "Điều chỉnh tỷ lệ thanh toán đợt 1 (bao gồm cả tiền đặt cọc) xuống không quá 30% giá trị hợp đồng.",
                },
              });
            }
          }
        }

        // Collect numbered installments for both pre-handover (<= 70%/50%) and pre-LURC (<= 95%) summation,
        // expanding ranges ("Đợt 2 đến đợt 5: mỗi đợt 15%") & lists ("Đợt 2, 3, 4: mỗi đợt 20%")
        const isAtOrPostHandover = AT_OR_POST_HANDOVER_RE.test(clause);
        const isAtOrPostLurc = AT_OR_POST_LURC_RE.test(clause);
        if (isAtOrPostLurc && /%/.test(clause)) {
          GENERIC_PCT_RE.lastIndex = 0;
          let retainedMatch;
          while ((retainedMatch = GENERIC_PCT_RE.exec(clause)) !== null) {
            if (hasPrecedingNegation(clause, retainedMatch.index, true)) continue;
            if (
              isPenaltyOrInterestMatch(
                clause,
                retainedMatch.index,
                retainedMatch.index + retainedMatch[0].length
              )
            ) {
              continue;
            }
            const retPct = Number(retainedMatch[1].replace(",", "."));
            if (Number.isFinite(retPct) && retPct > 0 && retPct <= 100) {
              postLurcRetainedPct += retPct;
            }
          }
        }
        const recordInstallmentPct = (instNo, pct) => {
          if (!isAtOrPostHandover && !preHandoverInstallments.has(instNo)) {
            preHandoverInstallments.set(instNo, { pct, line: lineNum, excerpt });
          }
          if (!isAtOrPostLurc && !preLurcInstallments.has(instNo)) {
            preLurcInstallments.set(instNo, { pct, line: lineNum, excerpt });
            if (isAtOrPostHandover) {
              hasAtOrPostHandoverPreLurcInstallment = true;
            }
          }
        };
        const markUnresolvedInstallment = () => {
          if (!isAtOrPostHandover) hasUnresolvedInstallmentRange = true;
          if (!isAtOrPostLurc) hasUnresolvedPreLurcInstallment = true;
        };

        if (!isAtOrPostLurc && !/lũy\s+kế|cumulative/iu.test(clause)) {
          let handledRangeOrList = false;
          let matchedNumberedInstallment = false;

          INSTALLMENT_RANGE_RE.lastIndex = 0;
          let rangeMatch;
          while ((rangeMatch = INSTALLMENT_RANGE_RE.exec(clause)) !== null) {
            if (hasPrecedingNegation(clause, rangeMatch.index, true)) continue;
            if (isPenaltyOrInterestMatch(clause, rangeMatch.index, rangeMatch.index + rangeMatch[0].length)) continue;
            handledRangeOrList = true;
            matchedNumberedInstallment = true;
            const startNo = Number(rangeMatch[1]);
            const endNo = Number(rangeMatch[2]);
            const pct = Number(rangeMatch[3].replace(",", "."));
            if (
              PER_INSTALLMENT_MODIFIER_RE.test(clause) &&
              Number.isInteger(startNo) &&
              Number.isInteger(endNo) &&
              endNo > startNo &&
              endNo - startNo <= 24 &&
              Number.isFinite(pct) &&
              pct > 0 &&
              pct <= 100
            ) {
              for (let k = startNo; k <= endNo; k += 1) {
                recordInstallmentPct(k, pct);
              }
            } else {
              markUnresolvedInstallment();
            }
          }

          INSTALLMENT_LIST_RE.lastIndex = 0;
          let listMatch;
          while ((listMatch = INSTALLMENT_LIST_RE.exec(clause)) !== null) {
            if (hasPrecedingNegation(clause, listMatch.index, true)) continue;
            if (isPenaltyOrInterestMatch(clause, listMatch.index, listMatch.index + listMatch[0].length)) continue;
            handledRangeOrList = true;
            matchedNumberedInstallment = true;
            const nums = listMatch[1]
              .split(",")
              .map((s) => Number(s.trim()))
              .filter((n) => Number.isInteger(n) && n >= 1 && n <= 99);
            const pct = Number(listMatch[2].replace(",", "."));
            if (
              PER_INSTALLMENT_MODIFIER_RE.test(clause) &&
              nums.length >= 2 &&
              Number.isFinite(pct) &&
              pct > 0 &&
              pct <= 100
            ) {
              for (const k of nums) {
                recordInstallmentPct(k, pct);
              }
            } else {
              markUnresolvedInstallment();
            }
          }

          if (!handledRangeOrList) {
            if (PER_INSTALLMENT_MODIFIER_RE.test(clause) && /%/.test(clause)) {
              markUnresolvedInstallment();
            }
            NUMBERED_INSTALLMENT_RE.lastIndex = 0;
            let numInstMatch;
            while ((numInstMatch = NUMBERED_INSTALLMENT_RE.exec(clause)) !== null) {
              if (hasPrecedingNegation(clause, numInstMatch.index, true)) continue;
              if (isPenaltyOrInterestMatch(clause, numInstMatch.index, numInstMatch.index + numInstMatch[0].length)) continue;
              matchedNumberedInstallment = true;
              const instNo = Number(numInstMatch[1] || numInstMatch[4]);
              const instPct = Number((numInstMatch[2] || numInstMatch[3]).replace(",", "."));
              if (Number.isInteger(instNo) && instNo >= 1 && Number.isFinite(instPct) && instPct > 0 && instPct <= 100) {
                recordInstallmentPct(instNo, instPct);
              }
            }
          }

          // Unnumbered incremental handover or pre-LURC payment clauses (e.g. "Thanh toán 28% khi bàn giao căn hộ", "Thanh toán 5% trước khi cấp sổ hồng")
          if (
            !matchedNumberedInstallment &&
            isAtOrPostHandover &&
            !CUMULATIVE_WORDING_RE.test(clause) &&
            /%/.test(clause)
          ) {
            PRE_LURC_CLAUSE_RE.lastIndex = 0;
            const isPreLurcClause = PRE_LURC_CLAUSE_RE.test(clause);
            PRE_LURC_CLAUSE_RE.lastIndex = 0;
            GENERIC_PCT_RE.lastIndex = 0;
            let unnumMatch;
            while ((unnumMatch = GENERIC_PCT_RE.exec(clause)) !== null) {
              if (hasPrecedingNegation(clause, unnumMatch.index, true)) continue;
              if (
                isPenaltyOrInterestMatch(
                  clause,
                  unnumMatch.index,
                  unnumMatch.index + unnumMatch[0].length
                )
              ) {
                continue;
              }
              const uPct = Number(unnumMatch[1].replace(",", "."));
              if (Number.isFinite(uPct) && uPct > 0 && uPct <= 100) {
                // Avoid double-counting cumulative >=50% pre-LURC summary lines like "Thanh toán trước khi cấp sổ hồng: 95%"
                if (uPct < 50 || !isPreLurcClause) {
                  unnumberedPreLurcSum += uPct;
                  unnumberedPreLurcLast = { line: lineNum, excerpt };
                  hasAtOrPostHandoverPreLurcInstallment = true;
                }
              }
            }
          }
        }

        // 2c. Pre-handover cumulative cap (<= 70% domestic / <= 50% FDI; domestic lease-purchase <= 70% pre-2024-08-01, <= 50% post)
        const isSingleInstallmentClause = SINGLE_INSTALLMENT_PREFIX_RE.test(clause);
        PREHANDOVER_CLAUSE_RE.lastIndex = 0;
        let preHandoverMatch;
        while ((preHandoverMatch = PREHANDOVER_CLAUSE_RE.exec(clause)) !== null) {
          if (hasPrecedingNegation(clause, preHandoverMatch.index, true)) continue;
          if (isPenaltyOrInterestMatch(clause, preHandoverMatch.index, preHandoverMatch.index + preHandoverMatch[0].length)) continue;
          const pctStr = preHandoverMatch[1] || preHandoverMatch[2];
          const pct = Number(pctStr.replace(",", "."));
          const isCumulativeClause =
            CUMULATIVE_WORDING_RE.test(clause) ||
            (!isSingleInstallmentClause && (preHandoverInstallments.size === 0 || pct >= 50));
          if (Number.isFinite(pct) && pct <= 100 && isCumulativeClause) {
            hasEvaluatedPreHandoverCap = true;
            maxObservedPreHandoverPct = Math.max(maxObservedPreHandoverPct, pct);
          }
          const operativeCap =
            isFdiDeveloper || (postTripleLaw && isLeasePurchase)
              ? OFFPLAN_PREHANDOVER_CAP_FDI_PERCENT
              : OFFPLAN_PREHANDOVER_CAP_DOMESTIC_PERCENT;
          const isPreCutoverLeasePurchaseTransition =
            !postTripleLaw &&
            !isFdiDeveloper &&
            isLeasePurchase &&
            pct > OFFPLAN_PREHANDOVER_CAP_LEASE_PURCHASE_PERCENT &&
            pct <= OFFPLAN_PREHANDOVER_CAP_DOMESTIC_PERCENT;

          if (Number.isFinite(pct) && pct <= 100 && pct > operativeCap) {
            hasPreHandoverCapFinding = true;
            const basisLabel = isFdiDeveloper
              ? "FDI developer (<= 50%)"
              : isLeasePurchase
                ? "off-plan lease-purchase (<= 50%)"
                : "domestic developer (<= 70%)";
            findings.push({
              source: "clause",
              ruleId: "re-offplan-prehandover-cap",
              category: "offplan_payment_caps",
              severity: "critical",
              line: lineNum,
              excerpt,
              statutoryRefs: postTripleLaw
                ? ["29/2023/QH15 (Điều 25 Khoản 1, Khoản 2)"]
                : ["66/2014/QH13 (Điều 57 Khoản 1)"],
              title: {
                en: `Pre-handover cumulative payment (${pct}%) exceeds ${operativeCap}% cap for ${basisLabel}`,
                vi: `Tổng thanh toán trước bàn giao (${pct}%) vượt trần ${operativeCap}% (${isFdiDeveloper ? "chủ đầu tư FDI" : isLeasePurchase ? "thuê mua" : "chủ đầu tư trong nước"})`,
              },
              riskSummary: {
                en: "Art. 25(1)-(2) Law 29/2023/QH15 caps cumulative pre-handover payments at <= 70% for domestic developers and <= 50% for foreign-invested (FDI) developers or off-plan lease-purchase contracts.",
                vi: "Khoản 1 & 2 Điều 25 Luật 29/2023/QH15 giới hạn tổng số tiền thu trước bàn giao không quá 70% (chủ đầu tư trong nước) và không quá 50% (tổ chức kinh tế có vốn đầu tư nước ngoài hoặc hợp đồng thuê mua).",
              },
              remediation: {
                en: `Restructure pre-handover installment schedule so cumulative payments before handover do not exceed ${operativeCap}%.`,
                vi: `Cơ cấu lại tiến độ thanh toán trước bàn giao bảo đảm tổng tỷ lệ không vượt quá ${operativeCap}%.`,
              },
            });
          } else if (Number.isFinite(pct) && pct <= 100 && isPreCutoverLeasePurchaseTransition) {
            hasPreHandoverCapFinding = true;
            findings.push({
              source: "clause",
              ruleId: "re-offplan-prehandover-cap-transition",
              category: "offplan_payment_caps",
              severity: "medium",
              line: lineNum,
              excerpt,
              statutoryRefs: ["66/2014/QH13 (Điều 57 Khoản 1)", "29/2023/QH15 (Điều 25 Khoản 2)"],
              title: {
                en: `Domestic lease-purchase pre-handover payment (${pct}%) will breach 50% cap from 2024-08-01`,
                vi: `Thanh toán trước bàn giao thuê mua trong nước (${pct}%) sẽ vượt trần 50% từ 01/08/2024`,
              },
              riskSummary: {
                en: "Transition advisory: Law 66/2014/QH13 Art. 57 permitted up to 70% for domestic lease-purchase, but Art. 25(2) Law 29/2023/QH15 lowers the cap to <= 50% from 2024-08-01.",
                vi: "Cảnh báo chuyển tiếp: Điều 57 Luật 66/2014/QH13 cho phép đến 70%, nhưng Khoản 2 Điều 25 Luật 29/2023/QH15 hạ trần thuê mua trước bàn giao xuống <= 50% từ 01/08/2024.",
              },
              remediation: {
                en: "Prepare to cap lease-purchase pre-handover collections at <= 50% for contracts executed on or after 2024-08-01.",
                vi: "Chuẩn bị điều chỉnh tiến độ thuê mua trước bàn giao xuống <= 50% cho hợp đồng ký từ 01/08/2024.",
              },
            });
          }
        }

        // 2d. Pre-LURC / pink-book cap (<= 95%, Art. 25(3))
        PRE_LURC_CLAUSE_RE.lastIndex = 0;
        let preLurcMatch;
        while ((preLurcMatch = PRE_LURC_CLAUSE_RE.exec(clause)) !== null) {
          if (hasPrecedingNegation(clause, preLurcMatch.index, true)) continue;
          if (isPenaltyOrInterestMatch(clause, preLurcMatch.index, preLurcMatch.index + preLurcMatch[0].length)) continue;
          const pctStr = preLurcMatch[1] || preLurcMatch[2];
          const pct = Number(pctStr.replace(",", "."));
          if (Number.isFinite(pct) && pct <= 100) {
            const isCumulativePreLurcClause =
              CUMULATIVE_WORDING_RE.test(clause) || (!isSingleInstallmentClause && pct >= 50);
            if (isCumulativePreLurcClause) {
              hasEvaluatedPreLurcCap = true;
            }
            if (pct > OFFPLAN_PRE_LURC_CAP_PERCENT) {
              hasEvaluatedPreLurcCap = true;
              hasPreLurcCapFinding = true;
              findings.push({
                source: "clause",
                ruleId: "re-offplan-pre-lurc-cap",
                category: "offplan_payment_caps",
                severity: "critical",
                line: lineNum,
                excerpt,
                statutoryRefs: postTripleLaw
                  ? ["29/2023/QH15 (Điều 25 Khoản 3)"]
                  : ["66/2014/QH13 (Điều 57 Khoản 1)"],
                title: {
                  en: `Pre-LURC/pink-book cumulative payment (${pct}%) exceeds 95% statutory cap`,
                  vi: `Tỷ lệ thanh toán trước khi cấp Giấy chứng nhận/sổ hồng (${pct}%) vượt trần luật định 95%`,
                },
                riskSummary: {
                  en: "Art. 25(3) Law 29/2023/QH15 prohibits collecting more than 95% of contract value before the buyer is issued the LURC/pink book; the remaining >= 5% is retained until issuance.",
                  vi: "Khoản 3 Điều 25 Luật 29/2023/QH15 quy định chưa được thu quá 95% giá trị hợp đồng khi bên mua chưa được cấp Giấy chứng nhận quyền sử dụng đất, quyền sở hữu tài sản gắn liền với đất (sổ hồng).",
                },
                remediation: {
                  en: "Retain at least 5% of contract value payable only upon issuance of the LURC / pink book.",
                  vi: "Điều chỉnh tiến độ thu tối đa 95% trước khi cấp sổ hồng và giữ lại ít nhất 5% thanh toán khi nhận Giấy chứng nhận.",
                },
              });
            }
          }
        }

        // 2e. Bank guarantee exclusion (Art. 26) — recognize full clause negation ("không được miễn nghĩa vụ bảo lãnh...")
        NO_BANK_GUARANTEE_RE.lastIndex = 0;
        let bgMatch;
        while ((bgMatch = NO_BANK_GUARANTEE_RE.exec(clause)) !== null) {
          if (hasPrecedingNegation(clause, bgMatch.index, false)) continue;
          hasExplicitMissingBankGuarantee = true;
          findings.push({
            source: "clause",
            ruleId: "re-offplan-bank-guarantee",
            category: "offplan_bank_guarantee",
            severity: "high",
            line: lineNum,
            excerpt,
            statutoryRefs: postTripleLaw
              ? ["29/2023/QH15 (Điều 26)"]
              : ["66/2014/QH13 (Điều 56)"],
            title: {
              en: "Contract unlawfully eliminates developer's mandatory off-plan bank guarantee approval/offer",
              vi: "Hợp đồng loại bỏ trái luật nghĩa vụ chấp thuận và cung cấp lựa chọn bảo lãnh ngân hàng của chủ đầu tư",
            },
            riskSummary: {
              en: "Under Art. 26 Law 29/2023/QH15, off-plan housing developers must obtain bank guarantee approval from a domestic commercial bank and grant the buyer a written option to accept or decline the guarantee.",
              vi: "Theo Điều 26 Luật 29/2023/QH15, chủ đầu tư nhà ở hình thành trong tương lai bắt buộc phải được ngân hàng thương mại chấp thuận cấp bảo lãnh và để bên mua lựa chọn bằng văn bản việc có hoặc không có bảo lãnh.",
            },
            remediation: {
              en: "Attach the bank's guarantee approval letter and provide the buyer a documented written choice per Art. 26 Law 29/2023/QH15.",
              vi: "Đính kèm văn bản chấp thuận cấp bảo lãnh của ngân hàng thương mại và điều khoản cho Bên Mua tự lựa chọn bằng văn bản theo Điều 26 Luật 29/2023/QH15.",
            },
          });
        }
      }

      // 3. Dual-price / under-declared contract price clause (Art. 47 Law 29/2023/QH15)
      DUAL_PRICE_RE.lastIndex = 0;
      let dpMatch;
      while ((dpMatch = DUAL_PRICE_RE.exec(clause)) !== null) {
        if (hasPrecedingNegation(clause, dpMatch.index, false)) continue;
        // Recognize "không ghi giá..." / "không kê khai giá..." when "không" directly governs the matched verb
        if (
          /^(?:ghi|kê\s+khai)/iu.test(dpMatch[0]) &&
          /(?<![\p{L}\p{N}])không\s+$/iu.test(clause.slice(0, dpMatch.index))
        ) {
          continue;
        }
        findings.push({
          source: "clause",
          ruleId: "re-dual-price-tax-evasion",
          category: "transaction_price_integrity",
          severity: "critical",
          line: lineNum,
          excerpt,
          statutoryRefs: ["29/2023/QH15 (Điều 47)"],
          title: {
            en: "Dual-price / under-declared contract price clause violates Art. 47 Law 29/2023/QH15",
            vi: "Điều khoản hợp đồng hai giá / ghi giá thấp hơn thực tế vi phạm Điều 47 Luật 29/2023/QH15",
          },
          riskSummary: {
            en: "Art. 47 Law 29/2023/QH15 requires parties to record the actual transaction price in real estate contracts; under-declaration exposes parties to contract invalidity and tax-evasion sanctions.",
            vi: "Điều 47 Luật 29/2023/QH15 bắt buộc ghi đúng giá giao dịch thực tế trong hợp đồng kinh doanh bất động sản; hành vi hai giá đối mặt rủi ro vô hiệu và xử lý trốn thuế.",
          },
          remediation: {
            en: "Remove any dual-price language and state the full actual transaction price truthfully in the notarized/executed contract.",
            vi: "Loại bỏ hoàn toàn nội dung hai giá và ghi trung thực giá giao dịch thực tế trong hợp đồng.",
          },
        });
      }
    }

    // 3a. VND-only numbered pre-handover / pre-LURC installments (e.g. "Đợt 3: 1.500.000.000 đồng", "Lần đầu: 1 tỷ")
    if (isOffPlanContext) {
      for (const rawSeg of norm.split(
        /;+|\.(?!\d)|(?<!\d)\.|,\s+(?=(?:đợt|lần|installment)\s*\d|lần\s+đầu)/iu
      )) {
        if (rawSeg.includes("%")) continue;
        if (/lũy\s+kế|cumulative/iu.test(rawSeg)) continue;
        if (PENALTY_OR_INTEREST_CONTEXT_RE.test(rawSeg)) continue;
        const isAtOrPostHandoverSeg = AT_OR_POST_HANDOVER_RE.test(rawSeg);
        const isAtOrPostLurcSeg = AT_OR_POST_LURC_RE.test(rawSeg);
        const vndInstMatch =
          /(?:(?:đợt|lần|installment)\s*(\d{1,2})(?!\d)|(lần\s+đầu|initial\s+(?:installment|payment)|first\s+(?:installment|payment)))/iu.exec(
            rawSeg
          );
        // Bound the installment substring so an inline "trên giá bán 5.000.000.000 đồng" never leaks into the installment amount
        let instSub = rawSeg;
        const priceAnchor = CONTRACT_PRICE_LINE_RE.exec(rawSeg);
        if (priceAnchor) {
          const anchorIdx = vndInstMatch ? vndInstMatch.index : 0;
          instSub =
            priceAnchor.index > anchorIdx
              ? rawSeg.slice(0, priceAnchor.index)
              : rawSeg.slice(anchorIdx);
        }
        if (isAtOrPostLurcSeg) {
          const parsedRet = parseVndAmountsWithAmbiguity(instSub);
          if (parsedRet.ambiguous) {
            hasUnresolvedPreLurcInstallment = true;
          } else if (parsedRet.maxVal !== null && parsedRet.maxVal > 0) {
            if (contractPriceVnd && !contractPriceAmbiguous && parsedRet.maxVal <= contractPriceVnd) {
              postLurcRetainedPct += (parsedRet.maxVal * 100) / contractPriceVnd;
            } else {
              hasUnresolvedPreLurcInstallment = true;
            }
          }
          continue;
        }
        if (!vndInstMatch) continue;
        const instNo = vndInstMatch[1] ? Number(vndInstMatch[1]) : 1;
        if (!Number.isInteger(instNo) || instNo < 1) continue;
        const needPreHandover = !isAtOrPostHandoverSeg && !preHandoverInstallments.has(instNo);
        const needPreLurc = !preLurcInstallments.has(instNo);
        if (!needPreHandover && !needPreLurc) continue;
        const parsed = parseVndAmountsWithAmbiguity(instSub);
        if (parsed.ambiguous) {
          if (!isAtOrPostHandoverSeg) hasUnresolvedInstallmentRange = true;
          hasUnresolvedPreLurcInstallment = true;
        } else if (parsed.maxVal !== null && parsed.maxVal > 0) {
          if (contractPriceVnd && !contractPriceAmbiguous && parsed.maxVal <= contractPriceVnd) {
            const derivedPct = (parsed.maxVal * 100) / contractPriceVnd;
            if (needPreHandover) {
              preHandoverInstallments.set(instNo, { pct: derivedPct, line: lineNum, excerpt });
            }
            if (needPreLurc) {
              preLurcInstallments.set(instNo, { pct: derivedPct, line: lineNum, excerpt });
              if (isAtOrPostHandoverSeg) {
                hasAtOrPostHandoverPreLurcInstallment = true;
              }
            }
          } else {
            if (!isAtOrPostHandoverSeg) hasUnresolvedInstallmentRange = true;
            hasUnresolvedPreLurcInstallment = true;
          }
        }
      }
    }

    // 3b. Clause-scoped VND-only deposit check (reads amount only from the deposit clause, never sibling price clause)
    if (isOffPlanContext) {
      const depVndInfo = extractVndDepositFromUnmaskedLine(norm);
      if (depVndInfo.ambiguous) {
        hasUnresolvedVndOnlyOffPlanClause = true;
      } else if (depVndInfo.amount !== null && depVndInfo.amount > 0) {
        if (contractPriceVnd && !contractPriceAmbiguous && depVndInfo.amount <= contractPriceVnd) {
          hasEvaluatedDepositCap = true;
          // Compare unrounded ratio; round only for display so e.g. 5.004% still breaches 5%
          const exactPct = (depVndInfo.amount * 100) / contractPriceVnd;
          if (exactPct > OFFPLAN_DEPOSIT_CAP_PERCENT) {
            const displayPct = exactPct.toFixed(exactPct < 5.05 ? 3 : 2);
            findings.push({
              source: "clause",
              ruleId: postTripleLaw ? "re-offplan-deposit-cap" : "re-offplan-deposit-cap-transition",
              category: "offplan_payment_caps",
              severity: postTripleLaw ? "critical" : "medium",
              line: lineNum,
              excerpt,
              statutoryRefs: ["29/2023/QH15 (Điều 23 Khoản 5)"],
              title: {
                en: `Off-plan housing deposit (${depVndInfo.amount.toLocaleString("en-US")} VND ≈ ${displayPct}% of ${contractPriceVnd.toLocaleString("en-US")} VND) exceeds statutory 5% ceiling`,
                vi: `Tiền đặt cọc (${depVndInfo.amount.toLocaleString("en-US")} đồng ≈ ${displayPct}% trên giá ${contractPriceVnd.toLocaleString("en-US")} đồng) vượt trần luật định 5%`,
              },
              riskSummary: {
                en: `Art. 23(5) Law 29/2023/QH15 caps developer off-plan deposits at <= ${OFFPLAN_DEPOSIT_CAP_PERCENT}% of the sale/lease-purchase price.`,
                vi: `Khoản 5 Điều 23 Luật 29/2023/QH15 giới hạn tiền đặt cọc không quá ${OFFPLAN_DEPOSIT_CAP_PERCENT}% giá bán, cho thuê mua.`,
              },
              remediation: {
                en: `Reduce deposit amount to <= ${OFFPLAN_DEPOSIT_CAP_PERCENT}% of the contract price.`,
                vi: `Điều chỉnh số tiền đặt cọc xuống <= ${OFFPLAN_DEPOSIT_CAP_PERCENT}% giá trị hợp đồng.`,
              },
            });
          }
        } else {
          hasUnresolvedVndOnlyOffPlanClause = true;
        }
      }
    }

    // 4. Cash payment clauses: mask grouped amounts, strip negated spans first, then match bounded-gap cash phrase
    const cashResidual = maskGroupedAmounts(norm).replace(CASH_NEGATED_SPAN_RE, " ");
    const cashMatch = CASH_PAYMENT_RE.exec(cashResidual);
    if (cashMatch) {
      if (!isIndividualOnly) {
        findings.push({
          source: "clause",
          ruleId: "re-non-cash-bank-payment-required",
          category: "non_cash_payment",
          severity: postTripleLaw ? "critical" : "medium",
          line: lineNum,
          excerpt,
          statutoryRefs: ["29/2023/QH15 (Điều 48)"],
          title: {
            en: "Cash payment clause violates mandatory bank-account payment rule for real estate enterprises (Art. 48 Law 29/2023/QH15)",
            vi: "Điều khoản thanh toán tiền mặt vi phạm quy định bắt buộc chuyển khoản ngân hàng đối với doanh nghiệp kinh doanh BĐS (Điều 48 Luật 29/2023/QH15)",
          },
          riskSummary: {
            en: postTripleLaw
              ? "Art. 48(2) Law 29/2023/QH15 (effective 2024-08-01) mandates that real estate project investors, real estate business enterprises, and real estate service enterprises receive customer payments via accounts at lawful credit institutions or foreign bank branches in Vietnam."
              : "Transition advisory: from 2024-08-01, Art. 48(2) Law 29/2023/QH15 requires non-cash bank-account payments for all real estate business enterprise receipts.",
            vi: postTripleLaw
              ? "Khoản 2 Điều 48 Luật 29/2023/QH15 (hiệu lực 01/08/2024) bắt buộc chủ đầu tư dự án, doanh nghiệp kinh doanh bất động sản, doanh nghiệp kinh doanh dịch vụ bất động sản nhận tiền thanh toán thông qua tài khoản mở tại tổ chức tín dụng trong nước hoặc chi nhánh ngân hàng nước ngoài hoạt động hợp pháp tại Việt Nam."
              : "Cảnh báo chuyển tiếp: từ 01/08/2024, Khoản 2 Điều 48 Luật 29/2023/QH15 bắt buộc doanh nghiệp kinh doanh BĐS nhận thanh toán qua tài khoản ngân hàng.",
          },
          remediation: {
            en: "Mandate bank transfer to the developer/enterprise's designated bank account in Vietnam and remove cash payment options.",
            vi: "Bỏ phương thức thanh toán tiền mặt và quy định mọi khoản thanh toán thực hiện chuyển khoản qua tài khoản ngân hàng hợp pháp tại Việt Nam.",
          },
        });
      }

      // Parse VND amounts specifically from the cash-bearing clause (falling back to max amount on the line)
      const rawCashSegments = norm.split(/[;,]+/);
      const matchingRawCashSegs = rawCashSegments.filter((seg) =>
        CASH_PAYMENT_RE.test(maskGroupedAmounts(seg).replace(CASH_NEGATED_SPAN_RE, " "))
      );
      const parsedVnd =
        parseMaxVndAmountFromText(matchingRawCashSegs.join(" ")) ??
        parseMaxVndAmountFromText(norm);
      const activeVatThreshold = postVat2025
        ? VAT_CASHLESS_THRESHOLD_2025_VND
        : VAT_CASHLESS_THRESHOLD_LEGACY_VND;
      if (parsedVnd === null || parsedVnd >= VAT_CASHLESS_THRESHOLD_2025_VND) {
        const breachesActive = parsedVnd === null ? postVat2025 : parsedVnd >= activeVatThreshold;
        const isPre2025Transition =
          !postVat2025 &&
          parsedVnd !== null &&
          parsedVnd >= VAT_CASHLESS_THRESHOLD_2025_VND &&
          parsedVnd < VAT_CASHLESS_THRESHOLD_LEGACY_VND;
        if (breachesActive || isPre2025Transition) {
          findings.push({
            source: "clause",
            ruleId: "vat-48-2024-cashless-threshold",
            category: "tax_vat_cashless",
            severity: breachesActive ? "high" : "medium",
            line: lineNum,
            excerpt,
            statutoryRefs: postVat2025
              ? ["48/2024/QH15 (Điều 14 Khoản 2 Điểm b)", "181/2025/NĐ-CP"]
              : ["13/2008/QH12", "48/2024/QH15 (Điều 14 Khoản 2 Điểm b)"],
            title: {
              en: postVat2025
                ? "Cash payment clause risks losing input VAT credit under Law 48/2024/QH15 (5,000,000 VND cashless threshold)"
                : `Cash payment clause breaches or transitions into VAT cashless threshold (${activeVatThreshold.toLocaleString("en-US")} VND -> 5,000,000 VND from 2025-07-01)`,
              vi: postVat2025
                ? "Thanh toán tiền mặt có nguy cơ không được khấu trừ thuế GTGT đầu vào theo Luật 48/2024/QH15 (ngưỡng 5.000.000 đồng)"
                : `Thanh toán tiền mặt chạm ngưỡng chứng từ không dùng tiền mặt thuế GTGT (${activeVatThreshold.toLocaleString("en-US")} đồng -> 5.000.000 đồng từ 01/07/2025)`,
            },
            riskSummary: {
              en: postVat2025
                ? "Effective 2025-07-01, Law 48/2024/QH15 Art. 14(2)(b) and Decree 181/2025/NĐ-CP require non-cash payment vouchers for input VAT deduction on purchases >= 5,000,000 VND (VAT-inclusive)."
                : "Cash payments >= 20,000,000 VND fail VAT creditability under Law 13/2008/QH12, and from 2025-07-01 Law 48/2024/QH15 lowers the cashless threshold to 5,000,000 VND.",
              vi: postVat2025
                ? "Từ 01/07/2025, Điểm b Khoản 2 Điều 14 Luật Thuế GTGT 48/2024/QH15 và Nghị định 181/2025/NĐ-CP yêu cầu chứng từ thanh toán không dùng tiền mặt cho hàng hóa, dịch vụ mua vào có giá trị từ 5.000.000 đồng trở lên (đã gồm GTGT)."
                : "Thanh toán tiền mặt từ 20.000.000 đồng không đủ điều kiện khấu trừ GTGT theo Luật 13/2008/QH12, và từ 01/07/2025 Luật 48/2024/QH15 hạ ngưỡng không dùng tiền mặt xuống 5.000.000 đồng.",
            },
            remediation: {
              en: "Require non-cash bank payment vouchers for all contract installments, brokerage fees, and lease invoices >= 5,000,000 VND.",
              vi: "Quy định bắt buộc chứng từ thanh toán không dùng tiền mặt qua ngân hàng cho mọi khoản thanh toán từ 5.000.000 đồng trở lên.",
            },
          });
        }
      }
    }
  }

  // Post-pass for off-plan contracts: sum multi-line pre-handover & pre-LURC installments and enforce fail-closed WARN
  if (isOffPlanContext) {
    if (preHandoverInstallments.size >= 2 && !hasUnresolvedInstallmentRange) {
      hasEvaluatedPreHandoverCap = true;
      const sortedEntries = Array.from(preHandoverInstallments.entries()).sort((a, b) => a[0] - b[0]);
      const baseSum = sortedEntries.reduce((acc, [, entry]) => acc + entry.pct, 0);
      const depositAddon = installment1ExcludesDeposit ? detectedDepositPct : 0;
      const summedPct = Number((baseSum + depositAddon).toFixed(2));
      maxObservedPreHandoverPct = Math.max(maxObservedPreHandoverPct, summedPct);
      if (!hasPreHandoverCapFinding) {
        const operativeCap =
          isFdiDeveloper || (postTripleLaw && isLeasePurchase)
            ? OFFPLAN_PREHANDOVER_CAP_FDI_PERCENT
            : OFFPLAN_PREHANDOVER_CAP_DOMESTIC_PERCENT;
        const lastEntry = sortedEntries[sortedEntries.length - 1][1];
        if (summedPct > operativeCap) {
          hasPreHandoverCapFinding = true;
          findings.push({
            source: "clause",
            ruleId: "re-offplan-prehandover-cap",
            category: "offplan_payment_caps",
            severity: "critical",
            line: lastEntry.line,
            excerpt: `Summed pre-handover installments (${depositAddon > 0 ? `Đặt cọc: ${depositAddon}% + ` : ""}${sortedEntries.map(([n, e]) => `Đợt ${n}: ${e.pct}%`).join(" + ")} = ${summedPct}%)`,
            statutoryRefs: postTripleLaw
              ? ["29/2023/QH15 (Điều 25 Khoản 1, Khoản 2)"]
              : ["66/2014/QH13 (Điều 57 Khoản 1)"],
            title: {
              en: `Summed pre-handover installments (${summedPct}%) exceed ${operativeCap}% statutory cap`,
              vi: `Tổng các đợt thanh toán trước bàn giao (${summedPct}%) vượt trần luật định ${operativeCap}%`,
            },
            riskSummary: {
              en: "Art. 25(1)-(2) Law 29/2023/QH15 caps cumulative pre-handover collections at <= 70% (domestic) and <= 50% (FDI developer or off-plan lease-purchase).",
              vi: "Khoản 1 & 2 Điều 25 Luật 29/2023/QH15 giới hạn tổng số tiền thu lũy kế trước bàn giao <= 70% (chủ đầu tư trong nước) và <= 50% (FDI hoặc thuê mua).",
            },
            remediation: {
              en: `Reduce cumulative pre-handover installments to <= ${operativeCap}%.`,
              vi: `Điều chỉnh tổng các đợt thanh toán trước bàn giao xuống <= ${operativeCap}%.`,
            },
          });
        }
      }
    }

    const preLurcItemCount = preLurcInstallments.size + (unnumberedPreLurcSum > 0 ? 1 : 0);
    if (preLurcItemCount >= 2 && !hasUnresolvedPreLurcInstallment) {
      const sortedLurcEntries = Array.from(preLurcInstallments.entries()).sort((a, b) => a[0] - b[0]);
      const baseLurcSum = sortedLurcEntries.reduce((acc, [, entry]) => acc + entry.pct, 0);
      const depositAddon = installment1ExcludesDeposit ? detectedDepositPct : 0;
      const summedPreLurcPct = Number(
        (baseLurcSum + unnumberedPreLurcSum + depositAddon).toFixed(2)
      );
      const lastLurcEntry =
        unnumberedPreLurcLast || sortedLurcEntries[sortedLurcEntries.length - 1][1];
      const totalAccountedPct = Number((summedPreLurcPct + postLurcRetainedPct).toFixed(2));
      if (summedPreLurcPct > OFFPLAN_PRE_LURC_CAP_PERCENT) {
        hasEvaluatedPreLurcCap = true;
        if (!hasPreLurcCapFinding) {
          hasPreLurcCapFinding = true;
          const partsLabel = [
            ...(depositAddon > 0 ? [`Đặt cọc: ${depositAddon}%`] : []),
            ...sortedLurcEntries.map(([n, e]) => `Đợt ${n}: ${e.pct}%`),
            ...(unnumberedPreLurcSum > 0 ? [`Bàn giao/trước sổ hồng: ${unnumberedPreLurcSum}%`] : []),
          ].join(" + ");
          findings.push({
            source: "clause",
            ruleId: "re-offplan-pre-lurc-cap",
            category: "offplan_payment_caps",
            severity: "critical",
            line: lastLurcEntry.line,
            excerpt: `Summed pre-LURC installments (${partsLabel} = ${summedPreLurcPct}%)`,
            statutoryRefs: postTripleLaw
              ? ["29/2023/QH15 (Điều 25 Khoản 3)"]
              : ["66/2014/QH13 (Điều 57 Khoản 1)"],
            title: {
              en: `Summed pre-LURC/pink-book installments (${summedPreLurcPct}%) exceed 95% statutory cap`,
              vi: `Tổng các đợt thanh toán trước khi cấp Giấy chứng nhận/sổ hồng (${summedPreLurcPct}%) vượt trần luật định 95%`,
            },
            riskSummary: {
              en: "Art. 25(3) Law 29/2023/QH15 prohibits collecting more than 95% of contract value before LURC/pink-book issuance; at least 5% must be retained until issuance.",
              vi: "Khoản 3 Điều 25 Luật 29/2023/QH15 quy định chưa được thu quá 95% giá trị hợp đồng trước khi cấp sổ hồng; phải giữ lại tối thiểu 5% đến khi nhận Giấy chứng nhận.",
            },
            remediation: {
              en: "Restructure the installment schedule so total collections prior to LURC issuance do not exceed 95%.",
              vi: "Điều chỉnh lịch thanh toán sao cho tổng các đợt thu trước khi cấp sổ hồng <= 95%.",
            },
          });
        }
      } else if (
        hasAtOrPostHandoverPreLurcInstallment &&
        postLurcRetainedPct >= 5 &&
        totalAccountedPct >= 99.5 &&
        totalAccountedPct <= 100.5
      ) {
        hasEvaluatedPreLurcCap = true;
      }
    }

    if (
      !isFdiDeveloper &&
      hasOutsideFdiMention &&
      !hasPreHandoverCapFinding &&
      maxObservedPreHandoverPct > OFFPLAN_PREHANDOVER_CAP_FDI_PERCENT &&
      maxObservedPreHandoverPct <= OFFPLAN_PREHANDOVER_CAP_DOMESTIC_PERCENT
    ) {
      findings.push({
        source: "clause",
        ruleId: "re-offplan-fdi-developer-unconfirmed",
        category: "offplan_payment_caps",
        severity: "medium",
        line: 1,
        excerpt: `FDI wording detected outside seller identity block with pre-handover total ${maxObservedPreHandoverPct}% (> 50% FDI cap)`,
        statutoryRefs: ["29/2023/QH15 (Điều 25 Khoản 1)"],
        title: {
          en: "Foreign-invested (FDI) language detected outside seller identity block; verify whether 50% FDI pre-handover cap applies",
          vi: "Phát hiện thông tin vốn đầu tư nước ngoài (FDI) ngoài khối định danh Bên Bán; cần xác minh trần 50% trước bàn giao",
        },
        riskSummary: {
          en: `Pre-handover payment (${maxObservedPreHandoverPct}%) complies with the 70% domestic cap but exceeds the 50% cap for foreign-invested (FDI) economic organizations under Art. 25(1) Law 29/2023/QH15.`,
          vi: `Tỷ lệ thanh toán trước bàn giao (${maxObservedPreHandoverPct}%) phù hợp trần 70% trong nước nhưng vượt trần 50% đối với tổ chức kinh tế có vốn đầu tư nước ngoài theo Khoản 1 Điều 25 Luật 29/2023/QH15.`,
        },
        remediation: {
          en: "Confirm the seller's Enterprise Registration Certificate (domestic vs. FDI) and cap pre-handover payments at <= 50% if FDI.",
          vi: "Xác minh Giấy chứng nhận đăng ký doanh nghiệp của Bên Bán (trong nước hay FDI) và giữ mức thu trước bàn giao <= 50% nếu là tổ chức kinh tế có vốn đầu tư nước ngoài.",
        },
      });
    }

    const missingCaps = [];
    if (!hasEvaluatedDepositCap) missingCaps.push("deposit_percent (<= 5%, Art. 23(5))");
    if (!hasSalesEligibilityEvidence && !hasExplicitMissingEligibility) {
      missingCaps.push("has_sales_eligibility_notice (Art. 24(4))");
    }
    if (!isDepositOnlyDoc) {
      if (!hasEvaluatedInitialCap) missingCaps.push("initial_payment_percent (<= 30%, Art. 25(1))");
      if (
        detectedDepositPct > 0 &&
        maxObservedInitialPct > 0 &&
        !hasInitialDepositInclusionClarity
      ) {
        missingCaps.push("initial_payment_includes_deposit (Art. 25(1))");
      }
      if (!hasEvaluatedPreHandoverCap) {
        missingCaps.push("pre_handover_cumulative_percent (<= 70%/50%, Art. 25(1)-(2))");
      }
      if (!hasEvaluatedPreLurcCap) missingCaps.push("pre_lurc_cumulative_percent (<= 95%, Art. 25(3))");
      if (!hasBankGuaranteeEvidence && !hasExplicitMissingBankGuarantee) {
        missingCaps.push("bank_guarantee_offered (Art. 26)");
      }
    }

    if (hasUnresolvedVndOnlyOffPlanClause || missingCaps.length > 0) {
      findings.push({
        source: "clause",
        ruleId: "re-offplan-insufficient-data",
        category: "offplan_data_completeness",
        severity: "medium",
        line: 1,
        excerpt: hasUnresolvedVndOnlyOffPlanClause
          ? "Off-plan deposit/installment stated in VND without verifiable total contract price"
          : `Unverifiable off-plan payment caps: ${missingCaps.join(", ")}`,
        statutoryRefs: ["29/2023/QH15 (Điều 23 Khoản 5, Điều 25)"],
        title: {
          en: "Off-plan contract lacks verifiable payment-cap percentages (fail-closed WARN)",
          vi: "Hợp đồng hình thành trong tương lai thiếu tỷ lệ % tiến độ thanh toán để xác minh trần luật định (cảnh báo fail-closed)",
        },
        riskSummary: {
          en: "Off-plan real estate contracts cannot pass as ALLOW unless statutory deposit (<= 5%), initial (<= 30%), pre-handover (<= 70%/50%), and pre-LURC (<= 95%) caps are explicitly verifiable.",
          vi: "Hợp đồng mua bán/thuê mua nhà ở hình thành trong tương lai không thể đạt ALLOW nếu thiếu thông tin để xác minh đầy đủ trần đặt cọc (<= 5%), đợt 1 (<= 30%), trước bàn giao (<= 70%/50%) và trước sổ hồng (<= 95%).",
        },
        remediation: {
          en: "State explicit payment percentages (or both exact VND amounts and total contract sale price) for every statutory off-plan milestone.",
          vi: "Ghi rõ tỷ lệ % thanh toán (hoặc đồng thời ghi rõ giá bán và số tiền từng đợt bằng VNĐ) cho tất cả mốc luật định.",
        },
      });
    }
  }

  return findings;
}

function validatePercentField(value, fieldName, idx) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new Error(`transactions[${idx}].${fieldName} must be a finite number between 0 and 100`);
  }
  return value;
}

function validateTransactionRecord(raw, idx, batchAsOf, { overrideAsOfDate = null } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`transactions[${idx}] must be a JSON object`);
  }
  const rawTxId = typeof raw.transaction_id === "string" ? raw.transaction_id.trim() : "";
  if (!rawTxId || ASCII_CONTROL_RE.test(rawTxId)) {
    throw new Error(
      `transactions[${idx}].transaction_id must be a non-empty string without control characters`
    );
  }
  const transaction_id = rawTxId.slice(0, 128);
  const project_name =
    typeof raw.project_name === "string" && raw.project_name.trim()
      ? raw.project_name.replace(/[\u0000-\u001F\u007F]+/g, " ").trim().slice(0, 200)
      : transaction_id;

  const transaction_type =
    typeof raw.transaction_type === "string" ? raw.transaction_type.trim() : "";
  if (!TRANSACTION_TYPE_SET.has(transaction_type)) {
    throw new Error(
      `transactions[${idx}].transaction_type "${transaction_type}" is invalid (expected ${TRANSACTION_TYPES.join("|")})`
    );
  }

  const developer_type =
    raw.developer_type === undefined || raw.developer_type === null
      ? null
      : typeof raw.developer_type === "string"
        ? raw.developer_type.trim()
        : "";
  if (developer_type !== null && !DEVELOPER_TYPE_SET.has(developer_type)) {
    throw new Error(
      `transactions[${idx}].developer_type "${developer_type}" is invalid (expected ${DEVELOPER_TYPES.join("|")})`
    );
  }

  const is_real_estate_enterprise =
    raw.is_real_estate_enterprise === undefined
      ? developer_type !== "individual"
      : typeof raw.is_real_estate_enterprise === "boolean"
        ? raw.is_real_estate_enterprise
        : (() => {
            throw new Error(`transactions[${idx}].is_real_estate_enterprise must be a boolean`);
          })();

  if (
    typeof raw.contract_value_vnd !== "number" ||
    !Number.isFinite(raw.contract_value_vnd) ||
    raw.contract_value_vnd < 0 ||
    raw.contract_value_vnd > MAX_CONTRACT_VALUE_VND
  ) {
    throw new Error(
      `transactions[${idx}].contract_value_vnd must be a finite number between 0 and ${MAX_CONTRACT_VALUE_VND}`
    );
  }

  const deposit_percent = validatePercentField(raw.deposit_percent, "deposit_percent", idx);
  const initial_payment_percent = validatePercentField(
    raw.initial_payment_percent,
    "initial_payment_percent",
    idx
  );
  const initial_payment_includes_deposit =
    raw.initial_payment_includes_deposit === undefined ||
    raw.initial_payment_includes_deposit === null
      ? null
      : typeof raw.initial_payment_includes_deposit === "boolean"
        ? raw.initial_payment_includes_deposit
        : (() => {
            throw new Error(
              `transactions[${idx}].initial_payment_includes_deposit must be a boolean`
            );
          })();
  const pre_handover_cumulative_percent = validatePercentField(
    raw.pre_handover_cumulative_percent,
    "pre_handover_cumulative_percent",
    idx
  );
  const pre_lurc_cumulative_percent = validatePercentField(
    raw.pre_lurc_cumulative_percent,
    "pre_lurc_cumulative_percent",
    idx
  );

  const payment_method =
    raw.payment_method === undefined || raw.payment_method === null
      ? null
      : typeof raw.payment_method === "string"
        ? raw.payment_method.trim()
        : "";
  if (payment_method !== null && !PAYMENT_METHOD_SET.has(payment_method)) {
    throw new Error(
      `transactions[${idx}].payment_method "${payment_method}" is invalid (expected ${PAYMENT_METHODS.join("|")})`
    );
  }

  let cash_amount_vnd = null;
  if (raw.cash_amount_vnd !== undefined && raw.cash_amount_vnd !== null) {
    if (
      typeof raw.cash_amount_vnd !== "number" ||
      !Number.isFinite(raw.cash_amount_vnd) ||
      raw.cash_amount_vnd < 0 ||
      raw.cash_amount_vnd > MAX_CONTRACT_VALUE_VND
    ) {
      throw new Error(
        `transactions[${idx}].cash_amount_vnd must be a finite number between 0 and ${MAX_CONTRACT_VALUE_VND}`
      );
    }
    cash_amount_vnd = raw.cash_amount_vnd;
  }

  if (payment_method === "bank_transfer" && cash_amount_vnd !== null && cash_amount_vnd > 0) {
    throw new Error(
      `transactions[${idx}]: contradictory payment_method "bank_transfer" with positive cash_amount_vnd (${cash_amount_vnd})`
    );
  }
  if (
    (payment_method === "cash" || payment_method === "mixed_cash_bank") &&
    cash_amount_vnd !== null &&
    cash_amount_vnd === 0
  ) {
    throw new Error(
      `transactions[${idx}]: contradictory payment_method "${payment_method}" with cash_amount_vnd=0`
    );
  }

  const optionalNullableBool = (val, name) => {
    if (val === undefined || val === null) return null;
    if (typeof val !== "boolean") {
      throw new Error(`transactions[${idx}].${name} must be a boolean or null`);
    }
    return val;
  };
  const has_sales_eligibility_notice = optionalNullableBool(
    raw.has_sales_eligibility_notice,
    "has_sales_eligibility_notice"
  );
  const bank_guarantee_offered = optionalNullableBool(
    raw.bank_guarantee_offered,
    "bank_guarantee_offered"
  );
  const deposit_before_eligibility =
    raw.deposit_before_eligibility === undefined
      ? false
      : typeof raw.deposit_before_eligibility === "boolean"
        ? raw.deposit_before_eligibility
        : (() => {
            throw new Error(`transactions[${idx}].deposit_before_eligibility must be a boolean`);
          })();

  const as_of_date = overrideAsOfDate
    ? overrideAsOfDate
    : raw.as_of_date
      ? validateIsoDate(raw.as_of_date, `transactions[${idx}].as_of_date`)
      : batchAsOf;

  const cited_documents = [];
  if (raw.cited_documents !== undefined) {
    if (!Array.isArray(raw.cited_documents) || raw.cited_documents.length > 50) {
      throw new Error(`transactions[${idx}].cited_documents must be an array of <= 50 strings`);
    }
    for (let j = 0; j < raw.cited_documents.length; j += 1) {
      const entry = raw.cited_documents[j];
      if (typeof entry !== "string" || !entry.trim() || entry.trim().length > 256) {
        throw new Error(
          `transactions[${idx}].cited_documents[${j}] must be a 1..256 character string`
        );
      }
      cited_documents.push(entry.trim());
    }
  }

  return {
    transaction_id,
    project_name,
    transaction_type,
    developer_type,
    is_real_estate_enterprise,
    contract_value_vnd: raw.contract_value_vnd,
    deposit_percent,
    initial_payment_percent,
    initial_payment_includes_deposit,
    pre_handover_cumulative_percent,
    pre_lurc_cumulative_percent,
    payment_method,
    cash_amount_vnd,
    has_sales_eligibility_notice,
    deposit_before_eligibility,
    bank_guarantee_offered,
    as_of_date,
    cited_documents,
  };
}

/**
 * Evaluates statutory Vietnam real estate & VAT cashless compliance rules for a single structured transaction.
 */
export function evaluateTransactionCompliance(tx) {
  const findings = [];
  const postTripleLaw = tx.as_of_date >= TRIPLE_LAW_EFFECTIVE_DATE;
  const postVat2025 = tx.as_of_date >= VAT_48_2024_EFFECTIVE_DATE;
  const isOffPlan =
    tx.transaction_type === "off_plan_sale" ||
    tx.transaction_type === "off_plan_lease_purchase" ||
    tx.transaction_type === "deposit_off_plan";

  if (isOffPlan) {
    const pushMissingFieldFinding = (fieldName, basis) => {
      findings.push({
        source: "transaction",
        ruleId: "re-offplan-insufficient-data",
        category: "offplan_data_completeness",
        severity: "medium",
        line: 1,
        transactionId: tx.transaction_id,
        excerpt: `${tx.transaction_id}: missing required off-plan field "${fieldName}"`,
        statutoryRefs: [basis],
        title: {
          en: `[${tx.transaction_id}] Missing required off-plan compliance field "${fieldName}" (fail-closed WARN)`,
          vi: `[${tx.transaction_id}] Thiếu trường dữ liệu tuân thủ nhà ở hình thành trong tương lai "${fieldName}" (cảnh báo fail-closed)`,
        },
        riskSummary: {
          en: `Cannot verify ${basis} compliance because "${fieldName}" was omitted or null; off-plan transactions cannot pass as ALLOW without explicit compliance data.`,
          vi: `Không thể xác minh tuân thủ ${basis} vì trường "${fieldName}" bị bỏ trống hoặc null; giao dịch hình thành trong tương lai không thể đạt ALLOW khi thiếu dữ liệu.`,
        },
        remediation: {
          en: `Provide an explicit value for "${fieldName}" in the transaction record and re-run the compliance gate.`,
          vi: `Bổ sung giá trị rõ ràng cho trường "${fieldName}" trong hồ sơ giao dịch và chạy lại kiểm tra.`,
        },
      });
    };

    // 1. Pre-eligibility deposit or missing sales eligibility notice (Art. 23(5) & Art. 24 Law 29/2023/QH15)
    if (tx.deposit_before_eligibility) {
      findings.push({
        source: "transaction",
        ruleId: "re-offplan-deposit-before-eligibility",
        category: "offplan_payment_caps",
        severity: postTripleLaw ? "critical" : "medium",
        line: 1,
        transactionId: tx.transaction_id,
        excerpt: `${tx.transaction_id}: deposit_before_eligibility=true (as_of=${tx.as_of_date})`,
        statutoryRefs: ["29/2023/QH15 (Điều 23 Khoản 5, Điều 24)"],
        title: {
          en: `[${tx.transaction_id}] Deposit collected prior to off-plan sales eligibility`,
          vi: `[${tx.transaction_id}] Thu tiền đặt cọc trước khi dự án đủ điều kiện đưa vào kinh doanh`,
        },
        riskSummary: {
          en: postTripleLaw
            ? "Art. 23(5) Law 29/2023/QH15 prohibits collecting off-plan deposits until housing satisfies all Art. 24 conditions."
            : "Transition advisory: from 2024-08-01, Art. 23(5) Law 29/2023/QH15 prohibits deposits prior to Art. 24 eligibility.",
          vi: postTripleLaw
            ? "Khoản 5 Điều 23 Luật 29/2023/QH15 chỉ cho phép thu tiền đặt cọc khi nhà ở, công trình đã đủ điều kiện đưa vào kinh doanh theo Điều 24."
            : "Cảnh báo chuyển tiếp: từ 01/08/2024, Khoản 5 Điều 23 Luật 29/2023/QH15 cấm thu cọc trước khi đủ điều kiện kinh doanh.",
        },
        remediation: {
          en: "Suspend deposit collection until provincial housing authority confirms eligibility under Art. 24(4).",
          vi: "Tạm dừng thu tiền đặt cọc cho đến khi có văn bản thông báo đủ điều kiện của Sở Xây dựng theo Khoản 4 Điều 24.",
        },
      });
    }

    if (tx.has_sales_eligibility_notice === null) {
      pushMissingFieldFinding("has_sales_eligibility_notice", "29/2023/QH15 (Điều 24 Khoản 4)");
    } else if (tx.has_sales_eligibility_notice === false) {
      findings.push({
        source: "transaction",
        ruleId: "re-offplan-eligibility-notice-missing",
        category: "offplan_eligibility",
        severity: "critical",
        line: 1,
        transactionId: tx.transaction_id,
        excerpt: `${tx.transaction_id}: has_sales_eligibility_notice=false`,
        statutoryRefs: postTripleLaw
          ? ["29/2023/QH15 (Điều 24 Khoản 4)"]
          : ["66/2014/QH13 (Điều 55 Khoản 2)"],
        title: {
          en: `[${tx.transaction_id}] Missing provincial housing authority written notice of off-plan sales eligibility`,
          vi: `[${tx.transaction_id}] Thiếu văn bản thông báo đủ điều kiện bán nhà ở hình thành trong tương lai của Sở Xây dựng`,
        },
        riskSummary: {
          en: "Before selling or lease-purchasing off-plan housing, the developer must obtain a written notice of statutory eligibility from the provincial real estate business management authority.",
          vi: "Trước khi bán, cho thuê mua nhà ở hình thành trong tương lai, chủ đầu tư phải có văn bản thông báo nhà ở đủ điều kiện được bán, cho thuê mua của cơ quan quản lý nhà nước về kinh doanh bất động sản cấp tỉnh.",
        },
        remediation: {
          en: "Obtain and archive the provincial authority's written sales eligibility notice before executing the contract.",
          vi: "Hoàn tất thủ tục xin văn bản thông báo đủ điều kiện của Sở Xây dựng trước khi ký hợp đồng.",
        },
      });
    }

    // 2. Deposit cap <= 5% (Art. 23(5) Law 29/2023/QH15)
    if (tx.deposit_percent === null) {
      pushMissingFieldFinding("deposit_percent", "29/2023/QH15 (Điều 23 Khoản 5)");
    } else if (tx.deposit_percent > OFFPLAN_DEPOSIT_CAP_PERCENT) {
      findings.push({
        source: "transaction",
        ruleId: postTripleLaw ? "re-offplan-deposit-cap" : "re-offplan-deposit-cap-transition",
        category: "offplan_payment_caps",
        severity: postTripleLaw ? "critical" : "medium",
        line: 1,
        transactionId: tx.transaction_id,
        excerpt: `${tx.transaction_id}: deposit_percent=${tx.deposit_percent}% > ${OFFPLAN_DEPOSIT_CAP_PERCENT}% (as_of=${tx.as_of_date})`,
        statutoryRefs: ["29/2023/QH15 (Điều 23 Khoản 5)"],
        title: {
          en: `[${tx.transaction_id}] Off-plan deposit (${tx.deposit_percent}%) exceeds 5% statutory ceiling`,
          vi: `[${tx.transaction_id}] Tiền đặt cọc (${tx.deposit_percent}%) vượt trần luật định 5%`,
        },
        riskSummary: {
          en: postTripleLaw
            ? "Art. 23(5) Law 29/2023/QH15 caps developer off-plan deposits at <= 5% of sale/lease-purchase price from 2024-08-01."
            : "Transition advisory: from 2024-08-01, Art. 23(5) Law 29/2023/QH15 caps off-plan deposits at <= 5%.",
          vi: postTripleLaw
            ? "Khoản 5 Điều 23 Luật 29/2023/QH15 giới hạn tiền đặt cọc không quá 5% giá bán, cho thuê mua từ ngày 01/08/2024."
            : "Cảnh báo chuyển tiếp: từ 01/08/2024, Khoản 5 Điều 23 Luật 29/2023/QH15 giới hạn tiền đặt cọc không quá 5%.",
        },
        remediation: {
          en: "Reduce deposit_percent to <= 5%.",
          vi: "Điều chỉnh tỷ lệ đặt cọc xuống <= 5%.",
        },
      });
    }

    // 3. Initial installment <= 30% including deposit (Art. 25(1) Law 29/2023/QH15)
    if (tx.transaction_type !== "deposit_off_plan") {
      if (tx.initial_payment_percent === null) {
        pushMissingFieldFinding("initial_payment_percent", "29/2023/QH15 (Điều 25 Khoản 1)");
      } else {
        const depositForSum = tx.deposit_percent ?? 0;
        if (
          depositForSum > 0 &&
          tx.initial_payment_percent > 0 &&
          tx.initial_payment_includes_deposit === null
        ) {
          pushMissingFieldFinding(
            "initial_payment_includes_deposit",
            "29/2023/QH15 (Điều 25 Khoản 1)"
          );
        }
        const effectiveInitial =
          tx.initial_payment_includes_deposit === false
            ? tx.initial_payment_percent + depositForSum
            : Math.max(tx.initial_payment_percent, depositForSum);
        if (effectiveInitial > OFFPLAN_INITIAL_PAYMENT_CAP_PERCENT) {
          const isOnlyDepositAdditivePreCutover =
            !postTripleLaw && tx.initial_payment_percent <= OFFPLAN_INITIAL_PAYMENT_CAP_PERCENT;
          findings.push({
            source: "transaction",
            ruleId: "re-offplan-initial-payment-cap",
            category: "offplan_payment_caps",
            severity: isOnlyDepositAdditivePreCutover ? "medium" : "critical",
            line: 1,
            transactionId: tx.transaction_id,
            excerpt: `${tx.transaction_id}: initial_payment_percent=${tx.initial_payment_percent}%, deposit_percent=${depositForSum}%, includes_deposit=${tx.initial_payment_includes_deposit} => effective=${effectiveInitial}% > ${OFFPLAN_INITIAL_PAYMENT_CAP_PERCENT}%`,
            statutoryRefs: postTripleLaw
              ? ["29/2023/QH15 (Điều 25 Khoản 1)"]
              : ["66/2014/QH13 (Điều 57)", "29/2023/QH15 (Điều 25 Khoản 1)"],
            title: {
              en: `[${tx.transaction_id}] Initial installment (${effectiveInitial}% incl. deposit) exceeds 30% statutory cap`,
              vi: `[${tx.transaction_id}] Thanh toán lần đầu (${effectiveInitial}% bao gồm tiền đặt cọc) vượt trần 30%`,
            },
            riskSummary: {
              en: "Art. 25(1) Law 29/2023/QH15 caps the first payment at <= 30% of contract value, explicitly including the deposit.",
              vi: "Khoản 1 Điều 25 Luật 29/2023/QH15 quy định thanh toán lần đầu không quá 30% giá trị hợp đồng bao gồm cả tiền đặt cọc.",
            },
            remediation: {
              en: "Ensure first payment (including deposit) stays <= 30% of contract value.",
              vi: "Bảo đảm tổng thanh toán đợt 1 (đã gồm tiền đặt cọc) <= 30% giá trị hợp đồng.",
            },
          });
        }
      }

      // 4. Pre-handover cumulative cap (<= 70% domestic / <= 50% FDI; domestic lease-purchase <= 70% pre-2024-08-01, <= 50% post)
      if (tx.developer_type === null) {
        pushMissingFieldFinding("developer_type", "29/2023/QH15 (Điều 25 Khoản 1-2)");
      }
      if (tx.pre_handover_cumulative_percent === null) {
        pushMissingFieldFinding("pre_handover_cumulative_percent", "29/2023/QH15 (Điều 25 Khoản 1-2)");
      } else {
        const preHandoverCap =
          tx.developer_type === "fdi" ||
          (postTripleLaw && tx.transaction_type === "off_plan_lease_purchase")
            ? OFFPLAN_PREHANDOVER_CAP_FDI_PERCENT
            : OFFPLAN_PREHANDOVER_CAP_DOMESTIC_PERCENT;
        const isPreCutoverLeasePurchaseTransition =
          !postTripleLaw &&
          tx.developer_type !== "fdi" &&
          tx.transaction_type === "off_plan_lease_purchase" &&
          tx.pre_handover_cumulative_percent > OFFPLAN_PREHANDOVER_CAP_LEASE_PURCHASE_PERCENT &&
          tx.pre_handover_cumulative_percent <= OFFPLAN_PREHANDOVER_CAP_DOMESTIC_PERCENT;

        if (tx.pre_handover_cumulative_percent > preHandoverCap) {
          findings.push({
            source: "transaction",
            ruleId: "re-offplan-prehandover-cap",
            category: "offplan_payment_caps",
            severity: "critical",
            line: 1,
            transactionId: tx.transaction_id,
            excerpt: `${tx.transaction_id}: developer_type=${tx.developer_type}, transaction_type=${tx.transaction_type}, pre_handover_cumulative_percent=${tx.pre_handover_cumulative_percent}% > ${preHandoverCap}%`,
            statutoryRefs: postTripleLaw
              ? ["29/2023/QH15 (Điều 25 Khoản 1, Khoản 2)"]
              : ["66/2014/QH13 (Điều 57 Khoản 1)"],
            title: {
              en: `[${tx.transaction_id}] Pre-handover cumulative payment (${tx.pre_handover_cumulative_percent}%) exceeds ${preHandoverCap}% statutory cap`,
              vi: `[${tx.transaction_id}] Tổng thanh toán trước bàn giao (${tx.pre_handover_cumulative_percent}%) vượt trần luật định ${preHandoverCap}%`,
            },
            riskSummary: {
              en: "Art. 25(1)-(2) Law 29/2023/QH15 caps pre-handover payments at <= 70% (domestic off-plan sale) and <= 50% (FDI developer or off-plan lease-purchase).",
              vi: "Khoản 1 & 2 Điều 25 Luật 29/2023/QH15 giới hạn tổng thanh toán trước bàn giao <= 70% (chủ đầu tư trong nước) và <= 50% (chủ đầu tư FDI hoặc hợp đồng thuê mua).",
            },
            remediation: {
              en: `Reduce pre_handover_cumulative_percent to <= ${preHandoverCap}%.`,
              vi: `Điều chỉnh tỷ lệ thanh toán lũy kế trước bàn giao xuống <= ${preHandoverCap}%.`,
            },
          });
        } else if (isPreCutoverLeasePurchaseTransition) {
          findings.push({
            source: "transaction",
            ruleId: "re-offplan-prehandover-cap-transition",
            category: "offplan_payment_caps",
            severity: "medium",
            line: 1,
            transactionId: tx.transaction_id,
            excerpt: `${tx.transaction_id}: domestic off_plan_lease_purchase pre_handover=${tx.pre_handover_cumulative_percent}% (pre-2024-08-01 transition)`,
            statutoryRefs: ["66/2014/QH13 (Điều 57 Khoản 1)", "29/2023/QH15 (Điều 25 Khoản 2)"],
            title: {
              en: `[${tx.transaction_id}] Domestic lease-purchase pre-handover payment (${tx.pre_handover_cumulative_percent}%) will breach 50% cap from 2024-08-01`,
              vi: `[${tx.transaction_id}] Thanh toán trước bàn giao thuê mua trong nước (${tx.pre_handover_cumulative_percent}%) sẽ vượt trần 50% từ 01/08/2024`,
            },
            riskSummary: {
              en: "Transition advisory: Law 66/2014/QH13 Art. 57 permitted up to 70% for domestic lease-purchase, whereas Art. 25(2) Law 29/2023/QH15 lowers the cap to <= 50% from 2024-08-01.",
              vi: "Cảnh báo chuyển tiếp: Điều 57 Luật 66/2014/QH13 cho phép đến 70%, nhưng Khoản 2 Điều 25 Luật 29/2023/QH15 hạ trần thuê mua xuống <= 50% từ 01/08/2024.",
            },
            remediation: {
              en: "Cap lease-purchase pre-handover collections at <= 50% for contracts executed on/after 2024-08-01.",
              vi: "Điều chỉnh tỷ lệ thu thuê mua trước bàn giao xuống <= 50% cho hợp đồng ký từ 01/08/2024.",
            },
          });
        }
      }

      // 5. Pre-LURC / pink-book cap (<= 95%, Art. 25(3))
      if (tx.pre_lurc_cumulative_percent === null) {
        pushMissingFieldFinding("pre_lurc_cumulative_percent", "29/2023/QH15 (Điều 25 Khoản 3)");
      } else if (tx.pre_lurc_cumulative_percent > OFFPLAN_PRE_LURC_CAP_PERCENT) {
        findings.push({
          source: "transaction",
          ruleId: "re-offplan-pre-lurc-cap",
          category: "offplan_payment_caps",
          severity: "critical",
          line: 1,
          transactionId: tx.transaction_id,
          excerpt: `${tx.transaction_id}: pre_lurc_cumulative_percent=${tx.pre_lurc_cumulative_percent}% > ${OFFPLAN_PRE_LURC_CAP_PERCENT}%`,
          statutoryRefs: postTripleLaw
            ? ["29/2023/QH15 (Điều 25 Khoản 3)"]
            : ["66/2014/QH13 (Điều 57 Khoản 1)"],
          title: {
            en: `[${tx.transaction_id}] Pre-LURC/pink-book cumulative payment (${tx.pre_lurc_cumulative_percent}%) exceeds 95% statutory cap`,
            vi: `[${tx.transaction_id}] Tổng thanh toán trước khi cấp sổ hồng (${tx.pre_lurc_cumulative_percent}%) vượt trần 95%`,
          },
          riskSummary: {
            en: "Art. 25(3) Law 29/2023/QH15 limits total collections prior to LURC/pink-book issuance to <= 95% of contract value.",
            vi: "Khoản 3 Điều 25 Luật 29/2023/QH15 giới hạn tổng số tiền thu trước khi cấp Giấy chứng nhận (sổ hồng) không quá 95% giá trị hợp đồng.",
          },
          remediation: {
            en: "Cap pre_lurc_cumulative_percent at <= 95% and collect the final >= 5% upon LURC issuance.",
            vi: "Giữ tỷ lệ thu trước khi cấp Giấy chứng nhận <= 95% và chỉ thu >= 5% còn lại khi bàn giao sổ hồng.",
          },
        });
      }

      // 6. Bank guarantee offer check (Art. 26 Law 29/2023/QH15)
      if (tx.bank_guarantee_offered === null) {
        pushMissingFieldFinding("bank_guarantee_offered", "29/2023/QH15 (Điều 26)");
      } else if (tx.bank_guarantee_offered === false) {
        findings.push({
          source: "transaction",
          ruleId: "re-offplan-bank-guarantee",
          category: "offplan_bank_guarantee",
          severity: "high",
          line: 1,
          transactionId: tx.transaction_id,
          excerpt: `${tx.transaction_id}: bank_guarantee_offered=false`,
          statutoryRefs: postTripleLaw
            ? ["29/2023/QH15 (Điều 26)"]
            : ["66/2014/QH13 (Điều 56)"],
          title: {
            en: `[${tx.transaction_id}] Developer did not obtain/offer off-plan housing bank guarantee`,
            vi: `[${tx.transaction_id}] Chủ đầu tư chưa có chấp thuận/cung cấp lựa chọn bảo lãnh ngân hàng`,
          },
          riskSummary: {
            en: "Art. 26 Law 29/2023/QH15 requires developers of off-plan housing to secure commercial bank guarantee approval and provide buyers a written option to accept or waive the guarantee.",
            vi: "Điều 26 Luật 29/2023/QH15 yêu cầu chủ đầu tư nhà ở hình thành trong tương lai có văn bản chấp thuận cấp bảo lãnh của ngân hàng và cung cấp quyền lựa chọn bằng văn bản cho bên mua.",
          },
          remediation: {
            en: "Secure bank guarantee approval from an eligible commercial bank in Vietnam and record the buyer's written choice.",
            vi: "Xin chấp thuận cấp bảo lãnh tại ngân hàng thương mại đủ điều kiện và lưu văn bản lựa chọn của bên mua.",
          },
        });
      }
    }
  }

  // 7. Non-cash bank payment checks (Art. 48 Law 29/2023/QH15 & Law 48/2024/QH15 5M VND VAT threshold)
  if (tx.payment_method === null) {
    findings.push({
      source: "transaction",
      ruleId: "re-payment-method-missing",
      category: "non_cash_payment",
      severity: "medium",
      line: 1,
      transactionId: tx.transaction_id,
      excerpt: `${tx.transaction_id}: payment_method omitted`,
      statutoryRefs: ["29/2023/QH15 (Điều 48 Khoản 2)", "48/2024/QH15 (Điều 14 Khoản 2 Điểm b)"],
      title: {
        en: `[${tx.transaction_id}] Missing required "payment_method" field (fail-closed WARN)`,
        vi: `[${tx.transaction_id}] Thiếu trường "payment_method" bắt buộc để xác minh thanh toán không dùng tiền mặt`,
      },
      riskSummary: {
        en: "Cannot verify Art. 48 Law 29/2023/QH15 bank-transfer mandate or Law 48/2024/QH15 5,000,000 VND VAT cashless compliance when payment_method is omitted.",
        vi: "Không thể xác minh tuân thủ Điều 48 Luật 29/2023/QH15 và ngưỡng không dùng tiền mặt 5.000.000 đồng của Luật 48/2024/QH15 khi bỏ trống payment_method.",
      },
      remediation: {
        en: 'Specify explicit payment_method ("bank_transfer", "cash", or "mixed_cash_bank") and re-run.',
        vi: 'Khai báo rõ payment_method ("bank_transfer", "cash", hoặc "mixed_cash_bank") và chạy lại kiểm tra.',
      },
    });
  }

  const usesCash =
    tx.payment_method === "cash" ||
    tx.payment_method === "mixed_cash_bank" ||
    (tx.cash_amount_vnd !== null && tx.cash_amount_vnd > 0);
  const effectiveMethodLabel = tx.payment_method || "cash_amount_specified";
  if (usesCash) {
    if (tx.is_real_estate_enterprise) {
      findings.push({
        source: "transaction",
        ruleId: "re-non-cash-bank-payment-required",
        category: "non_cash_payment",
        severity: postTripleLaw ? "critical" : "medium",
        line: 1,
        transactionId: tx.transaction_id,
        excerpt: `${tx.transaction_id}: is_real_estate_enterprise=true, payment_method=${effectiveMethodLabel}, cash_amount_vnd=${tx.cash_amount_vnd ?? tx.contract_value_vnd} (as_of=${tx.as_of_date})`,
        statutoryRefs: ["29/2023/QH15 (Điều 48 Khoản 2)"],
        title: {
          en: `[${tx.transaction_id}] Real estate business enterprise transaction uses "${effectiveMethodLabel}" instead of mandatory bank transfer`,
          vi: `[${tx.transaction_id}] Giao dịch của doanh nghiệp kinh doanh BĐS dùng phương thức "${effectiveMethodLabel}" trái quy định chuyển khoản bắt buộc`,
        },
        riskSummary: {
          en: postTripleLaw
            ? "Art. 48(2) Law 29/2023/QH15 (effective 2024-08-01) mandates that real estate project investors and real estate business/service enterprises receive all contract payments via lawful bank accounts in Vietnam."
            : "Transition advisory: from 2024-08-01, Art. 48(2) Law 29/2023/QH15 mandates bank-account payment for real estate enterprise receipts.",
          vi: postTripleLaw
            ? "Khoản 2 Điều 48 Luật 29/2023/QH15 (hiệu lực 01/08/2024) bắt buộc chủ đầu tư dự án và doanh nghiệp kinh doanh BĐS nhận tiền thanh toán qua tài khoản ngân hàng hoạt động hợp pháp tại Việt Nam."
            : "Cảnh báo chuyển tiếp: từ 01/08/2024, Khoản 2 Điều 48 Luật 29/2023/QH15 bắt buộc thanh toán qua tài khoản ngân hàng.",
        },
        remediation: {
          en: "Switch payment_method to bank_transfer via a licensed credit institution or foreign bank branch in Vietnam.",
          vi: "Chuyển phương thức thanh toán sang chuyển khoản ngân hàng (bank_transfer) qua tổ chức tín dụng hợp pháp tại Việt Nam.",
        },
      });
    }

    const cashAmount =
      tx.cash_amount_vnd !== null ? tx.cash_amount_vnd : tx.contract_value_vnd;
    const activeThreshold = postVat2025
      ? VAT_CASHLESS_THRESHOLD_2025_VND
      : VAT_CASHLESS_THRESHOLD_LEGACY_VND;
    if (cashAmount >= activeThreshold) {
      findings.push({
        source: "transaction",
        ruleId: "vat-48-2024-cashless-threshold",
        category: "tax_vat_cashless",
        severity: "high",
        line: 1,
        transactionId: tx.transaction_id,
        excerpt: `${tx.transaction_id}: payment_method=${tx.payment_method}, cash_amount_vnd=${cashAmount} >= ${activeThreshold} (as_of=${tx.as_of_date})`,
        statutoryRefs: postVat2025
          ? ["48/2024/QH15 (Điều 14 Khoản 2 Điểm b)", "181/2025/NĐ-CP"]
          : ["13/2008/QH12", "48/2024/QH15 (Điều 14 Khoản 2 Điểm b)"],
        title: {
          en: `[${tx.transaction_id}] Cash payment (${cashAmount.toLocaleString("en-US")} VND) breaches ${activeThreshold.toLocaleString("en-US")} VND VAT cashless threshold`,
          vi: `[${tx.transaction_id}] Thanh toán tiền mặt (${cashAmount.toLocaleString("en-US")} đồng) vi phạm ngưỡng ${activeThreshold.toLocaleString("en-US")} đồng để khấu trừ thuế GTGT`,
        },
        riskSummary: {
          en: postVat2025
            ? "Effective 2025-07-01, Law 48/2024/QH15 Art. 14(2)(b) and Decree 181/2025/NĐ-CP require non-cash payment vouchers for input VAT deduction on transactions >= 5,000,000 VND."
            : "Under Law 13/2008/QH12, cash payments >= 20,000,000 VND disqualify input VAT deduction (lowered to 5,000,000 VND from 2025-07-01 under Law 48/2024/QH15).",
          vi: postVat2025
            ? "Từ 01/07/2025, Luật Thuế GTGT 48/2024/QH15 và Nghị định 181/2025/NĐ-CP yêu cầu chứng từ không dùng tiền mặt cho giao dịch từ 5.000.000 đồng trở lên để được khấu trừ thuế GTGT đầu vào."
            : "Theo Luật 13/2008/QH12, thanh toán tiền mặt từ 20.000.000 đồng không được khấu trừ thuế GTGT (và từ 01/07/2025 Luật 48/2024/QH15 hạ ngưỡng xuống 5.000.000 đồng).",
        },
        remediation: {
          en: "Settle via non-cash bank transfer and retain bank payment vouchers for VAT compliance.",
          vi: "Thanh toán không dùng tiền mặt qua ngân hàng và lưu trữ chứng từ chuyển khoản để bảo toàn quyền khấu trừ thuế GTGT.",
        },
      });
    } else if (!postVat2025 && cashAmount >= VAT_CASHLESS_THRESHOLD_2025_VND) {
      findings.push({
        source: "transaction",
        ruleId: "vat-48-2024-cashless-threshold-transition",
        category: "tax_vat_cashless",
        severity: "medium",
        line: 1,
        transactionId: tx.transaction_id,
        excerpt: `${tx.transaction_id}: payment_method=${tx.payment_method}, cash_amount_vnd=${cashAmount} (5M..20M pre-2025-07-01)`,
        statutoryRefs: ["48/2024/QH15 (Điều 14 Khoản 2 Điểm b)", "181/2025/NĐ-CP"],
        title: {
          en: `[${tx.transaction_id}] Cash payment (${cashAmount.toLocaleString("en-US")} VND) will require non-cash vouchers from 2025-07-01 under Law 48/2024/QH15`,
          vi: `[${tx.transaction_id}] Khoản tiền mặt (${cashAmount.toLocaleString("en-US")} đồng) sẽ thuộc diện bắt buộc không dùng tiền mặt từ 01/07/2025 theo Luật 48/2024/QH15`,
        },
        riskSummary: {
          en: "Law 48/2024/QH15 lowers the VAT cashless threshold from 20,000,000 VND to 5,000,000 VND starting 2025-07-01.",
          vi: "Luật Thuế GTGT 48/2024/QH15 hạ ngưỡng chứng từ không dùng tiền mặt từ 20.000.000 đồng xuống 5.000.000 đồng từ ngày 01/07/2025.",
        },
        remediation: {
          en: "Transition contract payment terms to bank_transfer ahead of the 2025-07-01 effective date.",
          vi: "Chuyển đổi điều khoản thanh toán sang chuyển khoản ngân hàng trước mốc hiệu lực 01/07/2025.",
        },
      });
    }
  }

  return findings;
}

async function verifyCitationList(
  citations,
  { asOfDate, offline, client, maxAuditDurationMs = DEFAULT_AUDIT_DEADLINE_MS }
) {
  const computeRequestKey = (item) => {
    const key = item.canonicalUri || item.citedDocNumber || item.raw;
    const claimPart =
      item.kind === "canonical_uri" || item.batchDedupe
        ? "dedupe"
        : createHash("sha256")
            .update(String(item.claimText || "").slice(0, 1000))
            .digest("hex")
            .slice(0, 12);
    return `${item.kind}:${String(key).toLowerCase()}:${item.citedArticle || ""}:${item.asOfDate || asOfDate}:${claimPart}`;
  };

  if (!offline) {
    const uniqueRequestKeys = new Set(citations.map(computeRequestKey));
    if (uniqueRequestKeys.size > MAX_LIVE_CITATIONS_PER_AUDIT) {
      throw new Error(
        `Too many unique live citation checks (${uniqueRequestKeys.size}) for a single audit (maximum ${MAX_LIVE_CITATIONS_PER_AUDIT})`
      );
    }
  }
  const results = [];
  const upstreamErrors = [];
  const failureCache = new Map();
  const startedAt = Date.now();
  let consecutiveFailures = 0;

  const pushFailClosedResult = (item, itemDate, msg) => {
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
        transactionId: item.transactionId || null,
        transactionIndex: item.transactionIndex ?? null,
      }),
    });
  };

  for (const item of citations) {
    const itemDate = item.asOfDate || asOfDate;
    if (offline) {
      results.push(verifyCitationOffline(item, itemDate));
      continue;
    }

    const reqKey = computeRequestKey(item);
    if (failureCache.has(reqKey)) {
      pushFailClosedResult(item, itemDate, failureCache.get(reqKey));
      continue;
    }

    if (consecutiveFailures >= MAX_CONSECUTIVE_UPSTREAM_FAILURES) {
      pushFailClosedResult(
        item,
        itemDate,
        `Upstream circuit-breaker open after ${consecutiveFailures} consecutive DOS Legal API failures`
      );
      continue;
    }

    if (Date.now() - startedAt > maxAuditDurationMs) {
      pushFailClosedResult(
        item,
        itemDate,
        `Overall live audit deadline (${maxAuditDurationMs}ms) exceeded; failing closed`
      );
      continue;
    }

    try {
      if (item.kind === "canonical_uri") {
        results.push(await client.checkEffectiveness(item, itemDate));
      } else {
        results.push(await client.verifyCitation(item, itemDate));
      }
      consecutiveFailures = 0;
    } catch (err) {
      const msg = redactSecrets(err?.message || String(err), client.getSecretsToRedact());
      failureCache.set(reqKey, msg);
      consecutiveFailures += 1;
      pushFailClosedResult(item, itemDate, msg);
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
 * Audits a Vietnam real estate sale, deposit, lease, or land transfer contract (`.md` or `.txt`).
 */
export async function auditRealEstateDocument({
  filePath = null,
  content = null,
  filename = "inline-real-estate-contract.md",
  workspaceRoot = process.cwd(),
  asOfDate = null,
  offline = false,
  includeImpact = false,
  includeTemplates = false,
  entityProfile = { entity_type: "jsc" },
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
      throw new Error(`Unsupported real estate document format "${ext}" (expected .md or .txt)`);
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
    if (text.trim().length === 0) {
      throw new Error(`Document file "${filePath}" is empty or contains only whitespace`);
    }
    relPath = resolved.relPath;
    format = ext.slice(1);
    byteSize = st.size;
  } else if (typeof content === "string") {
    byteSize = Buffer.byteLength(content, "utf8");
    if (byteSize === 0 || content.trim().length === 0) {
      throw new Error("Document content must be a non-empty string");
    }
    if (byteSize > MAX_DOCUMENT_BYTES) {
      throw new Error(
        `Document content (${byteSize} bytes) exceeds maximum allowed (${MAX_DOCUMENT_BYTES} bytes)`
      );
    }
    text = content;
  } else {
    throw new Error("Either filePath or content is required to audit a real estate document");
  }

  const lines = text.split(/\r?\n/);
  const clauseFindings = evaluateRealEstateContractClauses(lines, effectiveAsOf);
  const extracted = extractLegalCitations(lines);

  const client = offline
    ? null
    : new DosLawRealEstateClient({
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
    const impactDateA = effectiveAsOf >= TRIPLE_LAW_EFFECTIVE_DATE ? "2024-07-31" : effectiveAsOf;
    if (offline) {
      complianceImpact = buildOfflineRealEstateImpact({
        docUri: "vn/luat/2023/29-2023-qh15",
        dateA: impactDateA,
        dateB: effectiveAsOf,
        entityProfile,
      });
    } else {
      try {
        complianceImpact = await client.assessComplianceImpact({
          docUri: "vn/luat/2023/29-2023-qh15",
          dateA: impactDateA,
          dateB: effectiveAsOf,
          entityProfile,
          domains: ["land", "real_estate", "housing"],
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
        items: OFFLINE_REAL_ESTATE_TEMPLATES,
      };
    } else {
      try {
        templates = await client.listTemplates({
          q: "hợp đồng mua bán nhà ở",
          domain: "real_estate",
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
      kind: "real_estate_document",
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
 * Audits a JSON real estate project / transaction batch against Vietnam Land Law 31/2024/QH15,
 * Housing Law 27/2023/QH15, Real Estate Business Law 29/2023/QH15, and VAT Law 48/2024/QH15.
 */
export async function auditProjectBatch({
  filePath = null,
  batch = null,
  workspaceRoot = process.cwd(),
  asOfDate = null,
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
  let rawBatch;
  let relPath = "inline-project-batch.json";

  if (filePath !== null && filePath !== undefined) {
    assertSafeWorkspaceRoot(workspaceRoot);
    const resolved = resolveSafeWorkspacePath(workspaceRoot, filePath, { mustExist: true });
    const ext = extname(resolved.absPath).toLowerCase();
    if (ext !== ".json") {
      throw new Error(`Unsupported project batch format "${ext}" (expected .json)`);
    }
    const st = statSync(resolved.absPath);
    if (!st.isFile()) {
      throw new Error(`Project batch path is not a regular file: "${filePath}"`);
    }
    if (st.size > MAX_DOCUMENT_BYTES) {
      throw new Error(
        `Batch file size (${st.size} bytes) exceeds maximum allowed (${MAX_DOCUMENT_BYTES} bytes)`
      );
    }
    try {
      rawBatch = JSON.parse(readFileSync(resolved.absPath, "utf8"));
    } catch {
      throw new Error(`Invalid JSON in project batch file "${filePath}"`);
    }
    relPath = resolved.relPath;
  } else if (batch !== null && batch !== undefined) {
    rawBatch = batch;
  } else {
    throw new Error("Either filePath or batch is required to audit a project batch");
  }

  const rawTransactions = Array.isArray(rawBatch)
    ? rawBatch
    : rawBatch && typeof rawBatch === "object" && Array.isArray(rawBatch.transactions)
      ? rawBatch.transactions
      : rawBatch && typeof rawBatch === "object" && Array.isArray(rawBatch.projects)
        ? rawBatch.projects
        : null;

  if (!rawTransactions || rawTransactions.length === 0) {
    throw new Error("Project batch must provide a non-empty transactions array");
  }
  if (rawTransactions.length > MAX_BATCH_TRANSACTIONS) {
    throw new Error(
      `Project batch size (${rawTransactions.length}) exceeds maximum allowed (${MAX_BATCH_TRANSACTIONS})`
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
      : "real-estate-batch";
  const entityProfile = sanitizeEntityProfile(
    rawBatch && typeof rawBatch === "object" ? rawBatch.entity_profile : null
  );

  const normalizedTransactions = rawTransactions.map((tx, idx) =>
    validateTransactionRecord(tx, idx, batchAsOf, {
      overrideAsOfDate: explicitOverrideAsOf,
    })
  );

  const seenIds = new Set();
  for (let idx = 0; idx < normalizedTransactions.length; idx += 1) {
    const id = normalizedTransactions[idx].transaction_id;
    if (seenIds.has(id)) {
      throw new Error(
        `Duplicate transaction_id "${id}" at transactions[${idx}]; transaction_id values must be unique`
      );
    }
    seenIds.add(id);
  }

  const client = offline
    ? null
    : new DosLawRealEstateClient({
        apiKey,
        baseUrl,
        allowLoopback,
        timeoutMs,
        fetchImpl,
      });

  const transactionReports = [];
  const allCitationInputs = [];
  const ruleFindingsByIndex = new Map();

  for (let idx = 0; idx < normalizedTransactions.length; idx += 1) {
    const tx = normalizedTransactions[idx];
    const txFindings = evaluateTransactionCompliance(tx);
    ruleFindingsByIndex.set(idx, txFindings);

    for (const rawDoc of tx.cited_documents) {
      const normalizedEntry = normalizeCitationText(rawDoc).trim();
      const extractedEntry = extractLegalCitations([normalizedEntry]);
      if (extractedEntry.all.length > 0) {
        for (const item of extractedEntry.all) {
          allCitationInputs.push({
            ...item,
            line: 1,
            transactionId: tx.transaction_id,
            transactionIndex: idx,
            batchDedupe: true,
            asOfDate: tx.as_of_date,
            claimText: `Transaction ${tx.transaction_id} (${tx.transaction_type}) cites ${item.citedDocNumber || item.canonicalUri || rawDoc}`,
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
            transactionId: tx.transaction_id,
            transactionIndex: idx,
            batchDedupe: true,
            asOfDate: tx.as_of_date,
            claimText: `Transaction ${tx.transaction_id} (${tx.transaction_type}) cites ${normalizedEntry}`,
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
            transactionId: tx.transaction_id,
            transactionIndex: idx,
            batchDedupe: true,
            asOfDate: tx.as_of_date,
            claimText: `Transaction ${tx.transaction_id} (${tx.transaction_type}) cites ${normalizedNum}`,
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

  for (let idx = 0; idx < normalizedTransactions.length; idx += 1) {
    const tx = normalizedTransactions[idx];
    const ruleFindings = ruleFindingsByIndex.get(idx) || [];
    const txCitationFindings = citationResult.findings.filter(
      (f) => f.transactionIndex === idx || (f.transactionIndex === undefined && f.transactionId === tx.transaction_id)
    );
    const txAllFindings = sortFindings([...ruleFindings, ...txCitationFindings]);
    const txHasUpstreamErr = txCitationFindings.some(
      (f) => f.ruleId === "upstream-verification-failed"
    );
    transactionReports.push({
      transaction_id: tx.transaction_id,
      project_name: tx.project_name,
      transaction_type: tx.transaction_type,
      developer_type: tx.developer_type,
      is_real_estate_enterprise: tx.is_real_estate_enterprise,
      contract_value_vnd: tx.contract_value_vnd,
      deposit_percent: tx.deposit_percent,
      initial_payment_percent: tx.initial_payment_percent,
      pre_handover_cumulative_percent: tx.pre_handover_cumulative_percent,
      pre_lurc_cumulative_percent: tx.pre_lurc_cumulative_percent,
      payment_method: tx.payment_method,
      as_of_date: tx.as_of_date,
      decision: computeDecision(txAllFindings, { hasUpstreamFailure: txHasUpstreamErr }),
      findings: txAllFindings,
      summary: summarizeFindings(txAllFindings),
    });
  }

  let complianceImpact = null;
  if (includeImpact) {
    const impactDateA = batchAsOf >= TRIPLE_LAW_EFFECTIVE_DATE ? "2024-07-31" : batchAsOf;
    if (offline) {
      complianceImpact = buildOfflineRealEstateImpact({
        docUri: "vn/luat/2023/29-2023-qh15",
        dateA: impactDateA,
        dateB: batchAsOf,
        entityProfile,
      });
    } else {
      try {
        complianceImpact = await client.assessComplianceImpact({
          docUri: "vn/luat/2023/29-2023-qh15",
          dateA: impactDateA,
          dateB: batchAsOf,
          entityProfile,
          domains: ["land", "real_estate", "housing"],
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
        items: OFFLINE_REAL_ESTATE_TEMPLATES,
      };
    } else {
      try {
        templates = await client.listTemplates({
          q: "hợp đồng mua bán nhà ở",
          domain: "real_estate",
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
    ...transactionReports.flatMap((t) => t.findings),
    ...extraFindings,
  ]);
  const decision = computeDecision(allFindings, {
    hasUpstreamFailure: upstreamErrors.length > 0,
  });

  const decisionCounts = {
    allow: transactionReports.filter((t) => t.decision === "ALLOW").length,
    warn: transactionReports.filter((t) => t.decision === "WARN").length,
    hold: transactionReports.filter((t) => t.decision === "HOLD").length,
  };

  const secretsToRedact = apiKey ? [apiKey] : [];
  return redactObjectDeep(
    {
      tool: { name: TOOL_NAME, version: PACKAGE_VERSION },
      kind: "project_batch",
      mode: offline ? "offline_dry_run" : "live",
      asOfDate: batchAsOf,
      decision,
      batch: {
        batchId,
        relPath,
        entityProfile,
        transactionCount: transactionReports.length,
        decisionCounts,
      },
      transactions: transactionReports,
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
 * Unified auto-detecting target auditor (`.json` -> project batch, `.md`/`.txt` -> real estate document).
 */
export async function auditRealEstateTarget(options) {
  const ext = extname(String(options?.filePath || "")).toLowerCase();
  if (ext === ".json") {
    return auditProjectBatch(options);
  }
  return auditRealEstateDocument(options);
}
