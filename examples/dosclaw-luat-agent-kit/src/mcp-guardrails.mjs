/**
 * 22-MCP tool catalog, pre-call argument guardrails, fail-closed legal decision gates
 * (citation verification, VBHN primary-source checks, DVCQG TTHC provenance & #545 Decree
 * 01/2021/NĐ-CP -> 168/2025/NĐ-CP drift detection, regulatory impact human-review enforcement),
 * and offline fixtures for `examples/dosclaw-luat-agent-kit`.
 *
 * Strictly aligned with `mcp/tools.json` (22 tools) and `mcp/configs/dosclaw.json`.
 * Zero external dependencies — Node.js 20+ built-ins only.
 *
 * @license Apache-2.0
 */

import {
  BILINGUAL_DISCLAIMER,
  DVCQG_ORIGIN_PREFIX,
  KitValidationError,
  sanitizeDvcqgUrl,
  sanitizePrecedentUrl,
  validateIsoDate,
  validateWebhookUrl,
} from "./security.mjs";

export const CANONICAL_22_MCP_TOOLS = Object.freeze([
  "search_laws",
  "get_article",
  "get_law_as_of",
  "check_effectiveness",
  "compare_versions",
  "get_related_laws",
  "get_recent_changes",
  "get_wiki_topic",
  "verify_citation",
  "check_obligations",
  "subscribe_changes",
  "assess_regulatory_impact",
  "search_precedents",
  "get_precedent",
  "search_templates",
  "get_template",
  "check_business_risk",
  "check_invoice_vendor_risk",
  "search_hs_codes",
  "get_hs_tariff",
  "search_procedures",
  "get_procedure",
  "screen_decree_141",
  "screen_decree_441",
  "check_vat_2027",
  "check_pit_bhxh_2026",
]);

const CANONICAL_22_TOOL_SET = new Set(CANONICAL_22_MCP_TOOLS);

export const MUTATING_MCP_TOOLS = Object.freeze(new Set(["subscribe_changes"]));

export const CANONICAL_21_HS_REGIMES = Object.freeze([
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

const HS_REGIME_SET = new Set(CANONICAL_21_HS_REGIMES);

export const CANONICAL_PROCEDURE_LEVELS = Object.freeze(["ministry", "province", "ward"]);
const PROCEDURE_LEVEL_SET = new Set(CANONICAL_PROCEDURE_LEVELS);

const CANONICAL_URI_RE =
  /^vn\/(?:hp|bl|luat|nq|pl|l|nd|qd|tt|ttlt|ct|vbhn|cv|tb|khac)\/(?:19|20|21)\d{2}\/[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\/(?:part|ch|sec|art|cl|pt|app)-[a-z0-9]+(?:-[a-z0-9]+)*)*$/;
const TAX_CODE_RE = /^(\d{10}|\d{10}-\d{3}|\d{12})$/;
const HS_CODE_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;
const PROCEDURE_CODE_OR_SLUG_RE = /^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
const PRECEDENT_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TEMPLATE_ID_RE =
  /^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$/;
const PERIOD_YM_RE = /^[0-9]{4}-(0[1-9]|1[0-2])$/;

const SERVER_BOUND_FORBIDDEN_KEYS = Object.freeze(["tenant_org_id"]);

/**
 * Offline #545 parity fixtures mirroring canonical DOS Legal Core MCP responses.
 */
export const OFFLINE_LEGAL_FIXTURES = Object.freeze({
  effectivenessExpiredDecree01: Object.freeze({
    uri: "vn/nd/2021/01-nd-cp",
    as_of_date: "2026-12-24",
    effectiveness_status: "expired",
    valid_range: ["2021-01-04", "2025-07-01"],
    modifying_edges: [
      {
        edge_id: "11111111-1111-4111-8111-111111111545",
        relation_type: "replaces",
        source_node_uri: "vn/nd/2025/168-nd-cp",
        effective_from: "2025-07-01",
      },
    ],
    warnings: [
      "Decree 01/2021/NĐ-CP expired on 2025-07-01 and was replaced by Decree 168/2025/NĐ-CP.",
    ],
  }),
  procedureBirthRegistration: Object.freeze({
    procedure_code: "1.001193",
    name: "Đăng ký khai sinh",
    as_of_date: "2026-12-24",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
    legal_basis_count: 1,
    linked_legal_basis_count: 1,
    has_drift_alert: false,
    legal_bases: [
      {
        doc_number: "60/2014/QH13",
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
    name: "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
    as_of_date: "2026-12-24",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
    legal_basis_count: 1,
    linked_legal_basis_count: 1,
    has_drift_alert: false,
    legal_bases: [
      {
        doc_number: "09/2017/QH14",
        doc_uri: "vn/luat/2017/09-2017-qh14",
        effectiveness_status: "effective",
        is_partially_repealed: false,
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
    ],
  }),
  procedureEnterpriseDrifted: Object.freeze({
    procedure_code: "2.002043",
    name: "Đăng ký thành lập công ty cổ phần",
    as_of_date: "2026-12-24",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
    legal_basis_count: 1,
    linked_legal_basis_count: 1,
    has_drift_alert: true,
    legal_bases: [
      {
        doc_number: "01/2021/NĐ-CP",
        doc_uri: "vn/nd/2021/01-nd-cp",
        effectiveness_status: "expired",
        is_partially_repealed: false,
        drift_alert: true,
        drift_severity: "expired",
        drift_message:
          "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01); confirm latest filing checklist on DVCQG.",
      },
    ],
  }),
});

function hasForbiddenServerBoundKey(value) {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenServerBoundKey(item));
  }
  for (const [key, nested] of Object.entries(value)) {
    if (SERVER_BOUND_FORBIDDEN_KEYS.includes(key)) {
      return true;
    }
    if (hasForbiddenServerBoundKey(nested)) {
      return true;
    }
  }
  return false;
}

function assertCanonicalUri(value, fieldName) {
  if (typeof value !== "string" || value.trim().length < 8 || value.trim().length > 256 || !CANONICAL_URI_RE.test(value.trim())) {
    throw new KitValidationError(`${fieldName} must be a canonical ELI/AKN URI (e.g., vn/nd/2025/168-nd-cp)`);
  }
}

/**
 * Validates a DOS Claw -> DOS Legal Core MCP tool invocation before dispatch.
 * Enforces the 22-tool allowlist, blocks server-bound tenant identifiers, validates
 * required arguments, and requires explicit owner confirmation for mutating tools.
 */
export function validateMcpToolCall(toolName, args = {}, options = {}) {
  const { ownerApprovedMutation = false } = options;

  if (typeof toolName !== "string" || !CANONICAL_22_TOOL_SET.has(toolName)) {
    throw new KitValidationError(
      `Unsupported MCP tool "${String(toolName)}": must be one of the 22 canonical tools in mcp/tools.json`
    );
  }
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    throw new KitValidationError(`MCP tool "${toolName}" arguments must be a plain object`);
  }
  if (hasForbiddenServerBoundKey(args)) {
    throw new KitValidationError(
      `MCP tool "${toolName}" must never pass server-bound tenant identifiers`
    );
  }

  if (MUTATING_MCP_TOOLS.has(toolName) && !ownerApprovedMutation) {
    throw new KitValidationError(
      `Mutating MCP tool "${toolName}" requires explicit owner confirmation (ownerApprovedMutation: true)`
    );
  }

  switch (toolName) {
    case "search_laws": {
      if (typeof args.query !== "string" || args.query.trim().length === 0 || args.query.length > 1000) {
        throw new KitValidationError("search_laws requires query (1..1000 chars)");
      }
      if (args.scope === "central" && typeof args.province === "string" && args.province.trim().length > 0) {
        throw new KitValidationError("search_laws cannot combine scope='central' with province");
      }
      if (args.as_of_date !== undefined) {
        validateIsoDate(args.as_of_date, "as_of_date");
      }
      break;
    }
    case "get_article": {
      assertCanonicalUri(args.node_uri, "node_uri");
      if (args.as_of_date !== undefined) {
        validateIsoDate(args.as_of_date, "as_of_date");
      }
      break;
    }
    case "get_law_as_of": {
      assertCanonicalUri(args.doc_uri, "doc_uri");
      validateIsoDate(args.as_of_date, "as_of_date");
      if (args.locale !== undefined && args.locale !== "vi" && args.locale !== "en") {
        throw new KitValidationError("get_law_as_of locale must be 'vi' or 'en'");
      }
      break;
    }
    case "check_effectiveness": {
      assertCanonicalUri(args.doc_uri_or_node_uri, "doc_uri_or_node_uri");
      validateIsoDate(args.as_of_date, "as_of_date");
      break;
    }
    case "compare_versions": {
      assertCanonicalUri(args.node_uri, "node_uri");
      const a = validateIsoDate(args.date_a, "date_a");
      const b = validateIsoDate(args.date_b, "date_b");
      if (a > b) {
        throw new KitValidationError("compare_versions requires date_a <= date_b");
      }
      break;
    }
    case "get_related_laws": {
      assertCanonicalUri(args.doc_uri, "doc_uri");
      if (args.depth !== undefined && (!Number.isInteger(args.depth) || args.depth < 1 || args.depth > 3)) {
        throw new KitValidationError("get_related_laws depth must be an integer between 1 and 3");
      }
      break;
    }
    case "get_recent_changes": {
      validateIsoDate(args.since_date, "since_date");
      break;
    }
    case "get_wiki_topic": {
      if (typeof args.slug_or_query !== "string" || args.slug_or_query.trim().length === 0) {
        throw new KitValidationError("get_wiki_topic requires non-empty slug_or_query");
      }
      break;
    }
    case "verify_citation": {
      if (typeof args.claim_text !== "string" || args.claim_text.trim().length === 0) {
        throw new KitValidationError("verify_citation requires non-empty claim_text");
      }
      if (typeof args.cited_doc_number !== "string" || args.cited_doc_number.trim().length === 0) {
        throw new KitValidationError("verify_citation requires non-empty cited_doc_number");
      }
      if (args.as_of_date !== undefined) {
        validateIsoDate(args.as_of_date, "as_of_date");
      }
      break;
    }
    case "check_obligations": {
      if (!args.entity_profile || typeof args.entity_profile !== "object" || typeof args.entity_profile.entity_type !== "string") {
        throw new KitValidationError("check_obligations requires entity_profile.entity_type");
      }
      if (typeof args.period_ym !== "string" || !PERIOD_YM_RE.test(args.period_ym)) {
        throw new KitValidationError("check_obligations requires period_ym in YYYY-MM format");
      }
      break;
    }
    case "subscribe_changes": {
      const hasDomains = Array.isArray(args.domains) && args.domains.length > 0;
      const hasDocUris = Array.isArray(args.doc_uris) && args.doc_uris.length > 0;
      const isRiskScope = args.subscription_scope === "business_risk_mst";
      if (!hasDomains && !hasDocUris && !isRiskScope) {
        throw new KitValidationError(
          "subscribe_changes requires at least one of domains, doc_uris, or subscription_scope='business_risk_mst'"
        );
      }
      if (args.delivery_mode === "webhook") {
        validateWebhookUrl(args.webhook_url);
      } else if (args.delivery_mode === "in_app_only" && args.webhook_url !== undefined && args.webhook_url !== null) {
        throw new KitValidationError("subscribe_changes with delivery_mode='in_app_only' requires webhook_url to be null/omitted");
      } else if (typeof args.webhook_url === "string") {
        validateWebhookUrl(args.webhook_url);
      }
      break;
    }
    case "assess_regulatory_impact": {
      const a = validateIsoDate(args.date_a, "date_a");
      const b = validateIsoDate(args.date_b, "date_b");
      if (a > b) {
        throw new KitValidationError("assess_regulatory_impact requires date_a <= date_b");
      }
      if (!args.node_uri && !args.doc_uri) {
        throw new KitValidationError("assess_regulatory_impact requires node_uri or doc_uri");
      }
      if (args.node_uri) assertCanonicalUri(args.node_uri, "node_uri");
      if (args.doc_uri) assertCanonicalUri(args.doc_uri, "doc_uri");
      if (!args.entity_profile && !args.entity_profile_id && !args.project_id) {
        throw new KitValidationError(
          "assess_regulatory_impact requires entity_profile, entity_profile_id, or project_id"
        );
      }
      break;
    }
    case "search_precedents": {
      if (args.doc_uri !== undefined) assertCanonicalUri(args.doc_uri, "doc_uri");
      break;
    }
    case "get_precedent": {
      if (typeof args.slug !== "string" || !PRECEDENT_SLUG_RE.test(args.slug)) {
        throw new KitValidationError("get_precedent requires a lowercase kebab-case ASCII slug");
      }
      break;
    }
    case "search_templates": {
      if (args.as_of_date !== undefined) validateIsoDate(args.as_of_date, "as_of_date");
      break;
    }
    case "get_template": {
      if (typeof args.id !== "string" || !TEMPLATE_ID_RE.test(args.id)) {
        throw new KitValidationError("get_template requires canonical id prefixed with proc:, app:, or curated:");
      }
      if (args.as_of_date !== undefined) validateIsoDate(args.as_of_date, "as_of_date");
      break;
    }
    case "check_business_risk": {
      if (typeof args.tax_code !== "string" || !TAX_CODE_RE.test(args.tax_code.trim())) {
        throw new KitValidationError("check_business_risk requires valid Vietnamese tax_code (10 digits, 10-3 branch, or 12 digits)");
      }
      break;
    }
    case "check_invoice_vendor_risk": {
      if (typeof args.tax_code !== "string" || !TAX_CODE_RE.test(args.tax_code.trim())) {
        throw new KitValidationError("check_invoice_vendor_risk requires valid Vietnamese tax_code");
      }
      validateIsoDate(args.invoice_date, "invoice_date");
      break;
    }
    case "search_hs_codes": {
      if (typeof args.query !== "string" || args.query.trim().length === 0 || args.query.length > 200) {
        throw new KitValidationError("search_hs_codes requires query (1..200 chars)");
      }
      if (args.regime !== undefined && !HS_REGIME_SET.has(args.regime)) {
        throw new KitValidationError(`Unsupported HS tariff regime "${args.regime}"`);
      }
      if (args.as_of !== undefined) validateIsoDate(args.as_of, "as_of");
      break;
    }
    case "get_hs_tariff": {
      if (typeof args.hs_code !== "string" || !HS_CODE_RE.test(args.hs_code.trim())) {
        throw new KitValidationError("get_hs_tariff requires 2, 4, 6, or 8-digit hs_code");
      }
      if (args.regime !== undefined && !HS_REGIME_SET.has(args.regime)) {
        throw new KitValidationError(`Unsupported HS tariff regime "${args.regime}"`);
      }
      if (args.as_of !== undefined) validateIsoDate(args.as_of, "as_of");
      break;
    }
    case "search_procedures": {
      if (args.level !== undefined && !PROCEDURE_LEVEL_SET.has(args.level)) {
        throw new KitValidationError("search_procedures level must be 'ministry', 'province', or 'ward'");
      }
      break;
    }
    case "get_procedure": {
      if (typeof args.code_or_slug !== "string" || !PROCEDURE_CODE_OR_SLUG_RE.test(args.code_or_slug.trim())) {
        throw new KitValidationError("get_procedure requires valid DVCQG code_or_slug");
      }
      if (args.as_of_date !== undefined) validateIsoDate(args.as_of_date, "as_of_date");
      break;
    }
    case "screen_decree_141": {
      if (args.mode !== "hkd_einvoice" && args.mode !== "sme_cit_exemption") {
        throw new KitValidationError("screen_decree_141 requires mode 'hkd_einvoice' or 'sme_cit_exemption'");
      }
      if (
        typeof args.annual_revenue_vnd !== "number" ||
        !Number.isInteger(args.annual_revenue_vnd) ||
        args.annual_revenue_vnd < 0 ||
        args.annual_revenue_vnd > 1_000_000_000_000
      ) {
        throw new KitValidationError("screen_decree_141 requires integer annual_revenue_vnd in 0..1_000_000_000_000");
      }
      break;
    }
    case "screen_decree_441": {
      if (args.mode !== "cit_incentive" && args.mode !== "cash_exception") {
        throw new KitValidationError("screen_decree_441 requires mode 'cit_incentive' or 'cash_exception'");
      }
      break;
    }
    case "check_vat_2027": {
      const validVatCategories = new Set([
        "standard_general",
        "coal_eligible_8",
        "gasoline_fuel",
        "excluded_telecom_finance_real_estate",
        "excluded_metals_mining",
        "excluded_sct_goods",
        "rate_5_percent",
        "rate_0_percent",
        "vat_exempt",
        "uncertain_mixed_bundle",
      ]);
      if (typeof args.category !== "string" || !validVatCategories.has(args.category)) {
        throw new KitValidationError("check_vat_2027 requires a valid VAT category");
      }
      validateIsoDate(args.supply_date, "supply_date");
      validateIsoDate(args.invoice_date, "invoice_date");
      if (
        args.net_amount_vnd !== undefined &&
        (typeof args.net_amount_vnd !== "number" ||
          !Number.isFinite(args.net_amount_vnd) ||
          args.net_amount_vnd < 0 ||
          args.net_amount_vnd > 1_000_000_000_000)
      ) {
        throw new KitValidationError("check_vat_2027 net_amount_vnd must be a finite number in 0..1_000_000_000_000");
      }
      break;
    }
    case "check_pit_bhxh_2026": {
      const validWorkerTypes = new Set([
        "vn_employee_contract_3m_plus",
        "vn_employee_contract_1m_to_3m",
        "vn_part_time_3m_plus",
        "vn_part_time_1m_to_3m",
        "foreign_employee_contract_12m_plus",
        "short_term_service_under_1m",
      ]);
      const validTaxResidencies = new Set(["resident", "non_resident"]);
      const validRegions = new Set(["I", "II", "III", "IV"]);
      validateIsoDate(args.as_of_date, "as_of_date");
      if (
        args.worker_type !== undefined &&
        (typeof args.worker_type !== "string" || !validWorkerTypes.has(args.worker_type))
      ) {
        throw new KitValidationError("check_pit_bhxh_2026 worker_type must be a canonical worker_type enum");
      }
      if (
        args.tax_residency !== undefined &&
        (typeof args.tax_residency !== "string" || !validTaxResidencies.has(args.tax_residency))
      ) {
        throw new KitValidationError("check_pit_bhxh_2026 tax_residency must be 'resident' or 'non_resident'");
      }
      if (
        args.region !== undefined &&
        (typeof args.region !== "string" || !validRegions.has(args.region))
      ) {
        throw new KitValidationError("check_pit_bhxh_2026 region must be 'I', 'II', 'III', or 'IV'");
      }
      if (
        args.locale !== undefined &&
        args.locale !== "vi" &&
        args.locale !== "en"
      ) {
        throw new KitValidationError("check_pit_bhxh_2026 locale must be 'vi' or 'en'");
      }
      if (
        typeof args.gross_salary_vnd !== "number" ||
        !Number.isFinite(args.gross_salary_vnd) ||
        args.gross_salary_vnd < 0 ||
        args.gross_salary_vnd > 10_000_000_000
      ) {
        throw new KitValidationError("check_pit_bhxh_2026 gross_salary_vnd must be a finite number in 0..10_000_000_000");
      }
      if (
        args.insurance_salary_vnd !== undefined &&
        (typeof args.insurance_salary_vnd !== "number" ||
          !Number.isFinite(args.insurance_salary_vnd) ||
          args.insurance_salary_vnd < 0 ||
          args.insurance_salary_vnd > 10_000_000_000)
      ) {
        throw new KitValidationError("check_pit_bhxh_2026 insurance_salary_vnd must be a finite number in 0..10_000_000_000");
      }
      if (
        args.dependents_count !== undefined &&
        (typeof args.dependents_count !== "number" ||
          !Number.isInteger(args.dependents_count) ||
          args.dependents_count < 0 ||
          args.dependents_count > 20)
      ) {
        throw new KitValidationError("check_pit_bhxh_2026 dependents_count must be an integer in 0..20");
      }
      if (
        args.payments_per_month !== undefined &&
        (typeof args.payments_per_month !== "number" ||
          !Number.isInteger(args.payments_per_month) ||
          args.payments_per_month < 1 ||
          args.payments_per_month > 31)
      ) {
        throw new KitValidationError("check_pit_bhxh_2026 payments_per_month must be an integer in 1..31");
      }
      if (
        args.has_valid_pit_commitment !== undefined &&
        typeof args.has_valid_pit_commitment !== "boolean"
      ) {
        throw new KitValidationError("check_pit_bhxh_2026 has_valid_pit_commitment must be a boolean");
      }
      if (
        args.individual_withholding_request !== undefined &&
        typeof args.individual_withholding_request !== "boolean"
      ) {
        throw new KitValidationError("check_pit_bhxh_2026 individual_withholding_request must be a boolean");
      }
      break;
    }
  }

  return {
    allowed: true,
    toolName,
    mutating: MUTATING_MCP_TOOLS.has(toolName),
  };
}

/**
 * Fail-closed gate for `get_procedure` responses.
 * Verifies strict `https://dichvucong.gov.vn/` provenance and fails closed on
 * any legal-basis drift or unlinked basis (including #545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP).
 */
export function evaluateProcedureDriftGate(procedure) {
  const reasons = [];
  if (!procedure || typeof procedure !== "object") {
    return {
      approved: false,
      decision: "HOLD_FOR_LEGAL_REVIEW",
      sanitizedSourceUrl: null,
      reasons: ["Missing procedure payload"],
      disclaimer: BILINGUAL_DISCLAIMER,
    };
  }

  const sanitizedSourceUrl = sanitizeDvcqgUrl(procedure.source_url);
  if (!sanitizedSourceUrl) {
    reasons.push(`Procedure source_url failed strict ${DVCQG_ORIGIN_PREFIX} allowlist`);
  }

  const basisCount = procedure.legal_basis_count;
  const linkedCount = procedure.linked_legal_basis_count;
  if (
    !Number.isInteger(basisCount) ||
    basisCount <= 0 ||
    !Number.isInteger(linkedCount) ||
    linkedCount < basisCount
  ) {
    reasons.push(
      `Unverified legal bases (${String(linkedCount)}/${String(basisCount)} linked); manual check on ${DVCQG_ORIGIN_PREFIX} required`
    );
  }

  if (procedure.has_drift_alert !== false) {
    reasons.push(
      procedure.has_drift_alert === true
        ? "Procedure flagged has_drift_alert=true"
        : "Procedure missing explicit has_drift_alert=false verification"
    );
  }

  const bases = Array.isArray(procedure.legal_bases) ? procedure.legal_bases : null;
  if (!bases || bases.length === 0 || (Number.isInteger(basisCount) && bases.length !== basisCount)) {
    reasons.push(
      `Malformed or incomplete legal_bases array (expected ${String(basisCount)}, received ${bases ? bases.length : "non-array"})`
    );
  } else {
    for (const basis of bases) {
      if (!basis || typeof basis !== "object") {
        reasons.push("Malformed legal_bases entry");
        continue;
      }
      const hasLinkedUri = typeof basis.doc_uri === "string" && basis.doc_uri.trim().length > 0;
      const isCleanEffective =
        basis.drift_alert === false &&
        basis.is_partially_repealed === false &&
        hasLinkedUri &&
        basis.effectiveness_status === "effective";
      if (!isCleanEffective) {
        const severity =
          basis.drift_severity ||
          (basis.effectiveness_status ? String(basis.effectiveness_status) : "unverified");
        const detail =
          basis.drift_message ||
          (!hasLinkedUri
            ? "unlinked doc_uri"
            : `status=${String(basis.effectiveness_status)}, drift_alert=${String(basis.drift_alert)}, is_partially_repealed=${String(basis.is_partially_repealed)}`);
        reasons.push(`[${severity}] ${basis.doc_number || "unknown"}: ${detail}`);
      }
    }
  }

  const approved = reasons.length === 0;
  return {
    approved,
    decision: approved ? "PASS_WITH_DISCLAIMER" : "HOLD_FOR_LEGAL_REVIEW",
    sanitizedSourceUrl,
    reasons,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}

/**
 * Fail-closed gate for `verify_citation` responses.
 */
export function evaluateCitationGate(verifyResult) {
  if (!verifyResult || typeof verifyResult !== "object") {
    return {
      approved: false,
      decision: "BLOCK_UNVERIFIED_CITATION",
      reason: "Missing verify_citation payload",
      disclaimer: BILINGUAL_DISCLAIMER,
    };
  }

  const allowedVerdicts = new Set(["supported", "partially_supported"]);
  if (
    !allowedVerdicts.has(verifyResult.verdict) ||
    verifyResult.citation_exists !== true ||
    verifyResult.effective_on_date !== true
  ) {
    return {
      approved: false,
      decision: "BLOCK_UNVERIFIED_CITATION",
      reason: `Citation verification failed closed (verdict=${String(verifyResult.verdict)}, citation_exists=${String(verifyResult.citation_exists)}, effective_on_date=${String(verifyResult.effective_on_date)})`,
      disclaimer: BILINGUAL_DISCLAIMER,
    };
  }

  return {
    approved: true,
    decision:
      verifyResult.verdict === "partially_supported"
        ? "PASS_WITH_CAVEATS"
        : "PASS_WITH_DISCLAIMER",
    reason: null,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}

/**
 * Primary-source & consolidation disclosure check for `get_law_as_of` (VBHN / synthesized views).
 */
export function evaluateConsolidatedViewGate(lawAsOf) {
  if (!lawAsOf || typeof lawAsOf !== "object") {
    return {
      ok: false,
      warnings: ["Missing get_law_as_of payload"],
      disclaimer: BILINGUAL_DISCLAIMER,
    };
  }
  const warnings = [];
  if (lawAsOf.consolidation_type === "synthesized") {
    warnings.push(
      "Synthesized consolidated text is non-binding; verify against the original promulgated acts."
    );
  } else if (lawAsOf.consolidation_type === "official_consolidated") {
    warnings.push(
      "VBHN (Văn bản hợp nhất) is reference-only; original promulgated acts govern in case of discrepancy."
    );
  } else {
    warnings.push(`Unknown consolidation_type: ${String(lawAsOf.consolidation_type)}`);
  }

  if (typeof lawAsOf.official_source_disclaimer !== "string" || lawAsOf.official_source_disclaimer.trim().length === 0) {
    warnings.push("Missing official_source_disclaimer in get_law_as_of output");
  }

  return {
    ok:
      (lawAsOf.consolidation_type === "synthesized" ||
        lawAsOf.consolidation_type === "official_consolidated") &&
      typeof lawAsOf.official_source_disclaimer === "string" &&
      lawAsOf.official_source_disclaimer.trim().length > 0,
    warnings,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}

/**
 * Provenance & lifecycle gate for `get_precedent` / `search_precedents` items.
 */
export function evaluatePrecedentGate(precedent) {
  const sanitizedUrl = sanitizePrecedentUrl(precedent?.source_url);
  const warnings = [];
  if (!sanitizedUrl) {
    warnings.push("Precedent source_url failed strict https://anle.toaan.gov.vn/ allowlist");
  }
  if (precedent?.status === "superseded" || precedent?.status === "revoked") {
    warnings.push(`Precedent status is "${precedent.status}" — do not cite as active controlling case law`);
  }
  return {
    approved: Boolean(sanitizedUrl) && precedent?.status === "active",
    sanitizedSourceUrl: sanitizedUrl,
    warnings,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}

/**
 * Human-review enforcement gate for `assess_regulatory_impact` responses.
 */
export function evaluateRegulatoryImpactGate(impact) {
  const ok =
    Boolean(impact && typeof impact === "object") &&
    impact.human_review_required === true;
  return {
    ok,
    humanReviewRequired: true,
    decision: ok ? "HUMAN_REVIEW_REQUIRED" : "REJECT_INVALID_IMPACT_PAYLOAD",
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}
