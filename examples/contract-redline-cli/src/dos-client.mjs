/**
 * Zero-dependency DOS Legal Core REST v1 citation & effectiveness verification client
 * (`https://api.dos.ai/v1/law`) plus deterministic offline fixtures for
 * `examples/contract-redline-cli`.
 *
 * Canonical REST v1 endpoints (per `docs/openapi-v1.yaml`):
 * - POST /v1/law/citations/verify
 * - POST /v1/law/effectiveness
 *
 * Includes #545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP (effective 2025-07-01),
 * PDPA Decree 13/2023/NĐ-CP -> Law 91/2025/QH15 & Decree 356/2025/NĐ-CP (2026-01-01),
 * and explicit VBHN (Văn bản hợp nhất) non-operative primary-source separation.
 *
 * @license Apache-2.0
 */

import { createHash } from "node:crypto";
import {
  buildLuatAppUriUrl,
  DEFAULT_DOS_LAW_BASE_URL,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  fetchJsonStrict,
  isConsolidatedVbhn,
  partitionOperativeAndVbhn,
  redactSecrets,
  sanitizeOfficialLegalUrl,
  validateCanonicalUri,
  validateDosLawBaseUrl,
  validateIsoDate,
  VBHN_WARNING,
} from "./security.mjs";

const VALID_VERIFY_VERDICTS = Object.freeze(
  new Set(["supported", "partially_supported", "contradicted", "not_found", "expired"])
);
const VALID_EFFECTIVENESS_STATUSES = Object.freeze(
  new Set(["effective", "amended", "expired", "not_yet_effective"])
);

export const OFFLINE_STATUTE_FIXTURES = Object.freeze({
  "01/2021/NĐ-CP": Object.freeze({
    doc_number: "01/2021/NĐ-CP",
    canonical_uri: "vn/nd/2021/01-nd-cp",
    title: "Nghị định về đăng ký doanh nghiệp",
    valid_from: "2021-01-04",
    expired_on: "2025-07-01",
    replaced_by_doc_number: "168/2025/NĐ-CP",
    replaced_by_uri: "vn/nd/2025/168-nd-cp",
    is_vbhn: false,
  }),
  "168/2025/NĐ-CP": Object.freeze({
    doc_number: "168/2025/NĐ-CP",
    canonical_uri: "vn/nd/2025/168-nd-cp",
    title: "Nghị định về đăng ký doanh nghiệp (thay thế NĐ 01/2021/NĐ-CP)",
    valid_from: "2025-07-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "13/2023/NĐ-CP": Object.freeze({
    doc_number: "13/2023/NĐ-CP",
    canonical_uri: "vn/nd/2023/13-nd-cp",
    title: "Nghị định về bảo vệ dữ liệu cá nhân (hết hiệu lực từ 01/01/2026)",
    valid_from: "2023-07-01",
    expired_on: "2026-01-01",
    replaced_by_doc_number: "91/2025/QH15 & 356/2025/NĐ-CP",
    replaced_by_uri: "vn/luat/2025/91-2025-qh15",
    is_vbhn: false,
  }),
  "91/2025/QH15": Object.freeze({
    doc_number: "91/2025/QH15",
    canonical_uri: "vn/luat/2025/91-2025-qh15",
    title: "Luật Bảo vệ dữ liệu cá nhân 2025",
    valid_from: "2026-01-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "356/2025/NĐ-CP": Object.freeze({
    doc_number: "356/2025/NĐ-CP",
    canonical_uri: "vn/nd/2025/356-nd-cp",
    title: "Nghị định hướng dẫn Luật Bảo vệ dữ liệu cá nhân (thay thế NĐ 13/2023/NĐ-CP)",
    valid_from: "2026-01-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "72/2013/NĐ-CP": Object.freeze({
    doc_number: "72/2013/NĐ-CP",
    canonical_uri: "vn/nd/2013/72-nd-cp",
    title: "Nghị định quản lý dịch vụ Internet và thông tin trên mạng (đã thay thế)",
    valid_from: "2013-09-01",
    expired_on: "2024-12-25",
    replaced_by_doc_number: "147/2024/NĐ-CP",
    replaced_by_uri: "vn/nd/2024/147-nd-cp",
    is_vbhn: false,
  }),
  "147/2024/NĐ-CP": Object.freeze({
    doc_number: "147/2024/NĐ-CP",
    canonical_uri: "vn/nd/2024/147-nd-cp",
    title: "Nghị định về quản lý, cung cấp, sử dụng dịch vụ Internet và thông tin trên mạng",
    valid_from: "2024-12-25",
    expired_on: null,
    is_vbhn: false,
  }),
  "36/2005/QH11": Object.freeze({
    doc_number: "36/2005/QH11",
    canonical_uri: "vn/luat/2005/36-2005-qh11",
    title: "Luật Thương mại 2005",
    valid_from: "2006-01-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "91/2015/QH13": Object.freeze({
    doc_number: "91/2015/QH13",
    canonical_uri: "vn/bl/2015/91-2015-qh13",
    title: "Bộ luật Dân sự 2015",
    valid_from: "2017-01-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "45/2019/QH14": Object.freeze({
    doc_number: "45/2019/QH14",
    canonical_uri: "vn/bl/2019/45-2019-qh14",
    title: "Bộ luật Lao động 2019",
    valid_from: "2021-01-01",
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
  "103/2014/TT-BTC": Object.freeze({
    doc_number: "103/2014/TT-BTC",
    canonical_uri: "vn/tt/2014/103-2014-tt-btc",
    title: "Thông tư hướng dẫn thực hiện nghĩa vụ thuế áp dụng đối với tổ chức, cá nhân nước ngoài kinh doanh tại Việt Nam (FCT)",
    valid_from: "2014-10-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "50/2005/QH11": Object.freeze({
    doc_number: "50/2005/QH11",
    canonical_uri: "vn/luat/2005/50-2005-qh11",
    title: "Luật Sở hữu trí tuệ 2005 (đã sửa đổi bởi Luật 07/2022/QH15)",
    valid_from: "2006-07-01",
    expired_on: null,
    amended_on: "2023-01-01",
    amended_by_doc_number: "07/2022/QH15",
    is_vbhn: false,
  }),
  "07/2022/QH15": Object.freeze({
    doc_number: "07/2022/QH15",
    canonical_uri: "vn/luat/2022/07-2022-qh15",
    title: "Luật sửa đổi, bổ sung một số điều của Luật Sở hữu trí tuệ",
    valid_from: "2023-01-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "54/2010/QH12": Object.freeze({
    doc_number: "54/2010/QH12",
    canonical_uri: "vn/luat/2010/54-2010-qh12",
    title: "Luật Trọng tài thương mại 2010",
    valid_from: "2011-01-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "11/VBHN-VPQH": Object.freeze({
    doc_number: "11/VBHN-VPQH",
    canonical_uri: "vn/vbhn/2022/11-vbhn-vpqh",
    title: "Văn bản hợp nhất Luật Sở hữu trí tuệ (chỉ mang tính biên tập tham khảo)",
    valid_from: "2022-07-08",
    expired_on: null,
    is_vbhn: true,
    primary_doc_number: "50/2005/QH11 & 07/2022/QH15",
    primary_uri: "vn/luat/2005/50-2005-qh11",
  }),
});

const URI_TO_DOC_MAP = (() => {
  const map = new Map();
  for (const [docNum, fixture] of Object.entries(OFFLINE_STATUTE_FIXTURES)) {
    map.set(fixture.canonical_uri, fixture);
    // Support common year-repeated decree slug alias (e.g. vn/nd/2021/01-2021-nd-cp)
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
  }
  return map;
})();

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
    const key = citation.citedDocNumber.toUpperCase().replace(/\/ND-CP$/, "/NĐ-CP");
    if (OFFLINE_STATUTE_FIXTURES[key]) return OFFLINE_STATUTE_FIXTURES[key];
  }
  return null;
}

/**
 * Deterministically evaluates an extracted legal citation in `--offline` mode
 * respecting `asOfDate`, #545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP, and VBHN separation.
 *
 * @param {object} citation
 * @param {string} asOfDate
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
        line: citation.line,
        excerpt: citation.claimText,
        title: {
          en: `Invalid canonical legal URI: ${citation.raw}`,
          vi: `Canonical URI pháp luật không hợp lệ: ${citation.raw}`,
        },
        riskSummary: {
          en: citation.syntaxError || "Canonical URI does not conform to vn/{doc_type}/{year}/{slug}.",
          vi: `Định dạng Canonical URI không hợp lệ (${citation.syntaxError || "sai cấu trúc ELI/AKN"}).`,
        },
        redlineSuggestion: {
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
      : citation.canonicalUri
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
        line: citation.line,
        excerpt: citation.claimText,
        title: {
          en: `Consolidated VBHN citation (${citation.citedDocNumber || citation.raw}) is non-operative editorial reference`,
          vi: `Trích dẫn Văn bản hợp nhất (${citation.citedDocNumber || citation.raw}) không phải văn bản gốc đang thi hành`,
        },
        riskSummary: {
          en: `${VBHN_WARNING.en}${primaryHint}`,
          vi: `${VBHN_WARNING.vi}${fixture?.primary_doc_number ? ` Cần viện dẫn trực tiếp ${fixture.primary_doc_number}.` : ""}`,
        },
        redlineSuggestion: {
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
        warnings: [`${fixture.doc_number} was not yet effective on ${validDate} (effective from ${fixture.valid_from}).`],
        finding: {
          source: "citation",
          ruleId: "citation-not-yet-effective",
          category: "citation_verification",
          severity: "high",
          line: citation.line,
          excerpt: citation.claimText,
          title: {
            en: `Citation ${fixture.doc_number} is not yet effective as of ${validDate}`,
            vi: `Văn bản ${fixture.doc_number} chưa có hiệu lực tại ngày ${validDate}`,
          },
          riskSummary: {
            en: `${fixture.doc_number} (${fixture.title}) takes effect on ${fixture.valid_from}, after as_of_date ${validDate}.`,
            vi: `${fixture.doc_number} (${fixture.title}) chỉ có hiệu lực từ ${fixture.valid_from} (sau ngày kiểm tra ${validDate}).`,
          },
          redlineSuggestion: {
            en: `Verify applicable statute effective on ${validDate} or align contract effective date with ${fixture.valid_from}.`,
            vi: `Xác minh văn bản đang có hiệu lực tại ${validDate} hoặc điều chỉnh ngày hiệu lực hợp đồng từ ${fixture.valid_from}.`,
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
          line: citation.line,
          excerpt: citation.claimText,
          title: {
            en: `Expired/superseded statute cited: ${fixture.doc_number}${fixture.replaced_by_doc_number ? ` -> ${fixture.replaced_by_doc_number}` : ""}`,
            vi: `Trích dẫn văn bản đã hết hiệu lực/bị thay thế: ${fixture.doc_number}${fixture.replaced_by_doc_number ? ` -> ${fixture.replaced_by_doc_number}` : ""}`,
          },
          riskSummary: {
            en: `${fixture.doc_number} (${fixture.title}) expired on ${fixture.expired_on}${replacementText}. Citing repealed law creates compliance and enforceability risk.`,
            vi: `${fixture.doc_number} (${fixture.title}) đã hết hiệu lực từ ${fixture.expired_on}${fixture.replaced_by_doc_number ? ` và được thay thế bởi ${fixture.replaced_by_doc_number}` : ""}.`,
          },
          redlineSuggestion: {
            en: fixture.replaced_by_doc_number
              ? `Replace ${fixture.doc_number} with ${fixture.replaced_by_doc_number} (effective ${fixture.expired_on})${replacementUrl ? ` — verify at ${replacementUrl}` : ""}.`
              : `Remove expired citation ${fixture.doc_number} and cite the currently effective statute.`,
            vi: fixture.replaced_by_doc_number
              ? `Thay thế ${fixture.doc_number} bằng ${fixture.replaced_by_doc_number} (hiệu lực từ ${fixture.expired_on})${replacementUrl ? ` — đối chiếu tại ${replacementUrl}` : ""}.`
              : `Loại bỏ trích dẫn hết hiệu lực ${fixture.doc_number} và cập nhật văn bản hiện hành.`,
          },
        },
      };
    }

    const warnings = [];
    if (fixture.expired_on && validDate < fixture.expired_on && fixture.replaced_by_doc_number) {
      warnings.push(
        `Historical note: ${fixture.doc_number} was effective on ${validDate}, but was later replaced by ${fixture.replaced_by_doc_number} effective ${fixture.expired_on}.`
      );
    }
    if (fixture.amended_on && validDate >= fixture.amended_on && fixture.amended_by_doc_number) {
      warnings.push(
        `Amended statute: ${fixture.doc_number} was amended by ${fixture.amended_by_doc_number} effective ${fixture.amended_on}; confirm clause-level wording.`
      );
    }

    return {
      ...citation,
      mode: "offline",
      asOfDate: validDate,
      docNumber: fixture.doc_number,
      canonicalUri: citation.canonicalUri || fixture.canonical_uri,
      title: fixture.title,
      verdict: "supported",
      status: fixture.amended_on && validDate >= fixture.amended_on ? "AMENDED" : "EFFECTIVE",
      severity: null,
      verified: true,
      superseded: false,
      isVbhn: false,
      operativeEvidence: [fixture],
      vbhnEvidence: [],
      resolvedUrl,
      warnings,
      finding: null,
    };
  }

  return {
    ...citation,
    mode: "offline",
    asOfDate: validDate,
    docNumber: citation.citedDocNumber || null,
    canonicalUri: citation.canonicalUri || null,
    title: null,
    verdict: "unverified_offline",
    status: "OFFLINE_UNVERIFIED",
    severity: null,
    verified: false,
    superseded: false,
    isVbhn: false,
    operativeEvidence: [],
    vbhnEvidence: [],
    resolvedUrl: citation.canonicalUri ? buildLuatAppUriUrl(citation.canonicalUri) : null,
    warnings: [
      "Not present in offline fixture set; run without --offline using DOS_API_KEY to verify live against https://api.dos.ai/v1/law/citations/verify.",
    ],
    finding: null,
  };
}

/**
 * Live DOS Legal Core REST v1 client (`POST /v1/law/citations/verify` & `POST /v1/law/effectiveness`).
 */
export class DosLawClient {
  constructor({
    apiKey,
    baseUrl = DEFAULT_DOS_LAW_BASE_URL,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    allowLoopback = false,
    fetchImpl = globalThis.fetch,
    cache = new Map(),
  } = {}) {
    const cleanKey = typeof apiKey === "string" ? apiKey.trim() : "";
    if (!cleanKey) {
      throw new Error(
        "DOS_API_KEY is required for live DOS Legal API verification (or pass --offline for deterministic offline dry-run)"
      );
    }
    this.apiKey = cleanKey;
    this.baseUrl = validateDosLawBaseUrl(baseUrl, { allowLoopback });
    this.expectedOrigin = new URL(this.baseUrl).origin;
    this.allowLoopback = Boolean(allowLoopback);
    this.timeoutMs = timeoutMs;
    this.maxResponseBytes = maxResponseBytes;
    this.fetchImpl = fetchImpl;
    this.cache = cache;
  }

  async #request(method, path, body) {
    return fetchJsonStrict(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
      },
      body,
      expectedOrigin: this.expectedOrigin,
      allowLoopback: this.allowLoopback,
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      secretsToRedact: [this.apiKey],
      fetchImpl: this.fetchImpl,
    });
  }

  /**
   * Verifies a statutory document citation via `POST /v1/law/citations/verify`,
   * partitioning returned evidence into operative primary statutes vs VBHN editorial texts.
   */
  async verifyStatuteCitation(citation, asOfDate) {
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    const docNumber = String(citation.citedDocNumber || "").trim();
    const article = citation.citedArticle ? String(citation.citedArticle).trim() : undefined;
    const claimText = String(citation.claimText || citation.raw || docNumber).trim().slice(0, 4000);
    const claimHash = createHash("sha256").update(claimText).digest("hex").slice(0, 16);
    const cacheKey = `verify:${docNumber}:${article || ""}:${validDate}:${claimHash}`;

    let apiData = this.cache.get(cacheKey);
    if (!apiData) {
      const payload = {
        claim_text: claimText,
        cited_doc_number: docNumber.slice(0, 128),
        as_of_date: validDate,
      };
      if (article) payload.cited_article = article.slice(0, 128);

      const res = await this.#request("POST", "/citations/verify", payload);
      if (!res.ok) {
        const msg =
          res.data?.error?.message ||
          res.data?.message ||
          res.rawText.slice(0, 200) ||
          `HTTP ${res.status}`;
        throw new Error(
          redactSecrets(
            `Citation verification failed for ${docNumber} (HTTP ${res.status}): ${msg}`,
            [this.apiKey]
          )
        );
      }
      if (
        !res.data ||
        typeof res.data !== "object" ||
        typeof res.data.verdict !== "string" ||
        !VALID_VERIFY_VERDICTS.has(res.data.verdict)
      ) {
        throw new Error(
          redactSecrets(
            `Malformed /citations/verify response for ${docNumber}: invalid verdict "${String(res.data?.verdict ?? "")}"`,
            [this.apiKey]
          )
        );
      }
      apiData = res.data;
      this.cache.set(cacheKey, apiData);
    }

    const evidenceList = Array.isArray(apiData.evidence_pack?.evidence)
      ? apiData.evidence_pack.evidence
      : [];
    const partitioned = partitionOperativeAndVbhn(evidenceList);
    const isVbhn = Boolean(
      citation.isVbhn ||
        isConsolidatedVbhn(docNumber) ||
        (partitioned.operative.length === 0 && partitioned.consolidatedVbhn.length > 0)
    );
    const verdict = apiData.verdict;
    const apiWarnings = Array.isArray(apiData.evidence_pack?.warnings)
      ? apiData.evidence_pack.warnings.map((w) => redactSecrets(String(w), [this.apiKey]))
      : [];
    const firstOp = partitioned.operative[0];
    const firstOperativeUri = firstOp?.doc_uri || firstOp?.node_uri;
    const resolvedUrl =
      sanitizeOfficialLegalUrl(firstOp?.official_url || firstOp?.source_url) ||
      (firstOperativeUri && !validateCanonicalUriSyntaxSafe(firstOperativeUri)
        ? buildLuatAppUriUrl(firstOperativeUri)
        : null);

    let status = "EFFECTIVE";
    let severity = null;
    let finding = null;

    if (isVbhn) {
      status = "VBHN_NON_OPERATIVE";
      severity = "medium";
      apiWarnings.unshift(VBHN_WARNING.en);
      finding = {
        source: "citation",
        ruleId: "citation-vbhn-non-operative",
        category: "citation_verification",
        severity: "medium",
        line: citation.line,
        excerpt: citation.claimText,
        title: {
          en: `Consolidated VBHN citation (${docNumber}) is non-operative editorial reference`,
          vi: `Trích dẫn Văn bản hợp nhất (${docNumber}) không thay thế văn bản quy phạm gốc`,
        },
        riskSummary: { en: VBHN_WARNING.en, vi: VBHN_WARNING.vi },
        redlineSuggestion: {
          en: "Replace VBHN citation with the operative primary statute(s) and amending acts.",
          vi: "Thay trích dẫn VBHN bằng văn bản quy phạm pháp luật gốc đang có hiệu lực.",
        },
      };
    } else if (verdict === "expired" || verdict === "contradicted") {
      status = verdict === "expired" ? "EXPIRED_SUPERSEDED" : "CONTRADICTED";
      severity = "critical";
      finding = {
        source: "citation",
        ruleId: verdict === "expired" ? "citation-expired-superseded" : "citation-contradicted",
        category: "citation_verification",
        severity: "critical",
        line: citation.line,
        excerpt: citation.claimText,
        title: {
          en: `Citation ${docNumber} verdict: ${verdict}`,
          vi: `Trích dẫn ${docNumber} có kết luận: ${verdict}`,
        },
        riskSummary: {
          en: `DOS Legal API reported verdict "${verdict}" for ${docNumber} as of ${validDate}.`,
          vi: `DOS Legal API xác định trích dẫn ${docNumber} có trạng thái "${verdict}" tại ngày ${validDate}.`,
        },
        redlineSuggestion: {
          en: `Update or remove citation ${docNumber} based on official primary text effective on ${validDate}.`,
          vi: `Cập nhật hoặc loại bỏ trích dẫn ${docNumber} theo văn bản quy phạm đang có hiệu lực tại ngày ${validDate}.`,
        },
      };
    } else if (verdict === "not_found") {
      status = "NOT_FOUND";
      severity = "high";
      finding = {
        source: "citation",
        ruleId: "citation-not-found",
        category: "citation_verification",
        severity: "high",
        line: citation.line,
        excerpt: citation.claimText,
        title: {
          en: `Citation not found in DOS Legal registry: ${docNumber}`,
          vi: `Không tìm thấy văn bản trích dẫn trong hệ thống: ${docNumber}`,
        },
        riskSummary: {
          en: `Citation ${docNumber} could not be matched to an official statute (possible typo or hallucinated citation).`,
          vi: `Không xác minh được số hiệu ${docNumber} trong cơ sở dữ liệu pháp luật chính thức.`,
        },
        redlineSuggestion: {
          en: `Verify exact statutory number and article for "${docNumber}" on https://luat.app/.`,
          vi: `Kiểm tra lại số hiệu chính xác của "${docNumber}" trên https://luat.app/.`,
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
        line: citation.line,
        excerpt: citation.claimText,
        title: {
          en: `Citation ${docNumber} only partially supported by primary text`,
          vi: `Trích dẫn ${docNumber} chỉ được xác minh một phần so với văn bản gốc`,
        },
        riskSummary: {
          en: `Claim citing ${docNumber} requires manual review against the official article text.`,
          vi: `Nội dung viện dẫn ${docNumber} cần đối chiếu thủ công với điều khoản gốc.`,
        },
        redlineSuggestion: {
          en: `Review and align contract wording with exact statutory text of ${docNumber}.`,
          vi: `Đối chiếu và chỉnh sửa câu chữ hợp đồng cho khớp quy định của ${docNumber}.`,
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
      isVbhn,
      operativeEvidence: partitioned.operative,
      vbhnEvidence: partitioned.consolidatedVbhn,
      resolvedUrl,
      warnings: apiWarnings,
      finding,
    };
  }

  /**
   * Verifies a Canonical ELI/AKN URI via `POST /v1/law/effectiveness`.
   */
  async verifyCanonicalUri(citation, asOfDate) {
    if (citation.invalidSyntax) {
      return { ...verifyCitationOffline(citation, asOfDate), mode: "live" };
    }
    const uri = validateCanonicalUri(citation.canonicalUri);
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    const cacheKey = `eff:${uri}:${validDate}`;

    let apiData = this.cache.get(cacheKey);
    if (!apiData) {
      const res = await this.#request("POST", "/effectiveness", {
        doc_uri_or_node_uri: uri,
        as_of_date: validDate,
      });
      if (res.status === 404) {
        apiData = { effectiveness_status: "not_found" };
      } else if (!res.ok) {
        const msg =
          res.data?.error?.message ||
          res.data?.message ||
          res.rawText.slice(0, 200) ||
          `HTTP ${res.status}`;
        throw new Error(
          redactSecrets(
            `Effectiveness check failed for ${uri} (HTTP ${res.status}): ${msg}`,
            [this.apiKey]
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
              `Malformed /effectiveness response for ${uri}: invalid effectiveness_status "${String(res.data?.effectiveness_status ?? "")}"`,
              [this.apiKey]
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
      ? apiData.warnings.map((w) => redactSecrets(String(w), [this.apiKey]))
      : [];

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
        verified: eff !== "not_found",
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
          line: citation.line,
          excerpt: citation.claimText,
          title: {
            en: `Consolidated VBHN URI (${uri}) is non-operative editorial reference`,
            vi: `Canonical URI Văn bản hợp nhất (${uri}) chỉ mang tính biên tập tham khảo`,
          },
          riskSummary: { en: VBHN_WARNING.en, vi: VBHN_WARNING.vi },
          redlineSuggestion: {
            en: "Cite the operative primary statute URI instead of vn/vbhn/...",
            vi: "Trích dẫn Canonical URI của văn bản quy phạm gốc thay cho vn/vbhn/...",
          },
        },
      };
    }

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
        isVbhn: false,
        operativeEvidence: [apiData],
        vbhnEvidence: [],
        resolvedUrl,
        warnings,
        finding: {
          source: "citation",
          ruleId: "citation-expired-superseded",
          category: "citation_verification",
          severity: "critical",
          line: citation.line,
          excerpt: citation.claimText,
          title: {
            en: `Expired legal URI cited: ${uri}`,
            vi: `Canonical URI pháp luật đã hết hiệu lực: ${uri}`,
          },
          riskSummary: {
            en: `${uri} is expired as of ${validDate}.`,
            vi: `${uri} đã hết hiệu lực tại ngày ${validDate}.`,
          },
          redlineSuggestion: {
            en: `Replace ${uri} with the currently effective superseding statute.`,
            vi: `Thay thế ${uri} bằng văn bản thay thế đang có hiệu lực.`,
          },
        },
      };
    }

    if (eff === "not_found" || eff === "not_yet_effective") {
      const sev = "high";
      return {
        ...citation,
        mode: "live",
        asOfDate: validDate,
        canonicalUri: uri,
        verdict: eff,
        status: eff.toUpperCase(),
        severity: sev,
        verified: eff === "not_yet_effective",
        superseded: false,
        isVbhn: false,
        operativeEvidence: eff === "not_yet_effective" ? [apiData] : [],
        vbhnEvidence: [],
        resolvedUrl,
        warnings,
        finding: {
          source: "citation",
          ruleId: eff === "not_found" ? "citation-not-found" : "citation-not-yet-effective",
          category: "citation_verification",
          severity: sev,
          line: citation.line,
          excerpt: citation.claimText,
          title: {
            en: `Canonical URI ${uri} status: ${eff}`,
            vi: `Canonical URI ${uri} trạng thái: ${eff}`,
          },
          riskSummary: {
            en: `${uri} returned effectiveness status "${eff}" as of ${validDate}.`,
            vi: `${uri} có trạng thái hiệu lực "${eff}" tại ngày ${validDate}.`,
          },
          redlineSuggestion: {
            en: `Confirm canonical URI and effective date for ${uri} on https://luat.app/.`,
            vi: `Kiểm tra lại Canonical URI và ngày hiệu lực của ${uri} trên https://luat.app/.`,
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
}

function validateCanonicalUriSyntaxSafe(candidate) {
  try {
    validateCanonicalUri(candidate);
    return null;
  } catch (err) {
    return err?.message || "Invalid URI";
  }
}

/**
 * Verifies all extracted legal citations in either offline fixture mode or live DOS Legal API mode.
 */
export async function verifyExtractedCitations(
  extracted,
  {
    asOfDate,
    offline = false,
    apiKey = "",
    baseUrl = DEFAULT_DOS_LAW_BASE_URL,
    allowLoopback = false,
    fetchImpl = globalThis.fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = {}
) {
  const validDate = validateIsoDate(asOfDate, "as_of_date");
  const allItems = Array.isArray(extracted?.all) ? extracted.all : [];

  if (offline) {
    const results = allItems.map((item) => verifyCitationOffline(item, validDate));
    return summarizeCitationVerification(results, "offline_dry_run", validDate);
  }

  const client = new DosLawClient({
    apiKey,
    baseUrl,
    allowLoopback,
    fetchImpl,
    timeoutMs,
  });

  const results = [];
  for (const item of allItems) {
    if (item.kind === "canonical_uri") {
      results.push(await client.verifyCanonicalUri(item, validDate));
    } else {
      results.push(await client.verifyStatuteCitation(item, validDate));
    }
  }
  return summarizeCitationVerification(results, "live", validDate);
}

function summarizeCitationVerification(results, mode, asOfDate) {
  const operative = [];
  const consolidatedVbhn = [];
  const findings = [];

  for (const item of results) {
    if (item.isVbhn) {
      consolidatedVbhn.push(item);
    } else {
      operative.push(item);
    }
    if (item.finding) {
      findings.push(item.finding);
    }
  }

  return {
    mode,
    asOfDate,
    totalCitations: results.length,
    operativeCount: operative.length,
    vbhnCount: consolidatedVbhn.length,
    expiredOrSupersededCount: results.filter((r) => r.superseded || r.verdict === "expired").length,
    operative,
    consolidatedVbhn,
    results,
    findings,
  };
}
