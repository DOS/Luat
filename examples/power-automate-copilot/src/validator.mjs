#!/usr/bin/env node
/**
 * Zero-dependency validator & fail-closed compliance guardrail helpers for the
 * DOS Law Microsoft Power Automate Custom Connector & M365 Copilot Declarative Agent starter.
 *
 * Pure Node.js standard library (ESM).
 *
 * @license Apache-2.0
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const CANONICAL_HOST = "api.dos.ai";
export const CANONICAL_BASE_PATH = "/v1/law";
export const CANONICAL_BASE_URL = "https://api.dos.ai/v1/law";
export const DVCQG_ORIGIN = "https://dichvucong.gov.vn/";

export const EN_DISCLAIMER =
  "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.";

export const VI_DISCLAIMER =
  "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.";

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en: EN_DISCLAIMER,
  vi: VI_DISCLAIMER,
});

export const EXPECTED_OPERATIONS = Object.freeze([
  "searchLaws",
  "getArticle",
  "getLawAsOf",
  "checkEffectiveness",
  "getRelatedLaws",
  "verifyCitation",
  "searchHsCodes",
  "getHsCodeDetail",
  "searchProcedures",
  "getProcedure",
]);

export const EXPECTED_21_HS_REGIMES = Object.freeze([
  "MFN",
  "NORMAL",
  "EXPORT",
  "VAT",
  "SCT",
  "ATIGA",
  "ACFTA",
  "AJCEP",
  "VJEPA",
  "AKFTA",
  "AANZFTA",
  "AIFTA",
  "VKFTA",
  "VCFTA",
  "VN_EAEU",
  "CPTPP",
  "EVFTA",
  "UKVFTA",
  "RCEP",
  "AHKFTA",
  "VIFTA",
]);

export const EXPECTED_PROCEDURE_LEVELS = Object.freeze(["ministry", "province", "ward"]);

/**
 * Issue #545-aligned offline sample fixtures for deterministic unit testing and dry runs.
 * - Decree 01/2021/NĐ-CP is expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01).
 * - "Đăng ký khai sinh" maps to official MOJ/DVCQG code 1.001193.
 * - "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế" maps to official DVCQG code 1.004602.
 */
export const OFFLINE_FIXTURES = Object.freeze({
  effectivenessExpiredDecree01: Object.freeze({
    uri: "vn/nd/2021/01-nd-cp",
    as_of_date: "2026-12-24",
    effectiveness_status: "expired",
    valid_range: ["2021-01-04", "2025-06-30"],
    modifying_edges: [
      {
        edge_id: "00000000-0000-4000-8000-000000000545",
        relation_type: "replaces",
        source_node_uri: "vn/nd/2025/168-nd-cp",
        effective_from: "2025-07-01",
      },
    ],
    warnings: [
      "Decree 01/2021/NĐ-CP is expired and replaced by Decree 168/2025/NĐ-CP effective 2025-07-01.",
    ],
  }),
  procedureEnterpriseDrifted: Object.freeze({
    procedure_code: "2.002043.H26",
    slug: "dang-ky-thanh-lap-doanh-nghiep",
    name: "Đăng ký thành lập doanh nghiệp",
    source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
    as_of_date: "2026-12-24",
    legal_basis_count: 2,
    linked_legal_basis_count: 2,
    has_drift_alert: true,
    legal_bases: [
      {
        id: "00000000-0000-4000-8000-000000000101",
        raw_code: "59/2020/QH14",
        doc_number: "59/2020/QH14",
        title: "Luật Doanh nghiệp 2020",
        ordinal: 1,
        doc_uri: "vn/luat/2020/59-2020-qh14",
        effectiveness_status: "effective",
        is_partially_repealed: false,
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
      {
        id: "00000000-0000-4000-8000-000000000102",
        raw_code: "01/2021/NĐ-CP",
        doc_number: "01/2021/NĐ-CP",
        title: "Nghị định về đăng ký doanh nghiệp",
        ordinal: 2,
        doc_uri: "vn/nd/2021/01-nd-cp",
        effectiveness_status: "expired",
        is_partially_repealed: false,
        drift_alert: true,
        drift_severity: "expired",
        drift_message:
          "Nghị định 01/2021/NĐ-CP đã hết hiệu lực và được thay thế bởi Nghị định 168/2025/NĐ-CP từ ngày 2025-07-01.",
      },
    ],
  }),
  procedureBirthRegistration: Object.freeze({
    procedure_code: "1.001193",
    slug: "dang-ky-khai-sinh",
    name: "Đăng ký khai sinh",
    source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
    as_of_date: "2026-12-24",
    legal_basis_count: 1,
    linked_legal_basis_count: 1,
    has_drift_alert: false,
    legal_bases: [
      {
        id: "00000000-0000-4000-8000-000000000201",
        raw_code: "60/2014/QH13",
        doc_number: "60/2014/QH13",
        title: "Luật Hộ tịch 2014",
        ordinal: 1,
        doc_uri: "vn/luat/2014/60-2014-qh13",
        effectiveness_status: "effective",
        is_partially_repealed: false,
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
    ],
  }),
  procedureIntlTravelLicense: Object.freeze({
    procedure_code: "1.004602",
    slug: "cap-giay-phep-kinh-doanh-dich-vu-lu-hanh-quoc-te",
    name: "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
    source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
    as_of_date: "2026-12-24",
    legal_basis_count: 1,
    linked_legal_basis_count: 1,
    has_drift_alert: false,
    legal_bases: [
      {
        id: "00000000-0000-4000-8000-000000000301",
        raw_code: "09/2017/QH14",
        doc_number: "09/2017/QH14",
        title: "Luật Du lịch 2017",
        ordinal: 1,
        doc_uri: "vn/luat/2017/09-2017-qh14",
        effectiveness_status: "effective",
        is_partially_repealed: false,
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
    ],
  }),
  hsCoffeeEvfta: Object.freeze({
    code: "09012110",
    code_formatted: "0901.21.10",
    level: 8,
    chapter: "09",
    description_vi: "Cà phê đã rang, chưa khử chất caffein - Chưa xay",
    description_en: "Roasted coffee, not decaffeinated - Unground",
    source_doc_uri: "vn/nd/2023/26-nd-cp",
    source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=26",
    mfn_rate_pct: 15,
    mfn_rate_text: "15%",
    best_fta_regime: "EVFTA",
    best_fta_rate_pct: 0,
    best_fta_rate_text: "0%",
    best_fta_co_form: "EUR.1",
  }),
  vbhnConsolidatedSample: Object.freeze({
    doc_uri: "vn/vbhn/2023/01-vbhn-vpqh",
    doc_number: "01/VBHN-VPQH",
    doc_type: "vbhn",
    consolidation_type: "official_consolidated",
  }),
});

/**
 * Strictly validates that an endpoint URL is pinned to https://api.dos.ai/v1/law
 * (or a clean subpath beneath /v1/law/) with zero credentials, HTTP downgrade, or traversal.
 */
export function assertPinnedDosLawUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    throw new Error("DOS Law endpoint URL must be a non-empty string.");
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`Host pinning violation: protocol must be https:, got ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("Host pinning violation: URL must not embed credentials.");
  }
  if (parsed.hostname.toLowerCase() !== CANONICAL_HOST || parsed.port) {
    throw new Error(
      `Host pinning violation: expected host ${CANONICAL_HOST}, got ${parsed.host}`
    );
  }
  const rawPath = rawUrl.trim().split(/[?#]/, 1)[0];
  if (rawPath.includes("..") || parsed.pathname.includes("..") || /%2e|%2f|%5c/i.test(rawPath)) {
    throw new Error("Host pinning violation: path traversal segments are disallowed.");
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  if (
    normalizedPath !== CANONICAL_BASE_PATH &&
    !normalizedPath.startsWith(`${CANONICAL_BASE_PATH}/`)
  ) {
    throw new Error(
      `Host pinning violation: path must start with ${CANONICAL_BASE_PATH}, got ${parsed.pathname}`
    );
  }
  return `${parsed.origin}${normalizedPath}${parsed.search}`;
}

/**
 * Validates official National Public Service Portal (DVCQG) provenance URL.
 * Strictly requires https://dichvucong.gov.vn/... (rejects HTTP, spoofed subdomains, credentials).
 */
export function sanitizeDvcqgSourceUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.hostname.toLowerCase() !== "dichvucong.gov.vn" || parsed.port) return null;
  return parsed.toString();
}

/**
 * Detects whether a document or response represents a VBHN (Văn bản hợp nhất) or synthesized
 * consolidated text requiring verification against underlying primary statutory texts.
 */
export function detectVbhnPrimarySourceRequirement(doc) {
  if (!doc || typeof doc !== "object") {
    return { requiresPrimarySourceCheck: false, reasons: [] };
  }
  const reasons = [];
  const docType = String(doc.doc_type ?? "").toLowerCase();
  const docUri = String(doc.doc_uri ?? doc.node_uri ?? "").toLowerCase();
  const docNumber = String(doc.doc_number ?? doc.cited_doc_number ?? "").toUpperCase();
  const consolidationType = String(doc.consolidation_type ?? "").toLowerCase();

  if (docType === "vbhn" || docType === "van_ban_hop_nhat") {
    reasons.push(`doc_type=${docType}`);
  }
  if (/(?:^|\/)vbhn(?:\/|$)/.test(docUri)) {
    reasons.push(`doc_uri=${docUri}`);
  }
  if (/\bVBHN\b/.test(docNumber)) {
    reasons.push(`doc_number=${docNumber}`);
  }
  if (consolidationType === "synthesized" || consolidationType === "official_consolidated") {
    reasons.push(`consolidation_type=${consolidationType}`);
  }

  const requiresPrimarySourceCheck = reasons.length > 0;
  return {
    requiresPrimarySourceCheck,
    reasons,
    guidanceEn: requiresPrimarySourceCheck
      ? "Consolidated text (VBHN) detected: verify underlying primary statutory acts and amending decrees via getRelatedLaws + checkEffectiveness before final legal approval."
      : null,
    guidanceVi: requiresPrimarySourceCheck
      ? "Phát hiện Văn bản hợp nhất (VBHN): cần đối chiếu văn bản quy phạm pháp luật gốc và các văn bản sửa đổi, bổ sung qua getRelatedLaws + checkEffectiveness trước khi phê duyệt."
      : null,
  };
}

/**
 * Fail-closed legal-basis drift gate for DVCQG Administrative Procedures (TTHC).
 * Blocks unless official DVCQG provenance is present, has_drift_alert === false,
 * counts are valid non-negative integers with full linkage, and every legal basis
 * has a non-empty doc_uri, effectiveness_status === "effective", drift_alert === false,
 * and is_partially_repealed === false.
 */
export function evaluateProcedureDriftGate(procedureDetail) {
  const blockers = [];
  if (!procedureDetail || typeof procedureDetail !== "object") {
    return {
      approved: false,
      decision: "HOLD_FOR_LEGAL_REVIEW",
      procedure_code: null,
      source_url: null,
      drifted_bases: [],
      blockers: ["Missing or malformed procedureDetail payload; fail-closed review required."],
      disclaimer: BILINGUAL_DISCLAIMER,
    };
  }

  const safeSourceUrl = sanitizeDvcqgSourceUrl(procedureDetail.source_url);
  if (!safeSourceUrl) {
    blockers.push(
      "Missing or non-official DVCQG provenance URL (source_url must start with https://dichvucong.gov.vn/)."
    );
  }

  if (procedureDetail.has_drift_alert === true) {
    blockers.push("Procedure reports has_drift_alert=true.");
  } else if (procedureDetail.has_drift_alert !== false) {
    blockers.push("Missing or non-boolean has_drift_alert field; fail-closed review required.");
  }

  const hasValidLegalBasesArray = Array.isArray(procedureDetail.legal_bases);
  if (!hasValidLegalBasesArray) {
    blockers.push("Missing or non-array legal_bases field; fail-closed review required.");
  }
  const legalBases = hasValidLegalBasesArray ? procedureDetail.legal_bases : [];

  const basisCount = procedureDetail.legal_basis_count;
  const linkedCount = procedureDetail.linked_legal_basis_count;
  const countsValid =
    Number.isInteger(basisCount) &&
    basisCount >= 0 &&
    Number.isInteger(linkedCount) &&
    linkedCount >= 0;

  if (!countsValid) {
    blockers.push(
      "Missing or invalid legal_basis_count / linked_legal_basis_count integers; fail-closed review required."
    );
  } else {
    if (basisCount === 0 || legalBases.length === 0) {
      blockers.push(
        "Procedure has zero verified legal bases (legal_basis_count=0 or empty legal_bases); fail-closed review required."
      );
    }
    if (linkedCount < basisCount) {
      blockers.push(
        `Procedure legal bases are only partially linked (${linkedCount}/${basisCount}); fail-closed review required.`
      );
    }
    if (legalBases.length < basisCount) {
      blockers.push(
        `Procedure legal_bases array length (${legalBases.length}) is smaller than legal_basis_count (${basisCount}); fail-closed review required.`
      );
    }
  }

  const driftedBases = [];
  for (const basis of legalBases) {
    const status = basis?.effectiveness_status ?? null;
    const missingDocUri = typeof basis?.doc_uri !== "string" || basis.doc_uri.trim().length === 0;
    const isDrifted =
      !basis ||
      typeof basis !== "object" ||
      basis.drift_alert !== false ||
      basis.is_partially_repealed !== false ||
      missingDocUri ||
      status !== "effective";
    if (isDrifted) {
      const label = basis?.doc_number ?? basis?.raw_code ?? "unknown";
      const severity =
        basis?.drift_severity ??
        (status !== "effective" ? (status ?? "unlinked_or_unknown") : "unlinked");
      const message =
        basis?.drift_message ??
        (missingDocUri
          ? "Legal basis is not linked to a canonical doc_uri in the statutory graph."
          : status !== "effective"
            ? `Legal basis effectiveness_status is ${String(status)} (must be 'effective').`
            : "Legal basis failed fail-closed drift checks.");
      driftedBases.push({
        doc_number: label,
        doc_uri: basis?.doc_uri ?? null,
        effectiveness_status: status,
        drift_severity: severity,
        drift_message: message,
      });
      blockers.push(`Legal basis ${label} flagged (${severity}: ${message}).`);
    }
  }

  const approved = blockers.length === 0;
  return {
    approved,
    decision: approved ? "PASS_TO_APPROVAL" : "HOLD_FOR_LEGAL_REVIEW",
    procedure_code: procedureDetail.procedure_code ?? null,
    source_url: safeSourceUrl,
    drifted_bases: driftedBases,
    blockers,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}

/**
 * Fail-closed citation approval gate for SharePoint/Teams contract workflows.
 * Requires both a grounded verifyCitation response (with non-empty evidence and
 * non-insufficient confidence) and a deterministic checkEffectiveness response
 * confirming effectiveness_status === "effective", with zero VBHN-only citations.
 */
export function evaluateCitationApprovalGate(verifyResponse, effectivenessResponse) {
  const blockers = [];
  const warnings = [];

  if (!verifyResponse || typeof verifyResponse !== "object") {
    blockers.push("Missing verifyCitation response.");
  } else {
    if (verifyResponse.verdict !== "supported") {
      blockers.push(`Citation verdict is '${verifyResponse.verdict ?? "unknown"}' (must be 'supported').`);
    }
    if (verifyResponse.citation_exists !== true) {
      blockers.push("Cited provision was not found in the statutory corpus.");
    }
    if (verifyResponse.effective_on_date !== true) {
      blockers.push("Cited provision is not effective on the target as_of_date.");
    }

    const evidencePack = verifyResponse.evidence_pack;
    if (!evidencePack || typeof evidencePack !== "object") {
      blockers.push("Missing evidence_pack in verifyCitation response; fail-closed review required.");
    } else {
      if (!["high", "medium"].includes(evidencePack.confidence)) {
        blockers.push(
          `EvidencePack confidence is '${String(evidencePack.confidence ?? "missing")}' (must be 'high' or 'medium'); fail-closed review required.`
        );
      }
      if (!Array.isArray(evidencePack.evidence) || evidencePack.evidence.length === 0) {
        blockers.push("EvidencePack evidence array is missing or empty; fail-closed review required.");
      } else {
        for (const item of evidencePack.evidence) {
          if (!item || typeof item !== "object") {
            blockers.push("Malformed non-object evidence item in EvidencePack; fail-closed review required.");
            continue;
          }
          if (item.effectiveness_at_date !== "effective") {
            blockers.push(
              `Evidence item ${item.doc_number ?? item.node_uri ?? "unknown"} has effectiveness_at_date='${String(item.effectiveness_at_date ?? "missing")}' (must be 'effective').`
            );
          }
          const vbhn = detectVbhnPrimarySourceRequirement(item);
          if (vbhn.requiresPrimarySourceCheck) {
            warnings.push(vbhn.guidanceEn);
            blockers.push(
              `VBHN consolidated citation (${item.doc_number ?? item.node_uri ?? item.doc_uri ?? "unknown"}) requires primary-source statutory check.`
            );
          }
        }
      }
    }
  }

  if (!effectivenessResponse || typeof effectivenessResponse !== "object") {
    blockers.push("Missing checkEffectiveness response; fail-closed review required.");
  } else {
    if (effectivenessResponse.effectiveness_status !== "effective") {
      blockers.push(
        `Point-in-time effectiveness status is '${effectivenessResponse.effectiveness_status ?? "unknown"}' for ${effectivenessResponse.uri ?? "unknown"} on ${effectivenessResponse.as_of_date ?? "unknown"}.`
      );
    }
    const effUri =
      typeof effectivenessResponse.uri === "string"
        ? effectivenessResponse.uri.trim().replace(/^\/+|\/+$/g, "")
        : "";
    if (!effUri) {
      blockers.push("Missing checkEffectiveness.uri; fail-closed review required.");
    } else if (Array.isArray(verifyResponse?.evidence_pack?.evidence) && verifyResponse.evidence_pack.evidence.length > 0) {
      const matchesEvidenceUri = verifyResponse.evidence_pack.evidence.some((item) => {
        const nodeUri =
          typeof item?.node_uri === "string"
            ? item.node_uri.trim().replace(/^\/+|\/+$/g, "")
            : "";
        if (!nodeUri) return false;
        return (
          effUri === nodeUri ||
          nodeUri.startsWith(`${effUri}/`) ||
          effUri.startsWith(`${nodeUri}/`)
        );
      });
      if (!matchesEvidenceUri) {
        blockers.push(
          `checkEffectiveness.uri ('${effUri}') does not match any verified evidence node_uri; fail-closed review required.`
        );
      }
    }

    const effDate =
      typeof effectivenessResponse.as_of_date === "string"
        ? effectivenessResponse.as_of_date.trim()
        : "";
    const packDate =
      typeof verifyResponse?.evidence_pack?.query_as_of_date === "string"
        ? verifyResponse.evidence_pack.query_as_of_date.trim()
        : "";
    if (!effDate || !packDate || effDate !== packDate) {
      blockers.push(
        `Point-in-time date mismatch or missing date between checkEffectiveness.as_of_date ('${effDate || "missing"}') and evidence_pack.query_as_of_date ('${packDate || "missing"}').`
      );
    }

    const vbhn = detectVbhnPrimarySourceRequirement({
      doc_uri: effectivenessResponse.uri,
    });
    if (vbhn.requiresPrimarySourceCheck) {
      warnings.push(vbhn.guidanceEn);
      blockers.push(
        `VBHN URI (${effectivenessResponse.uri}) requires primary-source statutory verification.`
      );
    }
  }

  const approved = blockers.length === 0;
  return {
    approved,
    decision: approved ? "PASS_TO_APPROVAL" : "HOLD_FOR_LEGAL_REVIEW",
    blockers,
    warnings,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}

/**
 * Redacts DOS API keys and Bearer tokens from error messages or workflow logs.
 */
export function redactSecrets(input, extraSecrets = []) {
  let out = String(input ?? "");
  for (const secret of extraSecrets) {
    if (typeof secret === "string" && secret.length >= 4) {
      out = out.split(secret).join("[REDACTED]");
    }
  }
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/-]{6,}/gi, "Bearer [REDACTED]");
  out = out.replace(/\bdos_sk_[A-Za-z0-9_-]{4,}/g, "dos_sk_[REDACTED]");
  return out;
}

/**
 * Validates all Power Automate Custom Connector and M365 Copilot Declarative Agent manifests
 * inside a starter directory.
 */
export function validateStarterManifests(starterDir) {
  const errors = [];
  const check = (cond, msg) => {
    if (!cond) errors.push(msg);
  };

  const requiredFiles = [
    "apiDefinition.swagger.json",
    "apiProperties.json",
    "declarativeAgent.json",
    "ai-plugin.json",
    "openapi-copilot.json",
    "package.json",
    "README.md",
    "README.vi.md",
    "flows/sharepoint-contract-approval.flow.example.json",
  ];

  for (const rel of requiredFiles) {
    check(existsSync(join(starterDir, rel)), `Missing required file: ${rel}`);
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const swagger = JSON.parse(readFileSync(join(starterDir, "apiDefinition.swagger.json"), "utf8"));
  const apiProps = JSON.parse(readFileSync(join(starterDir, "apiProperties.json"), "utf8"));
  const agent = JSON.parse(readFileSync(join(starterDir, "declarativeAgent.json"), "utf8"));
  const plugin = JSON.parse(readFileSync(join(starterDir, "ai-plugin.json"), "utf8"));
  const copilotOpenApi = JSON.parse(readFileSync(join(starterDir, "openapi-copilot.json"), "utf8"));

  // Swagger 2.0 checks
  check(swagger.swagger === "2.0", `apiDefinition.swagger.json must declare swagger "2.0"`);
  check(swagger.host === CANONICAL_HOST, `apiDefinition.swagger.json host must be "${CANONICAL_HOST}"`);
  check(swagger.basePath === CANONICAL_BASE_PATH, `apiDefinition.swagger.json basePath must be "${CANONICAL_BASE_PATH}"`);
  check(
    JSON.stringify(swagger.schemes) === JSON.stringify(["https"]),
    `apiDefinition.swagger.json schemes must be ["https"]`
  );
  check(
    swagger.securityDefinitions?.api_key?.type === "apiKey" &&
      swagger.securityDefinitions?.api_key?.in === "header" &&
      swagger.securityDefinitions?.api_key?.name === "Authorization",
    `apiDefinition.swagger.json must define header apiKey securityDefinitions.api_key`
  );

  // apiProperties.json checks
  check(
    apiProps.properties?.connectionParameters?.api_key?.type === "securestring",
    `apiProperties.json must define securestring connectionParameters.api_key`
  );
  check(
    apiProps.properties?.connectionParameters?.api_key?.uiDefinition?.constraints?.clearText === false,
    `apiProperties.json api_key must mask input (clearText: false)`
  );

  // Copilot OpenAPI 3.0.3 checks
  check(copilotOpenApi.openapi === "3.0.3", `openapi-copilot.json must declare openapi "3.0.3"`);
  check(
    copilotOpenApi.servers?.length === 1 &&
      copilotOpenApi.servers[0]?.url === CANONICAL_BASE_URL,
    `openapi-copilot.json must pin a single server ${CANONICAL_BASE_URL}`
  );

  // Operation parity between Swagger 2.0, OpenAPI 3.0.3, and ai-plugin.json
  const swaggerOps = Object.values(swagger.paths ?? {}).flatMap((p) =>
    Object.values(p).map((op) => op.operationId)
  );
  const copilotOps = Object.values(copilotOpenApi.paths ?? {}).flatMap((p) =>
    Object.values(p).map((op) => op.operationId)
  );
  const pluginOps = (plugin.functions ?? []).map((f) => f.name);
  const runtimeOps = plugin.runtimes?.[0]?.run_for_functions ?? [];

  check(
    JSON.stringify(swaggerOps) === JSON.stringify(EXPECTED_OPERATIONS),
    `apiDefinition.swagger.json operations mismatch: ${JSON.stringify(swaggerOps)}`
  );
  check(
    JSON.stringify(copilotOps) === JSON.stringify(EXPECTED_OPERATIONS),
    `openapi-copilot.json operations mismatch: ${JSON.stringify(copilotOps)}`
  );
  check(
    JSON.stringify(pluginOps) === JSON.stringify(EXPECTED_OPERATIONS),
    `ai-plugin.json functions mismatch: ${JSON.stringify(pluginOps)}`
  );
  check(
    JSON.stringify(runtimeOps) === JSON.stringify(EXPECTED_OPERATIONS),
    `ai-plugin.json runtime run_for_functions mismatch: ${JSON.stringify(runtimeOps)}`
  );

  // Declarative Agent v1.2 checks
  check(
    agent.$schema ===
      "https://developer.microsoft.com/json-schemas/copilot/declarative-agent/v1.2/schema.json",
    `declarativeAgent.json must reference Microsoft Declarative Agent v1.2 schema`
  );
  check(agent.version === "v1.2", `declarativeAgent.json version must be "v1.2"`);
  check(typeof agent.name === "string" && agent.name.length > 0 && agent.name.length <= 100, `declarativeAgent.json name must be 1..100 chars`);
  check(
    typeof agent.description === "string" && agent.description.length <= 1000,
    `declarativeAgent.json description must be <= 1000 chars`
  );
  check(
    typeof agent.instructions === "string" && agent.instructions.length <= 8000,
    `declarativeAgent.json instructions must be <= 8000 chars`
  );
  check(
    agent.actions?.some((a) => a.file === "ai-plugin.json"),
    `declarativeAgent.json actions must reference ai-plugin.json`
  );

  // API Plugin v2.2 checks
  check(
    plugin.$schema ===
      "https://developer.microsoft.com/json-schemas/copilot/plugin/v2.2/schema.json",
    `ai-plugin.json must reference Microsoft API Plugin v2.2 schema`
  );
  check(plugin.schema_version === "v2.2", `ai-plugin.json schema_version must be "v2.2"`);
  check(
    plugin.runtimes?.[0]?.type === "OpenApi" &&
      plugin.runtimes?.[0]?.auth?.type === "ApiKeyPluginVault" &&
      plugin.runtimes?.[0]?.spec?.url === "openapi-copilot.json",
    `ai-plugin.json runtime must use OpenApi + ApiKeyPluginVault + openapi-copilot.json`
  );

  return { ok: errors.length === 0, errors };
}

function main() {
  const starterDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const result = validateStarterManifests(starterDir);
  if (!result.ok) {
    process.stderr.write(`Validation FAILED (${result.errors.length} error(s)):\n`);
    for (const err of result.errors) {
      process.stderr.write(`  - ${err}\n`);
    }
    process.exit(1);
  }
  process.stdout.write(
    `OK: Power Automate Custom Connector & M365 Copilot Declarative Agent manifests verified (${EXPECTED_OPERATIONS.length} read-only operations pinned to ${CANONICAL_BASE_URL}).\n`
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main();
}
