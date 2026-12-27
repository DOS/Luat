/**
 * Zero-dependency DOS Legal Core REST v1 client (`https://api.dos.ai/v1/law`)
 * and deterministic offline fixtures (#545 parity) for `examples/jetbrains-mcp-kit`.
 *
 * Canonical endpoints:
 * - POST /v1/law/effectiveness
 * - GET  /v1/law/procedures/{code}
 * - GET  /v1/law/hs-codes/{code}
 *
 * @license Apache-2.0
 */

import {
  BILINGUAL_DISCLAIMER,
  buildLuatAppUriUrl,
  DEFAULT_DOS_LAW_BASE_URL,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  fetchJsonStrict,
  formatHsCodeDigits,
  isConsolidatedVbhnRef,
  normalizeHsCodeInput,
  redactSecrets,
  sanitizeDvcqgUrl,
  sanitizeOfficialLegalUrl,
  validateCanonicalUri,
  validateDosLawBaseUrl,
  validateIsoDate,
  validateProcedureCode,
} from "./security.mjs";
import { matchSupersededDecreeByUri } from "./parser.mjs";

export const EFFECTIVENESS_LABELS_VI = Object.freeze({
  effective: "Còn hiệu lực",
  amended: "Sửa đổi một phần",
  expired: "Hết hiệu lực",
  not_yet_effective: "Chưa có hiệu lực",
});

const VALID_EFFECTIVENESS_STATUSES = Object.freeze(
  new Set(["effective", "amended", "expired", "not_yet_effective"])
);

export const OFFLINE_LAW_FIXTURES = Object.freeze({
  "vn/nd/2021/01-nd-cp": Object.freeze({
    uri: "vn/nd/2021/01-nd-cp",
    doc_number: "01/2021/NĐ-CP",
    title: "Nghị định về đăng ký doanh nghiệp",
    effectiveness_status: "expired",
    valid_range: ["2021-01-04", "2025-07-01"],
    replaced_by_doc_number: "168/2025/NĐ-CP",
    replaced_by_uri: "vn/nd/2025/168-nd-cp",
    modifying_edges: [
      {
        relation_type: "replaces",
        source_node_uri: "vn/nd/2025/168-nd-cp",
        effective_from: "2025-07-01",
      },
    ],
  }),
  "vn/nd/2025/168-nd-cp": Object.freeze({
    uri: "vn/nd/2025/168-nd-cp",
    doc_number: "168/2025/NĐ-CP",
    title: "Nghị định về đăng ký doanh nghiệp (thay thế NĐ 01/2021/NĐ-CP)",
    effectiveness_status: "effective",
    valid_range: ["2025-07-01", null],
    modifying_edges: [],
  }),
  "vn/nd/2020/123-nd-cp": Object.freeze({
    uri: "vn/nd/2020/123-nd-cp",
    doc_number: "123/2020/NĐ-CP",
    title: "Nghị định quy định về hóa đơn, chứng từ",
    effectiveness_status: "expired",
    valid_range: ["2022-07-01", "2026-07-01"],
    replaced_by_doc_number: "254/2026/NĐ-CP",
    replaced_by_uri: "vn/nd/2026/254-nd-cp",
    modifying_edges: [
      {
        relation_type: "amends",
        source_node_uri: "vn/nd/2025/70-nd-cp",
        effective_from: "2025-06-01",
      },
      {
        relation_type: "replaces",
        source_node_uri: "vn/nd/2026/254-nd-cp",
        effective_from: "2026-07-01",
      },
    ],
  }),
  "vn/nd/2020/123-nd-cp/art-10": Object.freeze({
    uri: "vn/nd/2020/123-nd-cp/art-10",
    doc_number: "123/2020/NĐ-CP",
    title: "Nghị định 123/2020/NĐ-CP — Điều 10 (Nội dung của hóa đơn)",
    effectiveness_status: "expired",
    valid_range: ["2022-07-01", "2026-07-01"],
    replaced_by_doc_number: "254/2026/NĐ-CP",
    replaced_by_uri: "vn/nd/2026/254-nd-cp",
    modifying_edges: [
      {
        relation_type: "amends",
        source_node_uri: "vn/nd/2025/70-nd-cp",
        effective_from: "2025-06-01",
      },
      {
        relation_type: "replaces",
        source_node_uri: "vn/nd/2026/254-nd-cp",
        effective_from: "2026-07-01",
      },
    ],
  }),
  "vn/nd/2025/70-nd-cp": Object.freeze({
    uri: "vn/nd/2025/70-nd-cp",
    doc_number: "70/2025/NĐ-CP",
    title: "Nghị định sửa đổi, bổ sung Nghị định 123/2020/NĐ-CP về hóa đơn, chứng từ",
    effectiveness_status: "expired",
    valid_range: ["2025-06-01", "2026-07-01"],
    replaced_by_doc_number: "254/2026/NĐ-CP",
    replaced_by_uri: "vn/nd/2026/254-nd-cp",
    modifying_edges: [
      {
        relation_type: "replaces",
        source_node_uri: "vn/nd/2026/254-nd-cp",
        effective_from: "2026-07-01",
      },
    ],
  }),
  "vn/nd/2026/254-nd-cp": Object.freeze({
    uri: "vn/nd/2026/254-nd-cp",
    doc_number: "254/2026/NĐ-CP",
    title:
      "Nghị định quy định về hóa đơn, chứng từ (thay thế NĐ 123/2020/NĐ-CP và NĐ 70/2025/NĐ-CP)",
    effectiveness_status: "effective",
    valid_range: ["2026-07-01", null],
    modifying_edges: [],
  }),
  "vn/bl/2019/45-2019-qh14": Object.freeze({
    uri: "vn/bl/2019/45-2019-qh14",
    doc_number: "45/2019/QH14",
    title: "Bộ luật Lao động 2019",
    effectiveness_status: "effective",
    valid_range: ["2021-01-01", null],
    modifying_edges: [],
  }),
  "vn/bl/2019/45-2019-qh14/art-20": Object.freeze({
    uri: "vn/bl/2019/45-2019-qh14/art-20",
    doc_number: "45/2019/QH14",
    title: "Bộ luật Lao động 2019 — Điều 20 (Loại hợp đồng lao động)",
    effectiveness_status: "effective",
    valid_range: ["2021-01-01", null],
    modifying_edges: [],
  }),
  "vn/nd/2023/26-2023-nd-cp": Object.freeze({
    uri: "vn/nd/2023/26-2023-nd-cp",
    doc_number: "26/2023/NĐ-CP",
    title: "Nghị định về Biểu thuế xuất khẩu, Biểu thuế nhập khẩu ưu đãi",
    effectiveness_status: "effective",
    valid_range: ["2023-07-15", null],
    modifying_edges: [],
  }),
});

export const OFFLINE_PROCEDURE_FIXTURES = Object.freeze({
  "1.001193": Object.freeze({
    procedure_code: "1.001193",
    name: "Đăng ký khai sinh",
    state: "PUBLISHED",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
    has_drift_alert: false,
    legal_bases: [
      {
        doc_number: "60/2014/QH13",
        effectiveness_status: "effective",
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
    ],
  }),
  "1.004602": Object.freeze({
    procedure_code: "1.004602",
    name: "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
    state: "PUBLISHED",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
    has_drift_alert: false,
    legal_bases: [
      {
        doc_number: "09/2017/QH14",
        effectiveness_status: "effective",
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
    ],
  }),
  "2.002043": Object.freeze({
    procedure_code: "2.002043",
    name: "Đăng ký thành lập công ty cổ phần",
    state: "UPDATED",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
    has_drift_alert: true,
    legal_bases: [
      {
        doc_number: "01/2021/NĐ-CP",
        effectiveness_status: "expired",
        drift_alert: true,
        drift_severity: "expired",
        drift_effective_from: "2025-07-01",
        drift_message:
          "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01); confirm latest filing checklist on DVCQG.",
      },
    ],
  }),
  "2.002043.H26": Object.freeze({
    procedure_code: "2.002043.H26",
    name: "Đăng ký thành lập công ty cổ phần (cấp tỉnh)",
    state: "UPDATED",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
    has_drift_alert: true,
    legal_bases: [
      {
        doc_number: "01/2021/NĐ-CP",
        effectiveness_status: "expired",
        drift_alert: true,
        drift_severity: "expired",
        drift_effective_from: "2025-07-01",
        drift_message:
          "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01); confirm latest filing checklist on DVCQG.",
      },
    ],
  }),
});

export const OFFLINE_HS_CODE_FIXTURES = Object.freeze({
  "84713020": Object.freeze({
    code: "84713020",
    code_formatted: "8471.30.20",
    description_vi: "Máy tính xách tay (laptop), trọng lượng không quá 10 kg",
    mfn_rate_pct: 0,
    best_fta_regime: "EVFTA",
    best_fta_rate_pct: 0,
    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
  }),
  "09012110": Object.freeze({
    code: "09012110",
    code_formatted: "0901.21.10",
    description_vi: "Cà phê đã rang, chưa khử chất cafein, chưa xay",
    mfn_rate_pct: 30,
    best_fta_regime: "ATIGA",
    best_fta_rate_pct: 5,
    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
  }),
  "85171300": Object.freeze({
    code: "85171300",
    code_formatted: "8517.13.00",
    description_vi: "Điện thoại thông minh (smartphones)",
    mfn_rate_pct: 0,
    best_fta_regime: "EVFTA",
    best_fta_rate_pct: 0,
    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
  }),
  "87032391": Object.freeze({
    code: "87032391",
    code_formatted: "8703.23.91",
    description_vi: "Ô tô chở người loại khác, dung tích xi lanh từ 1.500 cc đến 3.000 cc",
    mfn_rate_pct: 70,
    best_fta_regime: "ATIGA",
    best_fta_rate_pct: 0,
    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
  }),
});

export function formatValidRange(validRange) {
  if (!Array.isArray(validRange) || validRange.length < 2) {
    return "N/A";
  }
  const start = validRange[0] || "...";
  const end = validRange[1] || "present";
  return `${start} -> ${end}`;
}

const OFFLINE_LAW_URI_ALIASES = Object.freeze({
  "vn/nd/2021/01-2021-nd-cp": "vn/nd/2021/01-nd-cp",
  "vn/nd/2025/168-2025-nd-cp": "vn/nd/2025/168-nd-cp",
  "vn/nd/2020/123-2020-nd-cp": "vn/nd/2020/123-nd-cp",
  "vn/nd/2025/70-2025-nd-cp": "vn/nd/2025/70-nd-cp",
  "vn/nd/2026/254-2026-nd-cp": "vn/nd/2026/254-nd-cp",
  "vn/nd/2023/26-nd-cp": "vn/nd/2023/26-2023-nd-cp",
});

function findOfflineLawFixture(uri) {
  if (OFFLINE_LAW_FIXTURES[uri]) {
    return { fixture: OFFLINE_LAW_FIXTURES[uri], exact: true };
  }
  for (const [alias, canonical] of Object.entries(OFFLINE_LAW_URI_ALIASES)) {
    if (uri === alias) {
      return { fixture: OFFLINE_LAW_FIXTURES[canonical], exact: true };
    }
    if (uri.startsWith(`${alias}/`)) {
      const subPath = uri.slice(alias.length);
      if (OFFLINE_LAW_FIXTURES[`${canonical}${subPath}`]) {
        return { fixture: OFFLINE_LAW_FIXTURES[`${canonical}${subPath}`], exact: true };
      }
      return { fixture: OFFLINE_LAW_FIXTURES[canonical], exact: false };
    }
  }
  for (const [baseUri, fixture] of Object.entries(OFFLINE_LAW_FIXTURES)) {
    if (uri.startsWith(`${baseUri}/`)) {
      return { fixture, exact: false };
    }
  }
  return { fixture: null, exact: false };
}

/**
 * Evaluates an extracted citation deterministically in offline dry-run mode (zero network calls),
 * respecting `asOfDate` for fixture start dates, amendment dates, and superseded decree replacement dates.
 */
export function evaluateCitationOffline(item, asOfDate) {
  const validDate = validateIsoDate(asOfDate, "as_of_date");

  if (item.invalid) {
    return {
      ...item,
      mode: "offline",
      asOfDate: validDate,
      hasDriftAlert: true,
      superseded: false,
      verified: false,
    };
  }

  if (item.kind === "canonical_uri") {
    const uri = validateCanonicalUri(item.canonicalUri);
    const luatUrl = buildLuatAppUriUrl(uri);
    const isVbhn = Boolean(item.isConsolidatedVbhn || isConsolidatedVbhnRef(uri, item.docNumber));
    const vbhnNotices = isVbhn
      ? [
          "Consolidated VBHN text (Văn bản hợp nhất): reference consolidation only — cite operative statutory enactments alongside VBHN references.",
        ]
      : [];

    const supersededMatch = matchSupersededDecreeByUri(uri);
    const { fixture, exact: isExactFixture } = findOfflineLawFixture(uri);

    if (supersededMatch) {
      const startDate = fixture?.valid_range?.[0] || supersededMatch.effectiveStartDate;
      if (startDate && validDate < startDate) {
        return {
          ...item,
          mode: "offline",
          asOfDate: validDate,
          docNumber: item.docNumber || supersededMatch.docNumber,
          title: fixture?.title,
          isConsolidatedVbhn: isVbhn,
          status: "NOT_YET_EFFECTIVE",
          effectivenessStatus: "not_yet_effective",
          effectivenessStatusVi: EFFECTIVENESS_LABELS_VI.not_yet_effective,
          validRange: fixture ? formatValidRange(fixture.valid_range) : "N/A",
          superseded: false,
          hasDriftAlert: true,
          resolvedUrl: luatUrl,
          verified: false,
          warnings: [
            ...vbhnNotices,
            `Statute ${supersededMatch.docNumber} was not yet effective until ${startDate}.`,
          ],
        };
      }

      if (validDate >= supersededMatch.supersededEffectiveDate) {
        return {
          ...item,
          mode: "offline",
          asOfDate: validDate,
          docNumber: item.docNumber || supersededMatch.docNumber,
          title: fixture?.title,
          isConsolidatedVbhn: isVbhn,
          status: "SUPERSEDED",
          effectivenessStatus: "expired",
          effectivenessStatusVi: EFFECTIVENESS_LABELS_VI.expired,
          validRange: fixture ? formatValidRange(fixture.valid_range) : "N/A",
          superseded: true,
          hasDriftAlert: true,
          driftSeverity: "expired",
          replacementDocNumber: supersededMatch.replacementDocNumber,
          replacementUri: supersededMatch.replacementUri,
          replacementUrl: buildLuatAppUriUrl(supersededMatch.replacementUri),
          resolvedUrl: luatUrl,
          verified: false,
          invalid: false,
          warnings: [...vbhnNotices, supersededMatch.messageEn],
        };
      }

      const activeAmendEdges = (fixture?.modifying_edges || []).filter(
        (e) =>
          e.relation_type === "amends" &&
          (!e.effective_from || validDate >= e.effective_from)
      );
      const isAmendedAtDate = activeAmendEdges.length > 0;
      const amendEdgesText = activeAmendEdges
        .map((e) => `${e.relation_type} by ${e.source_node_uri} (${e.effective_from})`)
        .join("; ");

      if (!isExactFixture) {
        return {
          ...item,
          mode: "offline",
          asOfDate: validDate,
          docNumber: item.docNumber || supersededMatch.docNumber,
          title: fixture?.title,
          isConsolidatedVbhn: isVbhn,
          status: "OFFLINE_SYNTAX_OK",
          effectivenessStatus: null,
          validRange: fixture ? formatValidRange(fixture.valid_range) : "N/A",
          superseded: false,
          hasDriftAlert: isAmendedAtDate,
          resolvedUrl: luatUrl,
          verified: false,
          unverified: true,
          warnings: [
            ...vbhnNotices,
            isAmendedAtDate
              ? `Offline syntax check only: parent decree ${supersededMatch.docNumber} was amended (${amendEdgesText}) on ${validDate} (later replaced by ${supersededMatch.replacementDocNumber} on ${supersededMatch.supersededEffectiveDate}), but this specific sub-article is not in offline fixtures — run live mode to verify.`
              : `Offline syntax check only: parent decree ${supersededMatch.docNumber} was effective on ${validDate} (later replaced by ${supersededMatch.replacementDocNumber} on ${supersededMatch.supersededEffectiveDate}), but this sub-article is not in offline fixtures.`,
          ],
        };
      }

      if (isAmendedAtDate) {
        return {
          ...item,
          mode: "offline",
          asOfDate: validDate,
          docNumber: item.docNumber || supersededMatch.docNumber,
          title: fixture?.title,
          isConsolidatedVbhn: isVbhn,
          status: "AMENDED",
          effectivenessStatus: "amended",
          effectivenessStatusVi: EFFECTIVENESS_LABELS_VI.amended,
          validRange: fixture ? formatValidRange(fixture.valid_range) : "N/A",
          superseded: false,
          hasDriftAlert: true,
          resolvedUrl: luatUrl,
          verified: true,
          warnings: [
            ...vbhnNotices,
            `Statute amended (${amendEdgesText}); verify clause text on https://luat.app/.`,
            `Note: ${supersededMatch.docNumber} was amended on ${validDate}, and was later replaced by ${supersededMatch.replacementDocNumber} on ${supersededMatch.supersededEffectiveDate}.`,
          ],
        };
      }

      return {
        ...item,
        mode: "offline",
        asOfDate: validDate,
        docNumber: item.docNumber || supersededMatch.docNumber,
        title: fixture?.title,
        isConsolidatedVbhn: isVbhn,
        status: "VALID",
        effectivenessStatus: "effective",
        effectivenessStatusVi: EFFECTIVENESS_LABELS_VI.effective,
        validRange: fixture ? formatValidRange(fixture.valid_range) : "N/A",
        superseded: false,
        hasDriftAlert: false,
        resolvedUrl: luatUrl,
        verified: true,
        warnings: [
          ...vbhnNotices,
          `Note: ${supersededMatch.docNumber} was effective on ${validDate}, but was later replaced by ${supersededMatch.replacementDocNumber} on ${supersededMatch.supersededEffectiveDate}.`,
        ],
      };
    }

    if (fixture) {
      const [start, end] = fixture.valid_range || [null, null];
      const activeEdges = (fixture.modifying_edges || []).filter(
        (e) => !e.effective_from || validDate >= e.effective_from
      );
      let status;
      if (start && validDate < start) {
        status = "not_yet_effective";
      } else if (end && validDate >= end) {
        status = "expired";
      } else if (fixture.effectiveness_status === "amended") {
        status = activeEdges.length > 0 ? "amended" : "effective";
      } else {
        status = fixture.effectiveness_status;
      }

      const isAmended = status === "amended";
      const isExpired = status === "expired";
      const isNotYet = status === "not_yet_effective";
      const hasDrift = isAmended || isExpired || isNotYet;
      const warnings = [...vbhnNotices];
      if (isAmended) {
        const edges = activeEdges
          .map((e) => `${e.relation_type} by ${e.source_node_uri} (${e.effective_from})`)
          .join("; ");
        warnings.push(
          edges
            ? `Statute amended (${edges}); verify clause text on https://luat.app/.`
            : "Statute amended; verify clause text on https://luat.app/."
        );
      } else if (isNotYet) {
        warnings.push(`Statute is not yet effective until ${start}.`);
      }

      const isSubProvisionUnverified = !isExactFixture && !isExpired && !isNotYet;
      if (isSubProvisionUnverified) {
        warnings.push(
          isAmended
            ? "Offline syntax check only: parent statute is amended, but this specific sub-article is not in offline fixtures — run live mode to verify."
            : "Offline syntax check only: parent statute is effective, but this specific sub-article is not in offline fixtures — run live mode to verify."
        );
      }

      return {
        ...item,
        mode: "offline",
        asOfDate: validDate,
        docNumber: item.docNumber || fixture.doc_number,
        title: fixture.title,
        isConsolidatedVbhn: isVbhn,
        status: isExpired
          ? "EXPIRED"
          : isNotYet
            ? "NOT_YET_EFFECTIVE"
            : isSubProvisionUnverified
              ? "OFFLINE_SYNTAX_OK"
              : isAmended
                ? "AMENDED"
                : "VALID",
        effectivenessStatus: isSubProvisionUnverified ? null : status,
        effectivenessStatusVi: isSubProvisionUnverified
          ? undefined
          : EFFECTIVENESS_LABELS_VI[status] || status,
        validRange: formatValidRange(fixture.valid_range),
        superseded: false,
        hasDriftAlert: hasDrift,
        resolvedUrl: luatUrl,
        verified: !isExpired && !isNotYet && !isSubProvisionUnverified,
        ...(isSubProvisionUnverified ? { unverified: true } : {}),
        warnings,
      };
    }

    return {
      ...item,
      mode: "offline",
      asOfDate: validDate,
      isConsolidatedVbhn: isVbhn,
      status: "OFFLINE_SYNTAX_OK",
      effectivenessStatus: null,
      superseded: false,
      hasDriftAlert: false,
      resolvedUrl: luatUrl,
      verified: false,
      unverified: true,
      warnings: [
        ...vbhnNotices,
        "Offline syntax check only (not verified): run live mode with DOS_API_KEY to verify current effectiveness.",
      ],
    };
  }

  if (item.kind === "procedure_code") {
    const fixture = OFFLINE_PROCEDURE_FIXTURES[item.procedureCode];
    if (fixture) {
      const safeUrl = sanitizeDvcqgUrl(fixture.source_url);
      const activeDriftedBases = (fixture.legal_bases || []).filter(
        (b) => b.drift_alert && (!b.drift_effective_from || validDate >= b.drift_effective_from)
      );
      const hasDrift = activeDriftedBases.length > 0;
      const warnings = activeDriftedBases.map(
        (b) =>
          b.drift_message ||
          `[${b.drift_severity || "amended"}] ${b.doc_number}: legal-basis drift alert.`
      );
      const hasExpiredBasis = activeDriftedBases.some(
        (b) => b.effectiveness_status === "expired" || b.drift_severity === "expired"
      );
      return {
        ...item,
        mode: "offline",
        asOfDate: validDate,
        procedureName: fixture.name,
        status: hasDrift ? "DRIFT_ALERT" : "VALID",
        effectivenessStatus: hasDrift ? "drift_alert" : "effective",
        hasDriftAlert: hasDrift,
        driftSeverity: hasExpiredBasis ? "expired" : hasDrift ? "amended" : null,
        superseded: hasExpiredBasis,
        resolvedUrl: safeUrl,
        verified: true,
        warnings,
      };
    }

    const fallbackUrl = sanitizeDvcqgUrl(
      `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${encodeURIComponent(item.procedureCode)}`
    );
    return {
      ...item,
      mode: "offline",
      asOfDate: validDate,
      status: "OFFLINE_SYNTAX_OK",
      hasDriftAlert: false,
      superseded: false,
      resolvedUrl: fallbackUrl,
      verified: false,
      unverified: true,
      warnings: [
        "Offline syntax check only (not verified): run live mode with DOS_API_KEY to check DVCQG legal-basis drift.",
      ],
    };
  }

  if (item.kind === "hs_code") {
    const fixture = OFFLINE_HS_CODE_FIXTURES[item.hsCode];
    if (fixture) {
      const basisFixture = fixture.source_doc_uri
        ? findOfflineLawFixture(fixture.source_doc_uri).fixture
        : null;
      const basisStart = basisFixture?.valid_range?.[0] || null;
      if (basisStart && validDate < basisStart) {
        return {
          ...item,
          mode: "offline",
          asOfDate: validDate,
          hsDescription: fixture.description_vi,
          status: "NOT_YET_EFFECTIVE",
          hasDriftAlert: true,
          superseded: false,
          resolvedUrl: fixture.source_doc_uri ? buildLuatAppUriUrl(fixture.source_doc_uri) : null,
          verified: false,
          warnings: [
            `Tariff basis ${fixture.source_doc_uri} was not yet effective until ${basisStart}.`,
          ],
        };
      }
      const tariffSummary = `MFN ${fixture.mfn_rate_pct}% | Best FTA: ${fixture.best_fta_regime} ${fixture.best_fta_rate_pct}% | Basis: ${fixture.source_doc_uri}`;
      return {
        ...item,
        mode: "offline",
        asOfDate: validDate,
        hsDescription: fixture.description_vi,
        tariffSummary,
        status: "VALID",
        hasDriftAlert: false,
        superseded: false,
        resolvedUrl: fixture.source_doc_uri ? buildLuatAppUriUrl(fixture.source_doc_uri) : null,
        verified: true,
        warnings: [],
      };
    }

    return {
      ...item,
      mode: "offline",
      asOfDate: validDate,
      status: "OFFLINE_SYNTAX_OK",
      hasDriftAlert: false,
      superseded: false,
      resolvedUrl: null,
      verified: false,
      unverified: true,
      warnings: [
        "Offline syntax check only (not verified): run live mode with DOS_API_KEY to verify active Vietnam MFN/FTA tariff rates.",
      ],
    };
  }

  return {
    ...item,
    mode: "offline",
    asOfDate: validDate,
    hasDriftAlert: Boolean(item.invalid),
    superseded: false,
    verified: false,
  };
}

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
      throw new Error("DOS_API_KEY is required for live DOS Legal Core API requests");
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

  async #request(method, pathWithQuery, body = undefined) {
    const url = `${this.baseUrl}${pathWithQuery}`;
    return fetchJsonStrict(url, {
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
   * Verifies a Canonical URI (`POST /v1/law/effectiveness`).
   */
  async verifyCanonicalUri(item, asOfDate) {
    const uri = validateCanonicalUri(item.canonicalUri);
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    const isVbhn = Boolean(item.isConsolidatedVbhn || isConsolidatedVbhnRef(uri, item.docNumber));
    const cacheKey = `law:${uri}:${validDate}`;

    let resolved = this.cache.get(cacheKey);
    if (!resolved) {
      const res = await this.#request("POST", "/effectiveness", {
        doc_uri_or_node_uri: uri,
        as_of_date: validDate,
      });

      if (res.status === 404) {
        resolved = {
          status: "UNRESOLVED",
          invalid: true,
          verified: false,
          hasDriftAlert: true,
          superseded: false,
          isConsolidatedVbhn: isVbhn,
          resolvedUrl: buildLuatAppUriUrl(uri),
          error: "Canonical URI not found in DOS Legal Core registry.",
          warnings: [],
        };
      } else if (res.ok) {
        const data = res.data;
        if (
          !data ||
          typeof data !== "object" ||
          typeof data.effectiveness_status !== "string" ||
          !VALID_EFFECTIVENESS_STATUSES.has(data.effectiveness_status)
        ) {
          throw new Error(
            `Malformed effectiveness payload for ${uri}: invalid effectiveness_status`
          );
        }
        const eff = data.effectiveness_status;
        const edges = Array.isArray(data.modifying_edges) ? data.modifying_edges : [];
        const activeEdges = edges.filter(
          (e) => !e?.effective_from || String(e.effective_from) <= validDate
        );
        const futureEdges = edges.filter(
          (e) => e?.effective_from && String(e.effective_from) > validDate
        );
        const apiWarnings = Array.isArray(data.warnings) ? data.warnings.map(String) : [];
        const supersededMatch = matchSupersededDecreeByUri(uri);
        const activeSupersededMatch =
          supersededMatch && validDate >= supersededMatch.supersededEffectiveDate
            ? supersededMatch
            : null;
        const isExpired = eff === "expired";
        const isNotYet = eff === "not_yet_effective";
        const isAmended = eff === "amended";
        const isReplaced = Boolean(
          isExpired &&
            (activeSupersededMatch ||
              activeEdges.some(
                (e) => e?.relation_type === "replaces" || e?.relation_type === "repeals"
              ))
        );

        const warnings = [...apiWarnings];
        if (isVbhn) {
          warnings.unshift(
            "Consolidated VBHN text (Văn bản hợp nhất): reference consolidation only — cite operative statutory enactments alongside VBHN references."
          );
        }
        if (isReplaced && activeSupersededMatch) {
          warnings.unshift(activeSupersededMatch.messageEn);
        } else if (activeEdges.length > 0) {
          warnings.push(
            `Modifying edges: ${activeEdges
              .slice(0, 5)
              .map((e) => `${e.relation_type} by ${e.source_node_uri} (${e.effective_from || "N/A"})`)
              .join("; ")}`
          );
        }
        if (futureEdges.length > 0) {
          warnings.push(
            `Upcoming modifying edges (after ${validDate}): ${futureEdges
              .slice(0, 5)
              .map((e) => `${e.relation_type} by ${e.source_node_uri} (${e.effective_from})`)
              .join("; ")}`
          );
        }

        resolved = {
          status: isReplaced
            ? "SUPERSEDED"
            : isExpired
              ? "EXPIRED"
              : isNotYet
                ? "NOT_YET_EFFECTIVE"
                : isAmended
                  ? "AMENDED"
                  : "VALID",
          effectivenessStatus: eff,
          effectivenessStatusVi: EFFECTIVENESS_LABELS_VI[eff] || eff,
          validRange: formatValidRange(data.valid_range),
          isConsolidatedVbhn: isVbhn,
          hasDriftAlert: eff !== "effective" || activeEdges.length > 0,
          superseded: isReplaced,
          replacementDocNumber:
            isReplaced && activeSupersededMatch
              ? activeSupersededMatch.replacementDocNumber
              : undefined,
          replacementUri:
            isReplaced && activeSupersededMatch
              ? activeSupersededMatch.replacementUri
              : undefined,
          replacementUrl:
            isReplaced && activeSupersededMatch
              ? buildLuatAppUriUrl(activeSupersededMatch.replacementUri)
              : undefined,
          resolvedUrl:
            sanitizeOfficialLegalUrl(data.source_url) || buildLuatAppUriUrl(uri),
          verified: !isExpired && !isNotYet,
          invalid: false,
          warnings: warnings.map((w) => redactSecrets(w, [this.apiKey])),
        };
      } else {
        const msg =
          res.data?.error?.message ||
          res.data?.message ||
          res.rawText.slice(0, 200) ||
          `HTTP ${res.status}`;
        throw new Error(
          redactSecrets(`Effectiveness check failed for ${uri} (HTTP ${res.status}): ${msg}`, [
            this.apiKey,
          ])
        );
      }

      this.cache.set(cacheKey, resolved);
    }

    return {
      ...item,
      ...resolved,
      mode: "live",
      asOfDate: validDate,
      warnings: [...(item.warnings || []), ...(resolved.warnings || [])],
    };
  }

  /**
   * Verifies a DVCQG TTHC procedure code (`GET /v1/law/procedures/{code}`).
   */
  async verifyProcedureCode(item, asOfDate) {
    const code = validateProcedureCode(item.procedureCode);
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    const cacheKey = `proc:${code}:${validDate}`;

    let resolved = this.cache.get(cacheKey);
    if (!resolved) {
      const qs = new URLSearchParams({ as_of_date: validDate }).toString();
      const res = await this.#request("GET", `/procedures/${encodeURIComponent(code)}?${qs}`);

      if (res.status === 404) {
        resolved = {
          status: "UNRESOLVED",
          invalid: true,
          verified: false,
          hasDriftAlert: true,
          superseded: false,
          error: "Procedure code not found in DVCQG registry.",
          warnings: [],
        };
      } else if (res.ok) {
        const detail = res.data;
        if (
          !detail ||
          typeof detail !== "object" ||
          Array.isArray(detail) ||
          typeof detail.procedure_code !== "string" ||
          detail.procedure_code.trim() !== code ||
          typeof detail.state !== "string" ||
          !detail.state.trim() ||
          typeof detail.source_url !== "string" ||
          !detail.source_url.trim() ||
          typeof detail.has_drift_alert !== "boolean" ||
          !Array.isArray(detail.legal_bases)
        ) {
          throw new Error(`Malformed or mismatched ProcedureDetail payload for ${code}`);
        }

        const safeUrl = sanitizeDvcqgUrl(detail.source_url);
        if (!safeUrl) {
          resolved = {
            status: "INVALID_DVCQG_URL",
            invalid: true,
            verified: false,
            hasDriftAlert: true,
            superseded: false,
            error:
              "API returned non-allowlisted procedure source_url (must match https://dichvucong.gov.vn/).",
            warnings: [],
          };
        } else {
          const stateUpper = detail.state.toUpperCase();
          const isExpired =
            stateUpper === "EXPIRED" || stateUpper === "REPEALED" || stateUpper === "ABOLISHED";
          const driftedBases = detail.legal_bases.filter((b) => b?.drift_alert === true);
          const hasDrift = detail.has_drift_alert || driftedBases.length > 0;
          const hasExpiredBasis = driftedBases.some(
            (b) => b?.effectiveness_status === "expired" || b?.drift_severity === "expired"
          );
          const warnings = hasDrift
            ? [
                redactSecrets(
                  driftedBases.length > 0
                    ? `Legal-basis drift alert: ${driftedBases
                        .map(
                          (b) =>
                            b.drift_message ||
                            `${b.doc_number || "legal basis"} (${b.drift_severity || "drift"})`
                        )
                        .join("; ")}`
                    : "Legal-basis drift alert detected; verify latest filing requirements on https://dichvucong.gov.vn/.",
                  [this.apiKey]
                ),
              ]
            : [];

          resolved = {
            status: isExpired ? "EXPIRED" : hasDrift ? "DRIFT_ALERT" : "VALID",
            invalid: isExpired,
            verified: !isExpired,
            hasDriftAlert: isExpired || hasDrift,
            superseded: isExpired || hasExpiredBasis,
            procedureName: typeof detail.name === "string" ? detail.name : undefined,
            resolvedUrl: safeUrl,
            warnings,
            ...(isExpired ? { error: `Procedure state is ${stateUpper}.` } : {}),
          };
        }
      } else {
        const msg =
          res.data?.error?.message ||
          res.data?.message ||
          res.rawText.slice(0, 200) ||
          `HTTP ${res.status}`;
        throw new Error(
          redactSecrets(`Procedure lookup failed for ${code} (HTTP ${res.status}): ${msg}`, [
            this.apiKey,
          ])
        );
      }

      this.cache.set(cacheKey, resolved);
    }

    return {
      ...item,
      ...resolved,
      mode: "live",
      asOfDate: validDate,
      warnings: [...(item.warnings || []), ...(resolved.warnings || [])],
    };
  }

  /**
   * Verifies a Vietnam HS tariff code (`GET /v1/law/hs-codes/{code}`).
   */
  async verifyHsCode(item, asOfDate) {
    const normalized = normalizeHsCodeInput(item.hsCode);
    if (!normalized) {
      return {
        ...item,
        mode: "live",
        asOfDate,
        status: "INVALID_HS_CODE",
        invalid: true,
        verified: false,
        hasDriftAlert: true,
        superseded: false,
        error: `Pre-HTTP validation rejected HS code "${item.hsCode}".`,
      };
    }
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    const cacheKey = `hs:${normalized}:${validDate}`;

    let resolved = this.cache.get(cacheKey);
    if (!resolved) {
      const qs = new URLSearchParams({ as_of_date: validDate }).toString();
      const res = await this.#request("GET", `/hs-codes/${encodeURIComponent(normalized)}?${qs}`);

      if (res.status === 404) {
        resolved = {
          status: "UNRESOLVED",
          invalid: true,
          verified: false,
          hasDriftAlert: true,
          superseded: false,
          error: "HS tariff code not found in Vietnam tariff schedule.",
          warnings: [],
        };
      } else if (res.ok) {
        const detail = res.data;
        const isoRe = /^\d{4}-\d{2}-\d{2}$/;
        const hasValidRange =
          detail?.valid_range === null ||
          (Array.isArray(detail?.valid_range) &&
            detail.valid_range.length === 2 &&
            typeof detail.valid_range[0] === "string" &&
            isoRe.test(detail.valid_range[0]) &&
            (detail.valid_range[1] === null ||
              (typeof detail.valid_range[1] === "string" && isoRe.test(detail.valid_range[1]))));

        if (
          !detail ||
          typeof detail !== "object" ||
          Array.isArray(detail) ||
          typeof detail.code !== "string" ||
          normalizeHsCodeInput(detail.code) !== normalized ||
          !hasValidRange
        ) {
          throw new Error(`Malformed or mismatched HsCodeDetail payload for ${normalized}`);
        }

        const warnings = [];
        let status = "VALID";
        let invalid = false;
        let verified = true;
        let hasDriftAlert = false;
        let error;

        if (detail.valid_range === null) {
          warnings.push(
            "HS tariff effective valid_range is unspecified; verify applicability with Vietnam Customs."
          );
        } else {
          const [start, end] = detail.valid_range;
          if (validDate < start) {
            status = "NOT_YET_EFFECTIVE";
            invalid = true;
            verified = false;
            hasDriftAlert = true;
            error = `HS tariff code is not yet effective until ${start}.`;
          } else if (typeof end === "string" && validDate >= end) {
            status = "EXPIRED";
            invalid = true;
            verified = false;
            hasDriftAlert = true;
            error = `HS tariff code expired on ${end}.`;
          }
        }

        const rates = Array.isArray(detail.rates) ? detail.rates : [];
        const formatRateVal = (textVal, pctVal) =>
          typeof textVal === "string" && textVal.trim()
            ? textVal.trim()
            : typeof pctVal === "number"
              ? `${pctVal}%`
              : "N/A";
        const mfnEntry = rates.find((r) => String(r?.regime || "").toUpperCase() === "MFN");
        const mfnText =
          typeof detail.mfn_rate_text === "string" && detail.mfn_rate_text.trim()
            ? detail.mfn_rate_text.trim()
            : typeof detail.mfn_rate_pct === "number"
              ? `${detail.mfn_rate_pct}%`
              : mfnEntry
                ? formatRateVal(mfnEntry.rate_text, mfnEntry.rate_pct)
                : "N/A";

        const NON_FTA_REGIMES = new Set(["MFN", "NORMAL", "EXPORT", "VAT", "SCT"]);
        let bestFta = "N/A";
        if (detail.best_fta_regime) {
          bestFta = `${detail.best_fta_regime} ${formatRateVal(detail.best_fta_rate_text, detail.best_fta_rate_pct)}`;
        } else if (
          detail.best_preferential_rate &&
          typeof detail.best_preferential_rate === "object" &&
          detail.best_preferential_rate.regime
        ) {
          bestFta = `${detail.best_preferential_rate.regime} ${formatRateVal(
            detail.best_preferential_rate.rate_text,
            detail.best_preferential_rate.rate_pct
          )}`;
        } else {
          const ftaCandidates = rates.filter(
            (r) => r?.regime && !NON_FTA_REGIMES.has(String(r.regime).toUpperCase())
          );
          if (ftaCandidates.length > 0) {
            const best = ftaCandidates.reduce((min, cur) => {
              const curPct = typeof cur.rate_pct === "number" ? cur.rate_pct : Infinity;
              const minPct = typeof min.rate_pct === "number" ? min.rate_pct : Infinity;
              return curPct < minPct ? cur : min;
            });
            bestFta = `${best.regime} ${formatRateVal(best.rate_text, best.rate_pct)}`;
          }
        }
        const sourceUri =
          typeof detail.source_doc_uri === "string" && detail.source_doc_uri
            ? detail.source_doc_uri
            : null;
        let safeSourceUrl = sanitizeOfficialLegalUrl(detail.source_url);
        if (!safeSourceUrl && sourceUri) {
          try {
            safeSourceUrl = buildLuatAppUriUrl(sourceUri);
          } catch {
            safeSourceUrl = null;
          }
        }

        resolved = {
          status,
          invalid,
          verified,
          hasDriftAlert,
          superseded: status === "EXPIRED",
          codeFormatted: detail.code_formatted || formatHsCodeDigits(normalized),
          hsDescription: typeof detail.description_vi === "string" ? detail.description_vi : undefined,
          tariffSummary: `MFN ${mfnText} | Best FTA: ${bestFta}${sourceUri ? ` | Basis: ${sourceUri}` : ""}`,
          resolvedUrl: safeSourceUrl,
          warnings,
          ...(error ? { error } : {}),
        };
      } else {
        const msg =
          res.data?.error?.message ||
          res.data?.message ||
          res.rawText.slice(0, 200) ||
          `HTTP ${res.status}`;
        throw new Error(
          redactSecrets(`HS tariff lookup failed for ${normalized} (HTTP ${res.status}): ${msg}`, [
            this.apiKey,
          ])
        );
      }

      this.cache.set(cacheKey, resolved);
    }

    return {
      ...item,
      ...resolved,
      mode: "live",
      asOfDate: validDate,
      warnings: [...(item.warnings || []), ...(resolved.warnings || [])],
    };
  }
}

export { BILINGUAL_DISCLAIMER };
