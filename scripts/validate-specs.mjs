#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CANONICAL_VIETNAM_PROVINCE_CODES,
  parseSimpleYaml,
} from "./build-docs-site.mjs";
import { verifyCollections } from "./generate-collections.mjs";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const errors = [];
function assert(condition, message) {
  if (!condition) {
    errors.push(message);
  }
}

function readJson(relPath) {
  const fullPath = join(ROOT, relPath);
  const raw = readFileSync(fullPath, "utf8");
  return JSON.parse(raw);
}

// 1. Validate specs/evidence-pack.schema.json
const evidenceSchema = readJson("specs/evidence-pack.schema.json");
assert(
  evidenceSchema.$schema?.includes("2020-12"),
  "specs/evidence-pack.schema.json must use JSON Schema Draft 2020-12"
);
for (const req of [
  "query_as_of_date",
  "answer_mode",
  "confidence",
  "evidence",
  "wiki_context",
  "warnings",
]) {
  assert(
    Array.isArray(evidenceSchema.required) &&
      evidenceSchema.required.includes(req),
    `specs/evidence-pack.schema.json missing required field: ${req}`
  );
}
assert(
  "target_uri" in (evidenceSchema.$defs?.RelatedModification?.properties ?? {}),
  "specs/evidence-pack.schema.json RelatedModification must use target_uri"
);
const wikiProps = evidenceSchema.$defs?.WikiContextItem?.properties ?? {};
assert(
  "summary_excerpt" in wikiProps && "source_version_ids" in wikiProps,
  "specs/evidence-pack.schema.json WikiContextItem must use summary_excerpt & source_version_ids"
);
assert(
  Array.isArray(evidenceSchema.$defs?.LawErrorCode?.enum) &&
    evidenceSchema.$defs.LawErrorCode.enum.length === 13 &&
    evidenceSchema.$defs.LawErrorCode.enum.includes("AI_DISABLED"),
  "specs/evidence-pack.schema.json must define all 13 LawErrorCode values including AI_DISABLED"
);

const highlightDef = evidenceSchema.$defs?.ExcerptHighlight;
assert(
  highlightDef &&
    highlightDef.type === "object" &&
    highlightDef.additionalProperties === false &&
    Array.isArray(highlightDef.required) &&
    highlightDef.required.includes("start") &&
    highlightDef.required.includes("end") &&
    highlightDef.properties?.start?.type === "integer" &&
    highlightDef.properties?.start?.minimum === 0 &&
    highlightDef.properties?.end?.type === "integer" &&
    highlightDef.properties?.end?.minimum === 1,
  "specs/evidence-pack.schema.json must define ExcerptHighlight (start int >= 0, end int >= 1, additionalProperties: false)"
);

assert(
  JSON.stringify(evidenceSchema.$defs?.DocumentJurisdictionScope?.enum) ===
    JSON.stringify(["central", "provincial"]),
  "specs/evidence-pack.schema.json must define DocumentJurisdictionScope ['central', 'provincial']"
);
assert(
  Array.isArray(evidenceSchema.$defs?.VietnamProvinceCode?.enum) &&
    evidenceSchema.$defs.VietnamProvinceCode.enum.length === 64 &&
    new Set(evidenceSchema.$defs.VietnamProvinceCode.enum).size === 64 &&
    JSON.stringify(evidenceSchema.$defs.VietnamProvinceCode.enum) ===
      JSON.stringify(CANONICAL_VIETNAM_PROVINCE_CODES),
  "specs/evidence-pack.schema.json must define exact 64 canonical VietnamProvinceCode slugs"
);

const evidenceItemDef = evidenceSchema.$defs?.EvidenceItem;
const optionalEvidenceFields = [
  "title",
  "doc_type",
  "doc_type_label",
  "issuer",
  "issued_date",
  "effective_date",
  "domains",
  "breadcrumb",
  "highlights",
  "jurisdiction_scope",
  "province_code",
  "province_name",
];
for (const optField of optionalEvidenceFields) {
  assert(
    optField in (evidenceItemDef?.properties ?? {}),
    `specs/evidence-pack.schema.json EvidenceItem missing optional property: ${optField}`
  );
  assert(
    !(evidenceItemDef?.required ?? []).includes(optField),
    `specs/evidence-pack.schema.json EvidenceItem must keep ${optField} optional`
  );
}
assert(
  evidenceItemDef?.properties?.highlights?.items?.$ref === "#/$defs/ExcerptHighlight",
  "specs/evidence-pack.schema.json EvidenceItem.highlights must reference #/$defs/ExcerptHighlight"
);
assert(
  evidenceItemDef?.properties?.jurisdiction_scope?.$ref ===
    "#/$defs/DocumentJurisdictionScope",
  "specs/evidence-pack.schema.json EvidenceItem.jurisdiction_scope must reference #/$defs/DocumentJurisdictionScope"
);
assert(
  Array.isArray(evidenceItemDef?.properties?.province_code?.oneOf) &&
    evidenceItemDef.properties.province_code.oneOf.some(
      (b) => b.$ref === "#/$defs/VietnamProvinceCode"
    ) &&
    evidenceItemDef.properties.province_code.oneOf.some((b) => b.type === "null"),
  "specs/evidence-pack.schema.json EvidenceItem.province_code must be oneOf VietnamProvinceCode | null"
);
assert(
  JSON.stringify(evidenceItemDef?.properties?.province_name?.type) ===
    JSON.stringify(["string", "null"]) &&
    evidenceItemDef?.properties?.province_name?.minLength === 1,
  "specs/evidence-pack.schema.json EvidenceItem.province_name must be string|null with minLength 1"
);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CANONICAL_URI_RE = new RegExp(evidenceSchema.$defs.CanonicalUri.pattern);

function validateAgainstEvidenceSchema(value, schemaNode, rootSchema, path = "$") {
  const errs = [];
  if (!schemaNode || typeof schemaNode !== "object") return errs;

  if (schemaNode.$ref) {
    const prefix = "#/$defs/";
    if (!schemaNode.$ref.startsWith(prefix)) {
      errs.push(`${path}: unsupported $ref ${schemaNode.$ref}`);
      return errs;
    }
    const defName = schemaNode.$ref.slice(prefix.length);
    const target = rootSchema.$defs?.[defName];
    if (!target) {
      errs.push(`${path}: unresolved $ref ${schemaNode.$ref}`);
      return errs;
    }
    return validateAgainstEvidenceSchema(value, target, rootSchema, path);
  }

  if (Array.isArray(schemaNode.oneOf)) {
    const branchErrs = schemaNode.oneOf.map((branch) =>
      validateAgainstEvidenceSchema(value, branch, rootSchema, path)
    );
    const passing = branchErrs.filter((b) => b.length === 0).length;
    if (passing !== 1) {
      errs.push(
        passing === 0
          ? `${path}: does not match any oneOf branch (${branchErrs.map((b) => b.join(", ")).join(" | ")})`
          : `${path}: matched ${passing} oneOf branches (expected exactly 1)`
      );
    }
    return errs;
  }

  if (schemaNode.type !== undefined) {
    const allowedTypes = Array.isArray(schemaNode.type)
      ? schemaNode.type
      : [schemaNode.type];
    const actualType =
      value === null
        ? "null"
        : Array.isArray(value)
          ? "array"
          : typeof value === "number" && Number.isInteger(value)
            ? "integer"
            : typeof value;
    const matchesType =
      allowedTypes.includes(actualType) ||
      (actualType === "integer" && allowedTypes.includes("number"));
    if (!matchesType) {
      errs.push(`${path}: expected type ${allowedTypes.join("|")}, got ${actualType}`);
      return errs;
    }
  }

  if (value === null) return errs;

  if (schemaNode.enum && !schemaNode.enum.includes(value)) {
    errs.push(`${path}: value ${JSON.stringify(value)} not in enum`);
  }

  if (typeof value === "string") {
    if (schemaNode.minLength !== undefined && value.length < schemaNode.minLength) {
      errs.push(`${path}: string shorter than minLength ${schemaNode.minLength}`);
    }
    if (schemaNode.maxLength !== undefined && value.length > schemaNode.maxLength) {
      errs.push(`${path}: string longer than maxLength ${schemaNode.maxLength}`);
    }
    if (schemaNode.pattern && !new RegExp(schemaNode.pattern).test(value)) {
      errs.push(`${path}: string does not match pattern ${schemaNode.pattern}`);
    }
    if (schemaNode.format === "date" && !ISO_DATE_RE.test(value)) {
      errs.push(`${path}: invalid date format ${value}`);
    }
    if (schemaNode.format === "uuid" && !UUID_RE.test(value)) {
      errs.push(`${path}: invalid uuid format ${value}`);
    }
    if (schemaNode.format === "uri" && !/^https?:\/\/.+/.test(value)) {
      errs.push(`${path}: invalid uri format ${value}`);
    }
  }

  if (typeof value === "number") {
    if (schemaNode.minimum !== undefined && value < schemaNode.minimum) {
      errs.push(`${path}: ${value} < minimum ${schemaNode.minimum}`);
    }
    if (schemaNode.maximum !== undefined && value > schemaNode.maximum) {
      errs.push(`${path}: ${value} > maximum ${schemaNode.maximum}`);
    }
  }

  if (Array.isArray(value)) {
    if (schemaNode.minItems !== undefined && value.length < schemaNode.minItems) {
      errs.push(`${path}: array length ${value.length} < minItems ${schemaNode.minItems}`);
    }
    if (schemaNode.maxItems !== undefined && value.length > schemaNode.maxItems) {
      errs.push(`${path}: array length ${value.length} > maxItems ${schemaNode.maxItems}`);
    }
    if (Array.isArray(schemaNode.prefixItems)) {
      schemaNode.prefixItems.forEach((subSchema, idx) => {
        if (idx < value.length) {
          errs.push(
            ...validateAgainstEvidenceSchema(
              value[idx],
              subSchema,
              rootSchema,
              `${path}[${idx}]`
            )
          );
        }
      });
    } else if (schemaNode.items) {
      value.forEach((item, idx) => {
        errs.push(
          ...validateAgainstEvidenceSchema(
            item,
            schemaNode.items,
            rootSchema,
            `${path}[${idx}]`
          )
        );
      });
    }
  } else if (typeof value === "object") {
    for (const reqKey of schemaNode.required ?? []) {
      if (!(reqKey in value)) {
        errs.push(`${path}: missing required key ${reqKey}`);
      }
    }
    const props = schemaNode.properties ?? {};
    for (const [k, v] of Object.entries(value)) {
      if (k in props) {
        errs.push(
          ...validateAgainstEvidenceSchema(v, props[k], rootSchema, `${path}.${k}`)
        );
      } else if (schemaNode.additionalProperties === false) {
        errs.push(`${path}: unexpected additional property ${k}`);
      }
    }
  }
  return errs;
}

const minimalEvidencePack = readJson("tests/conformance/fixtures/evidence-pack.valid.json");
const minimalErrors = validateAgainstEvidenceSchema(
  minimalEvidencePack,
  evidenceSchema,
  evidenceSchema
);
assert(
  minimalErrors.length === 0,
  `Minimal EvidencePack fixture failed schema check: ${minimalErrors.join("; ")}`
);

const enrichedEvidencePack = readJson(
  "tests/conformance/fixtures/evidence-pack.enriched.valid.json"
);
const enrichedErrors = validateAgainstEvidenceSchema(
  enrichedEvidencePack,
  evidenceSchema,
  evidenceSchema
);
assert(
  enrichedErrors.length === 0,
  `Enriched EvidencePack fixture failed schema check: ${enrichedErrors.join("; ")}`
);

// Negative checks for EvidenceItem & ExcerptHighlight
const badHighlight = structuredClone(enrichedEvidencePack);
badHighlight.evidence[0].highlights = [{ start: -1, end: 0 }];
assert(
  validateAgainstEvidenceSchema(badHighlight, evidenceSchema, evidenceSchema).length >= 2,
  "specs/evidence-pack.schema.json must reject negative start and end < 1 on ExcerptHighlight"
);

const badExtraField = structuredClone(minimalEvidencePack);
badExtraField.evidence[0].unexpected_field = true;
assert(
  validateAgainstEvidenceSchema(badExtraField, evidenceSchema, evidenceSchema).length > 0,
  "specs/evidence-pack.schema.json must reject unknown fields on EvidenceItem"
);

const badJurisdictionScope = structuredClone(enrichedEvidencePack);
badJurisdictionScope.evidence[0].jurisdiction_scope = "all";
assert(
  validateAgainstEvidenceSchema(badJurisdictionScope, evidenceSchema, evidenceSchema).length > 0,
  "specs/evidence-pack.schema.json EvidenceItem.jurisdiction_scope must reject 'all' (only central|provincial)"
);

const badProvinceCode = structuredClone(enrichedEvidencePack);
badProvinceCode.evidence[0].province_code = "sai-gon";
assert(
  validateAgainstEvidenceSchema(badProvinceCode, evidenceSchema, evidenceSchema).length > 0,
  "specs/evidence-pack.schema.json EvidenceItem.province_code must reject non-canonical slug 'sai-gon'"
);

const badProvinceName = structuredClone(enrichedEvidencePack);
badProvinceName.evidence[0].province_name = "";
assert(
  validateAgainstEvidenceSchema(badProvinceName, evidenceSchema, evidenceSchema).length > 0,
  "specs/evidence-pack.schema.json EvidenceItem.province_name must reject empty string"
);

assert(
  CANONICAL_URI_RE.test(enrichedEvidencePack.evidence[0].node_uri),
  "Enriched EvidencePack fixture node_uri must satisfy CanonicalUri"
);

// 2. Validate specs/webhook-events.schema.json (flat 4-branch discriminated union)
const webhookSchema = readJson("specs/webhook-events.schema.json");
assert(
  Array.isArray(webhookSchema.oneOf) && webhookSchema.oneOf.length === 4,
  "specs/webhook-events.schema.json must be a flat 4-branch oneOf discriminated union"
);
const obligationConst =
  webhookSchema.$defs?.ObligationImpactedWebhookEvent?.properties?.event_type
    ?.const;
const standardEvents =
  webhookSchema.$defs?.StandardLegalWebhookEvent?.properties?.event_type
    ?.enum ?? [];
const riskDetectedConst =
  webhookSchema.$defs?.BusinessRiskDetectedWebhookEvent?.properties?.event_type
    ?.const;
const statusChangedConst =
  webhookSchema.$defs?.BusinessStatusChangedWebhookEvent?.properties?.event_type
    ?.const;
const allWebhookEvents = [
  obligationConst,
  ...standardEvents,
  riskDetectedConst,
  statusChangedConst,
].filter(Boolean);
for (const ev of [
  "legal.document.published",
  "legal.document.amended",
  "legal.document.repealed",
  "legal.wiki.stale",
  "legal.obligation.impacted",
  "business.risk.detected",
  "business.status.changed",
]) {
  assert(
    allWebhookEvents.includes(ev),
    `specs/webhook-events.schema.json missing event_type: ${ev}`
  );
}
for (const branchDef of [
  "ObligationImpactedWebhookEvent",
  "StandardLegalWebhookEvent",
  "BusinessRiskDetectedWebhookEvent",
  "BusinessStatusChangedWebhookEvent",
]) {
  assert(
    "node_uri" in (webhookSchema.$defs?.[branchDef]?.properties ?? {}),
    `specs/webhook-events.schema.json ${branchDef} missing optional node_uri property`
  );
}

// 3. Validate specs/benchmark-report.schema.json
const benchmarkSchema = readJson("specs/benchmark-report.schema.json");
assert(
  benchmarkSchema.properties?.schema_version?.const === "1.0.0",
  "specs/benchmark-report.schema.json schema_version must be 1.0.0"
);
assert(
  benchmarkSchema.properties?.sanitized_for_public_release?.const === true,
  "specs/benchmark-report.schema.json sanitized_for_public_release must be true"
);
const expectedAxes = [
  "retrieval",
  "graph_storage",
  "document_parsing",
  "embeddings",
  "chunking",
  "legal_wiki",
  "ai_reasoning",
  "full_text_search",
];
assert(
  JSON.stringify(benchmarkSchema.$defs?.BenchmarkAxis?.enum) ===
    JSON.stringify(expectedAxes),
  "specs/benchmark-report.schema.json must define exact 8 BenchmarkAxis values"
);

// 4. Validate mcp/tools.json
const mcpManifest = readJson("mcp/tools.json");
assert(
  mcpManifest.protocolVersion === "2025-03-26",
  `mcp/tools.json protocolVersion must be 2025-03-26, got ${mcpManifest.protocolVersion}`
);
assert(
  mcpManifest.endpoint === "https://api.dos.ai/mcp/law",
  "mcp/tools.json endpoint must be https://api.dos.ai/mcp/law"
);

const expectedTools = [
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
];
assert(
  Array.isArray(mcpManifest.tools) && mcpManifest.tools.length === 26,
  `mcp/tools.json must define exactly 26 tools, found ${mcpManifest.tools?.length}`
);
const toolNames = (mcpManifest.tools ?? []).map((t) => t.name);
assert(
  JSON.stringify(toolNames) === JSON.stringify(expectedTools),
  `mcp/tools.json tool names mismatch: ${JSON.stringify(toolNames)}`
);
for (const tool of mcpManifest.tools ?? []) {
  assert(
    tool.inputSchema && typeof tool.inputSchema === "object",
    `mcp/tools.json tool ${tool.name} missing inputSchema`
  );
  assert(
    tool.outputSchema && typeof tool.outputSchema === "object",
    `mcp/tools.json tool ${tool.name} missing outputSchema`
  );
}

const subscribeTool = (mcpManifest.tools ?? []).find(
  (t) => t.name === "subscribe_changes"
);
const subscribeProps = subscribeTool?.inputSchema?.properties ?? {};
assert(
  !("tenant_org_id" in subscribeProps),
  "subscribe_changes MUST NOT expose tenant_org_id (must be server-bound)"
);
for (const prop of [
  "domains",
  "doc_uris",
  "entity_profile_id",
  "webhook_url",
  "subscription_scope",
  "delivery_mode",
]) {
  assert(
    prop in subscribeProps,
    `subscribe_changes missing property: ${prop}`
  );
}

const impactTool = (mcpManifest.tools ?? []).find(
  (t) => t.name === "assess_regulatory_impact"
);
const impactProps = impactTool?.inputSchema?.properties ?? {};
assert(
  !("tenant_org_id" in impactProps),
  "assess_regulatory_impact MUST NOT expose tenant_org_id (must be server-bound)"
);
for (const prop of [
  "node_uri",
  "doc_uri",
  "date_a",
  "date_b",
  "entity_profile",
  "entity_profile_id",
  "project_id",
  "domains",
]) {
  assert(
    prop in impactProps,
    `assess_regulatory_impact missing property: ${prop}`
  );
}

const getLawAsOfTool = (mcpManifest.tools ?? []).find(
  (t) => t.name === "get_law_as_of"
);
const getLawAsOfProps = getLawAsOfTool?.inputSchema?.properties ?? {};
const getLawAsOfReq = getLawAsOfTool?.inputSchema?.required ?? [];
assert(
  JSON.stringify(getLawAsOfReq) === JSON.stringify(["doc_uri", "as_of_date"]),
  `get_law_as_of required params must stay ["doc_uri", "as_of_date"], got ${JSON.stringify(getLawAsOfReq)}`
);
assert(
  getLawAsOfProps.locale?.type === "string" &&
    JSON.stringify(getLawAsOfProps.locale?.enum) === JSON.stringify(["vi", "en"]),
  "mcp/tools.json get_law_as_of must define optional locale enum ['vi', 'en']"
);

const EXPECTED_CATALOG_DOC_TYPE_INPUT = [
  "hp",
  "bl",
  "luat",
  "nq",
  "pl",
  "l",
  "nd",
  "qd",
  "tt",
  "ttlt",
  "ct",
  "vbhn",
  "cv",
  "tb",
  "khac",
  "hien_phap",
  "bo_luat",
  "nghi_quyet",
  "phap_lenh",
  "lenh",
  "nghi_dinh",
  "quyet_dinh",
  "thong_tu",
  "thong_tu_lien_tich",
  "chi_thi",
  "van_ban_hop_nhat",
  "cong_van",
  "thong_bao",
];
const EXPECTED_EFFECTIVENESS_STATUS = [
  "effective",
  "amended",
  "expired",
  "not_yet_effective",
];
const EXPECTED_SEARCH_IN_SCOPE = ["all", "number", "title", "content"];

function assertInlineScopeAndProvinceSchemas(scopeSchema, provinceSchema, context) {
  assert(
    scopeSchema?.type === "string" &&
      JSON.stringify(scopeSchema?.enum) ===
        JSON.stringify(["central", "provincial", "all"]),
    `${context} must define scope enum ['central', 'provincial', 'all']`
  );
  assert(
    provinceSchema?.type === "string" &&
      provinceSchema?.minLength === 1 &&
      provinceSchema?.maxLength === 120,
    `${context} must define province string (minLength: 1, maxLength: 120)`
  );
}

function assertInlineAdvancedSearchFilterSchemas(props, required, context) {
  assert(
    props?.doc_type?.type === "string" &&
      JSON.stringify(props?.doc_type?.enum) ===
        JSON.stringify(EXPECTED_CATALOG_DOC_TYPE_INPUT),
    `${context} must define doc_type with all 28 CatalogDocTypeInput values`
  );
  assert(
    props?.status?.type === "string" &&
      JSON.stringify(props?.status?.enum) ===
        JSON.stringify(EXPECTED_EFFECTIVENESS_STATUS),
    `${context} must define status enum ['effective', 'amended', 'expired', 'not_yet_effective']`
  );
  assert(
    props?.issuer?.type === "string" &&
      props?.issuer?.minLength === 1 &&
      props?.issuer?.maxLength === 120,
    `${context} must define issuer string (minLength: 1, maxLength: 120)`
  );
  assert(
    props?.year?.type === "integer" &&
      props?.year?.minimum === 1945 &&
      props?.year?.maximum === 2100,
    `${context} must define year integer (1945..2100)`
  );
  assert(
    props?.search_in?.type === "string" &&
      JSON.stringify(props?.search_in?.enum) ===
        JSON.stringify(EXPECTED_SEARCH_IN_SCOPE),
    `${context} must define search_in enum ['all', 'number', 'title', 'content']`
  );
  for (const optField of ["doc_type", "status", "issuer", "year", "search_in"]) {
    assert(
      !(required ?? []).includes(optField),
      `${context} must keep ${optField} optional`
    );
  }
}

const searchLawsTool = (mcpManifest.tools ?? []).find(
  (t) => t.name === "search_laws"
);
const searchLawsProps = searchLawsTool?.inputSchema?.properties ?? {};
const searchLawsReq = searchLawsTool?.inputSchema?.required ?? [];
assert(
  JSON.stringify(searchLawsReq) === JSON.stringify(["query"]),
  `search_laws required params must stay ["query"], got ${JSON.stringify(searchLawsReq)}`
);
assertInlineScopeAndProvinceSchemas(
  searchLawsProps.scope,
  searchLawsProps.province,
  "mcp/tools.json search_laws"
);
assertInlineAdvancedSearchFilterSchemas(
  searchLawsProps,
  searchLawsReq,
  "mcp/tools.json search_laws"
);

// 5. Validate mcp/configs/*.json, codex-cli.toml, and *.yaml (17 MCP client configs)
const configDir = join(ROOT, "mcp/configs");
const configFiles = readdirSync(configDir)
  .filter((f) => f.endsWith(".json"))
  .sort();
const expectedJsonConfigs = [
  "amazon-q.json",
  "antigravity.json",
  "cherry-studio.json",
  "claude-code.json",
  "claude-desktop.json",
  "cline.json",
  "cursor.json",
  "dosclaw.json",
  "gemini-cli.json",
  "jetbrains.json",
  "opencode.json",
  "vscode.json",
  "windsurf.json",
  "zed.json",
];
assert(
  JSON.stringify(configFiles) === JSON.stringify(expectedJsonConfigs),
  `Expected exact 14 JSON MCP client configs (${expectedJsonConfigs.join(", ")}), found ${configFiles.join(", ")}`
);
const parsedConfigs = {};
for (const file of configFiles) {
  const rel = join("mcp/configs", file);
  const raw = readFileSync(join(ROOT, rel), "utf8");
  parsedConfigs[file] = JSON.parse(raw);
  assert(
    raw.includes("https://api.dos.ai/mcp/law"),
    `${rel} must target https://api.dos.ai/mcp/law`
  );
  assert(
    !/dos_sk_[A-Za-z0-9]{16,}/.test(raw),
    `${rel} appears to contain a real dos_sk_ API key`
  );
}
assert(
  parsedConfigs["windsurf.json"]?.mcpServers?.["dos-law"]?.serverUrl ===
    "https://api.dos.ai/mcp/law",
  "mcp/configs/windsurf.json must define mcpServers['dos-law'].serverUrl"
);
assert(
  parsedConfigs["zed.json"]?.context_servers?.["dos-law"]?.url ===
    "https://api.dos.ai/mcp/law",
  "mcp/configs/zed.json must define context_servers['dos-law'].url"
);
assert(
  parsedConfigs["cline.json"]?.mcpServers?.["dos-law"]?.type === "streamableHttp" &&
    parsedConfigs["cline.json"]?.mcpServers?.["dos-law"]?.url ===
      "https://api.dos.ai/mcp/law",
  "mcp/configs/cline.json must define mcpServers['dos-law'] with type: 'streamableHttp' and url"
);
assert(
  parsedConfigs["jetbrains.json"]?.mcpServers?.["dos-law"]?.url ===
    "https://api.dos.ai/mcp/law",
  "mcp/configs/jetbrains.json must define mcpServers['dos-law'].url"
);
assert(
  parsedConfigs["cherry-studio.json"]?.mcpServers?.["dos-law"]?.type ===
    "streamableHttp" &&
    parsedConfigs["cherry-studio.json"]?.mcpServers?.["dos-law"]?.url ===
      "https://api.dos.ai/mcp/law",
  "mcp/configs/cherry-studio.json must define mcpServers['dos-law'] with type: 'streamableHttp' and url"
);
assert(
  parsedConfigs["opencode.json"]?.mcp?.["dos-law"]?.type === "remote" &&
    parsedConfigs["opencode.json"]?.mcp?.["dos-law"]?.url ===
      "https://api.dos.ai/mcp/law" &&
    parsedConfigs["opencode.json"]?.mcp?.["dos-law"]?.oauth === false &&
    parsedConfigs["opencode.json"]?.mcp?.["dos-law"]?.headers?.[
      "MCP-Protocol-Version"
    ] === "2025-03-26",
  "mcp/configs/opencode.json must define mcp['dos-law'] remote Streamable HTTP entry with oauth: false and MCP-Protocol-Version 2025-03-26"
);
assert(
  parsedConfigs["amazon-q.json"]?.mcpServers?.["dos-law"]?.type === "http" &&
    parsedConfigs["amazon-q.json"]?.mcpServers?.["dos-law"]?.url ===
      "https://api.dos.ai/mcp/law" &&
    parsedConfigs["amazon-q.json"]?.mcpServers?.["dos-law"]?.headers?.[
      "MCP-Protocol-Version"
    ] === "2025-03-26",
  "mcp/configs/amazon-q.json must define mcpServers['dos-law'] with type: 'http', url, and MCP-Protocol-Version 2025-03-26"
);
const codexToml = readFileSync(join(ROOT, "mcp/configs/codex-cli.toml"), "utf8");
assert(
  codexToml.includes("https://api.dos.ai/mcp/law") &&
    codexToml.includes('bearer_token_env_var = "DOS_API_KEY"'),
  "mcp/configs/codex-cli.toml must target https://api.dos.ai/mcp/law using bearer_token_env_var"
);
assert(
  !/dos_sk_[A-Za-z0-9]{16,}/.test(codexToml),
  "mcp/configs/codex-cli.toml appears to contain a real dos_sk_ API key"
);
const yamlConfigFiles = readdirSync(configDir)
  .filter((f) => f.endsWith(".yaml"))
  .sort();
const expectedYamlConfigs = ["continue.yaml", "goose.yaml"];
assert(
  JSON.stringify(yamlConfigFiles) === JSON.stringify(expectedYamlConfigs),
  `Expected exact 2 YAML MCP client configs (${expectedYamlConfigs.join(", ")}), found ${yamlConfigFiles.join(", ")}`
);
const parsedYamlConfigs = {};
for (const file of yamlConfigFiles) {
  const rel = join("mcp/configs", file);
  const raw = readFileSync(join(ROOT, rel), "utf8");
  parsedYamlConfigs[file] = parseSimpleYaml(raw);
  assert(
    raw.includes("https://api.dos.ai/mcp/law"),
    `${rel} must target https://api.dos.ai/mcp/law`
  );
  assert(
    !/dos_sk_[A-Za-z0-9]{16,}/.test(raw),
    `${rel} appears to contain a real dos_sk_ API key`
  );
}
assert(
  parsedYamlConfigs["goose.yaml"]?.extensions?.["dos-law"]?.type ===
    "streamable_http" &&
    parsedYamlConfigs["goose.yaml"]?.extensions?.["dos-law"]?.uri ===
      "https://api.dos.ai/mcp/law" &&
    parsedYamlConfigs["goose.yaml"]?.extensions?.["dos-law"]?.headers?.[
      "MCP-Protocol-Version"
    ] === "2025-03-26",
  "mcp/configs/goose.yaml must define extensions['dos-law'] with type: streamable_http, uri, and MCP-Protocol-Version 2025-03-26"
);
const continueServer = Array.isArray(parsedYamlConfigs["continue.yaml"]?.mcpServers)
  ? parsedYamlConfigs["continue.yaml"].mcpServers.find((s) => s?.name === "dos-law")
  : null;
assert(
  continueServer?.type === "streamable-http" &&
    continueServer?.url === "https://api.dos.ai/mcp/law" &&
    continueServer?.requestOptions?.headers?.["MCP-Protocol-Version"] ===
      "2025-03-26",
  "mcp/configs/continue.yaml must define mcpServers entry 'dos-law' with type: streamable-http, url, and requestOptions.headers.MCP-Protocol-Version 2025-03-26"
);

// 5b. Validate connectors/chatgpt/openapi-custom-gpt.json
const customGptRaw = readFileSync(
  join(ROOT, "connectors/chatgpt/openapi-custom-gpt.json"),
  "utf8"
);
const customGpt = JSON.parse(customGptRaw);
assert(
  customGpt.openapi === "3.1.0",
  "connectors/chatgpt/openapi-custom-gpt.json must declare openapi 3.1.0"
);
assert(
  customGpt.servers?.[0]?.url === "https://api.dos.ai/v1/law",
  "connectors/chatgpt/openapi-custom-gpt.json must target https://api.dos.ai/v1/law"
);
const expectedGptOps = [
  "searchLaws",
  "getArticle",
  "getLawAsOf",
  "checkEffectiveness",
  "compareVersions",
  "getRelatedLaws",
  "getRecentChanges",
  "browseCatalog",
  "getWikiTopic",
  "verifyCitation",
  "searchHsCodes",
  "getHsTariff",
  "searchProcedures",
  "getProcedure",
];
const actualGptOps = Object.values(customGpt.paths ?? {}).flatMap((pathObj) =>
  Object.values(pathObj).map((op) => op.operationId)
);
assert(
  actualGptOps.length <= 30,
  `connectors/chatgpt/openapi-custom-gpt.json exceeds ChatGPT Custom GPT 30-operation limit: ${actualGptOps.length}`
);
for (const [pathKey, pathObj] of Object.entries(customGpt.paths ?? {})) {
  for (const [method, op] of Object.entries(pathObj ?? {})) {
    assert(
      (op?.summary?.length ?? 0) <= 300,
      `connectors/chatgpt/openapi-custom-gpt.json ${method.toUpperCase()} ${pathKey} summary exceeds 300-char GPT Actions limit (${op?.summary?.length})`
    );
    assert(
      (op?.description?.length ?? 0) <= 300,
      `connectors/chatgpt/openapi-custom-gpt.json ${method.toUpperCase()} ${pathKey} description exceeds 300-char GPT Actions limit (${op?.description?.length})`
    );
  }
}
assert(
  JSON.stringify(actualGptOps) === JSON.stringify(expectedGptOps),
  `connectors/chatgpt/openapi-custom-gpt.json operations mismatch: ${JSON.stringify(actualGptOps)}`
);
assert(
  !customGptRaw.includes("tenant_org_id"),
  "connectors/chatgpt/openapi-custom-gpt.json must never expose tenant_org_id"
);
assert(
  !customGptRaw.includes("additionalProperties"),
  "connectors/chatgpt/openapi-custom-gpt.json must omit additionalProperties for ChatGPT Actions compatibility"
);
const customGptCatalogOp = customGpt.paths?.["/catalog"]?.get;
const expectedCatalogParams = [
  "q",
  "domain",
  "doc_type",
  "as_of_date",
  "status",
  "issuer",
  "year",
  "scope",
  "province",
  "sort",
  "page",
  "limit",
];
assert(
  customGptCatalogOp?.operationId === "browseCatalog" &&
    customGptCatalogOp?.["x-openai-isConsequential"] === false,
  "connectors/chatgpt/openapi-custom-gpt.json /catalog GET must be read-only browseCatalog"
);
assert(
  JSON.stringify((customGptCatalogOp?.parameters ?? []).map((p) => p.name)) ===
    JSON.stringify(expectedCatalogParams),
  "connectors/chatgpt/openapi-custom-gpt.json /catalog missing expected 12 query parameters"
);
const customGptCatalogScope = (customGptCatalogOp?.parameters ?? []).find(
  (p) => p.name === "scope"
);
const customGptCatalogProvince = (customGptCatalogOp?.parameters ?? []).find(
  (p) => p.name === "province"
);
assert(
  customGptCatalogScope?.in === "query" &&
    customGptCatalogScope?.required === false &&
    customGptCatalogProvince?.in === "query" &&
    customGptCatalogProvince?.required === false,
  "connectors/chatgpt/openapi-custom-gpt.json /catalog GET scope/province must be optional query params"
);
assertInlineScopeAndProvinceSchemas(
  customGptCatalogScope?.schema,
  customGptCatalogProvince?.schema,
  "connectors/chatgpt/openapi-custom-gpt.json /catalog GET"
);
const customGptSearchProps = customGpt.components?.schemas?.SearchLawsRequest?.properties ?? {};
const customGptSearchReq = customGpt.components?.schemas?.SearchLawsRequest?.required ?? [];
assert(
  JSON.stringify(customGptSearchReq) === JSON.stringify(["query"]),
  "connectors/chatgpt/openapi-custom-gpt.json SearchLawsRequest required must stay ['query']"
);
assertInlineScopeAndProvinceSchemas(
  customGptSearchProps.scope,
  customGptSearchProps.province,
  "connectors/chatgpt/openapi-custom-gpt.json SearchLawsRequest"
);
assertInlineAdvancedSearchFilterSchemas(
  customGptSearchProps,
  customGptSearchReq,
  "connectors/chatgpt/openapi-custom-gpt.json SearchLawsRequest"
);
const customGptLawAsOfOp = customGpt.paths?.["/as-of"]?.get;
const customGptLocaleParam = (customGptLawAsOfOp?.parameters ?? []).find(
  (p) => p.name === "locale"
);
assert(
  customGptLawAsOfOp?.operationId === "getLawAsOf" &&
    customGptLocaleParam?.in === "query" &&
    customGptLocaleParam?.required === false &&
    customGptLocaleParam?.schema?.type === "string" &&
    JSON.stringify(customGptLocaleParam?.schema?.enum) === JSON.stringify(["vi", "en"]),
  "connectors/chatgpt/openapi-custom-gpt.json /as-of GET must define optional locale query param (vi|en)"
);
for (const [pathKey, expectedOpId] of [
  ["/hs-codes", "searchHsCodes"],
  ["/hs-codes/{code}", "getHsTariff"],
  ["/procedures", "searchProcedures"],
  ["/procedures/{codeOrSlug}", "getProcedure"],
]) {
  const op = customGpt.paths?.[pathKey]?.get;
  assert(
    op?.operationId === expectedOpId && op?.["x-openai-isConsequential"] === false,
    `connectors/chatgpt/openapi-custom-gpt.json ${pathKey} GET must be read-only ${expectedOpId}`
  );
}

// 5c. Validate connectors/gemini/function-declarations.json & vertex-ai-tools.json
const geminiFuncsRaw = readFileSync(
  join(ROOT, "connectors/gemini/function-declarations.json"),
  "utf8"
);
const geminiFuncs = JSON.parse(geminiFuncsRaw);
assert(
  !geminiFuncsRaw.includes("tenant_org_id") &&
    !geminiFuncsRaw.includes("additionalProperties"),
  "connectors/gemini/function-declarations.json must omit tenant_org_id and additionalProperties"
);
const geminiDeclNames = (geminiFuncs.tools?.[0]?.functionDeclarations ?? []).map(
  (d) => d.name
);
assert(
  JSON.stringify(geminiDeclNames) === JSON.stringify(expectedGptOps),
  `connectors/gemini/function-declarations.json declarations mismatch: ${JSON.stringify(geminiDeclNames)}`
);
for (const decl of geminiFuncs.tools?.[0]?.functionDeclarations ?? []) {
  for (const [propName, propSchema] of Object.entries(decl.parameters?.properties ?? {})) {
    assert(
      !(propSchema?.enum && propSchema?.type !== "string"),
      `connectors/gemini/function-declarations.json ${decl.name}.${propName} uses enum on non-string type '${propSchema?.type}' (Gemini API rejects non-STRING enums)`
    );
  }
}
const geminiVertexRaw = readFileSync(
  join(ROOT, "connectors/gemini/vertex-ai-tools.json"),
  "utf8"
);
const geminiVertex = JSON.parse(geminiVertexRaw);
assert(
  geminiVertex.endpoints?.restBaseUrl === "https://api.dos.ai/v1/law" &&
    geminiVertex.guardrails?.dvcqgSourceUrlPrefix === "https://dichvucong.gov.vn/" &&
    geminiVertex.guardrails?.failClosedOnLegalBasisDrift === true &&
    !geminiVertexRaw.includes("tenant_org_id"),
  "connectors/gemini/vertex-ai-tools.json must target api.dos.ai/v1/law with DVCQG provenance & fail-closed drift guardrails"
);

// 6. Validate docs/openapi-v1.yaml canonical structure
const openapi = readFileSync(join(ROOT, "docs/openapi-v1.yaml"), "utf8");
assert(
  openapi.includes("openapi: 3.1.0"),
  "docs/openapi-v1.yaml must declare openapi: 3.1.0"
);
assert(
  openapi.includes("url: https://api.dos.ai/v1/law"),
  "docs/openapi-v1.yaml must declare server https://api.dos.ai/v1/law"
);
assert(
  openapi.includes("url: https://beta-api.dos.ai/v1/law"),
  "docs/openapi-v1.yaml must declare server https://beta-api.dos.ai/v1/law"
);
assert(
  openapi.includes("EvidencePack:") && openapi.includes("LawApiError:"),
  "docs/openapi-v1.yaml must define EvidencePack and LawApiError schemas"
);
const expectedPaths = [
  "/search:",
  "/article:",
  "/as-of:",
  "/effectiveness:",
  "/compare:",
  "/related:",
  "/recent-changes:",
  "/catalog:",
  "/wiki/topics:",
  "/wiki/topics/{slug}:",
  "/citations/verify:",
  "/compliance/obligations:",
  "/watch/subscriptions:",
  "/watch/subscriptions/{id}:",
  "/feedback:",
  "/annotations:",
  "/annotations/{id}:",
  "/entitlements:",
  "/risk/lookup:",
  "/risk/invoice-check:",
  "/risk/watchlist:",
  "/risk/watchlist/{id}:",
  "/risk/corrections:",
  "/compliance/impact:",
  "/case-law:",
  "/case-law/{slug}:",
  "/templates:",
  "/templates/{id}:",
  "/templates/{id}/docx:",
  "/hs-codes:",
  "/hs-codes/{code}:",
  "/hs-codes/calculate:",
  "/procedures:",
  "/procedures/{codeOrSlug}:",
];
for (const p of expectedPaths) {
  assert(openapi.includes(p), `docs/openapi-v1.yaml missing path ${p}`);
}
assert(
  openapi.includes("DOSMeOAuth2:") &&
    openapi.includes("law:read") &&
    openapi.includes("law:risk:read") &&
    openapi.includes("law:watch:write"),
  "docs/openapi-v1.yaml must define DOSMeOAuth2 securityScheme with law:read, law:risk:read, and law:watch:write scopes"
);

const parsedOpenApi = parseSimpleYaml(openapi);
const writeOpIds = new Set([
  "subscribeChanges",
  "deleteWatchSubscription",
  "submitFeedback",
  "createAnnotation",
  "deleteAnnotation",
  "addMstWatchlistItems",
  "deleteMstWatchlistItem",
  "createBusinessRiskCorrection",
]);
for (const [routePath, pathItem] of Object.entries(parsedOpenApi?.paths ?? {})) {
  for (const [method, op] of Object.entries(pathItem ?? {})) {
    if (!op || typeof op !== "object" || !writeOpIds.has(op.operationId)) continue;
    const hasWriteScope =
      Array.isArray(op.security) &&
      op.security.some(
        (entry) =>
          Array.isArray(entry?.DOSMeOAuth2) &&
          entry.DOSMeOAuth2.includes("law:watch:write")
      );
    assert(
      hasWriteScope,
      `docs/openapi-v1.yaml write operation ${method.toUpperCase()} ${routePath} (${op.operationId}) must explicitly require DOSMeOAuth2 [law:watch:write] (must not inherit law:read)`
    );
  }
}
const openApiCatalogOp = parsedOpenApi?.paths?.["/catalog"]?.get;
assert(
  openApiCatalogOp?.operationId === "browseCatalog",
  "docs/openapi-v1.yaml /catalog GET must have operationId browseCatalog"
);
assert(
  JSON.stringify((openApiCatalogOp?.parameters ?? []).map((p) => p.name)) ===
    JSON.stringify(expectedCatalogParams) &&
    (openApiCatalogOp?.parameters ?? []).every(
      (p) => p.in === "query" && p.required === false
    ),
  "docs/openapi-v1.yaml /catalog GET must define all 12 optional query parameters"
);
for (const statusCode of ["200", "400", "401", "402", "429", "503"]) {
  assert(
    Boolean(openApiCatalogOp?.responses?.[statusCode]),
    `docs/openapi-v1.yaml /catalog GET missing response ${statusCode}`
  );
}
const oaSchemas = parsedOpenApi?.components?.schemas ?? {};
const openApiLawAsOfOp = parsedOpenApi?.paths?.["/as-of"]?.get;
const openApiLawAsOfLocale = (openApiLawAsOfOp?.parameters ?? []).find(
  (p) => p.name === "locale"
);
assert(
  openApiLawAsOfOp?.operationId === "getLawAsOf" &&
    openApiLawAsOfLocale?.in === "query" &&
    openApiLawAsOfLocale?.required === false &&
    openApiLawAsOfLocale?.schema?.type === "string" &&
    JSON.stringify(openApiLawAsOfLocale?.schema?.enum) === JSON.stringify(["vi", "en"]),
  "docs/openapi-v1.yaml /as-of GET must define optional locale query param (vi|en)"
);
assert(
  Array.isArray(oaSchemas.LawErrorCode?.enum) &&
    oaSchemas.LawErrorCode.enum.length === 13 &&
    oaSchemas.LawErrorCode.enum.includes("AI_DISABLED") &&
    JSON.stringify(oaSchemas.LawErrorCode.enum) ===
      JSON.stringify(evidenceSchema.$defs?.LawErrorCode?.enum),
  "docs/openapi-v1.yaml LawErrorCode must match specs/evidence-pack.schema.json (13 codes including AI_DISABLED)"
);
for (const schemaName of [
  "ExcerptHighlight",
  "EffectivenessStatus",
  "SearchInScope",
  "JurisdictionScope",
  "DocumentJurisdictionScope",
  "VietnamProvinceCode",
  "CatalogDocTypeInput",
  "BrowseCatalogSort",
  "CatalogFacetBucket",
  "CatalogPagination",
  "BrowseCatalogItem",
  "BrowseCatalogResponse",
  "RegulatoryImpactLevel",
  "ObligationSnapshot",
  "ModifiedObligationDelta",
  "RegulatoryImpactDiffSummary",
  "AssessRegulatoryImpactRequest",
  "AssessRegulatoryImpactResponse",
  "CaseLawStatus",
  "CaseLawDomain",
  "CaseLawLegalBasis",
  "CaseLawPrecedentSummary",
  "CaseLawPrecedentDetail",
  "CaseLawFacets",
  "CaseLawSearchOutput",
  "TemplateSourceType",
  "TemplateSourceFilter",
  "TemplateLanguage",
  "CuratedContractCategory",
  "CuratedLegalBasis",
  "CuratedContractSection",
  "TemplateEffectivenessStatus",
  "TemplateStatusFilter",
  "TemplateFileType",
  "TemplateItem",
  "TemplatePagination",
  "TemplateListFilters",
  "TemplateCountsBySource",
  "TemplatesListResponse",
  "TemplateLegalBasis",
  "TemplateDetail",
  "HsTariffRegime",
  "HsCodeLevel",
  "HsTariffCurrency",
  "HsTariffRate",
  "HsCodeSummary",
  "HsCodeSearchResponse",
  "HsCodeDetail",
  "HsTariffCalculateRequest",
  "HsTariffCalculateResponse",
  "ProcedureLevel",
  "ProcedureDriftSeverity",
  "ProcedureNamedRef",
  "ProcedureFee",
  "ProcedureExecutionMethod",
  "ProcedureExecutionStep",
  "ProcedureProfileAttachmentRef",
  "ProcedureProfileComponent",
  "ProcedureExecutionCase",
  "ProcedureAttachment",
  "ProcedureLegalBasis",
  "ProcedureSummary",
  "ProcedureDetail",
  "ProcedurePagination",
  "ProcedureSearchFilters",
  "ProcedureSearchResponse",
]) {
  assert(
    Boolean(oaSchemas[schemaName]),
    `docs/openapi-v1.yaml missing component schema ${schemaName}`
  );
}
const openApiHsSearchOp = parsedOpenApi?.paths?.["/hs-codes"]?.get;
const openApiHsDetailOp = parsedOpenApi?.paths?.["/hs-codes/{code}"]?.get;
const openApiHsCalcOp = parsedOpenApi?.paths?.["/hs-codes/calculate"]?.post;
assert(
  openApiHsSearchOp?.operationId === "searchHsCodes" &&
    openApiHsDetailOp?.operationId === "getHsCodeDetail" &&
    openApiHsCalcOp?.operationId === "calculateHsTariff",
  "docs/openapi-v1.yaml /hs-codes* operations must define operationIds searchHsCodes, getHsCodeDetail, and calculateHsTariff"
);
const mcpSearchHsTool = (mcpManifest.tools ?? []).find((t) => t.name === "search_hs_codes");
const mcpGetHsTool = (mcpManifest.tools ?? []).find((t) => t.name === "get_hs_tariff");
assert(
  Array.isArray(mcpSearchHsTool?.inputSchema?.required) &&
    mcpSearchHsTool.inputSchema.required.includes("query") &&
    mcpSearchHsTool?.inputSchema?.properties?.regime?.enum?.length === 21 &&
    Array.isArray(mcpGetHsTool?.inputSchema?.required) &&
    mcpGetHsTool.inputSchema.required.includes("hs_code") &&
    mcpGetHsTool?.inputSchema?.properties?.regime?.enum?.length === 21,
  "mcp/tools.json search_hs_codes and get_hs_tariff must define required inputs and 21-regime enum"
);
const openApiProcSearchOp = parsedOpenApi?.paths?.["/procedures"]?.get;
const openApiProcDetailOp = parsedOpenApi?.paths?.["/procedures/{codeOrSlug}"]?.get;
assert(
  openApiProcSearchOp?.operationId === "searchProcedures" &&
    openApiProcDetailOp?.operationId === "getProcedure",
  "docs/openapi-v1.yaml /procedures* operations must define operationIds searchProcedures and getProcedure"
);
const mcpSearchProcTool = (mcpManifest.tools ?? []).find((t) => t.name === "search_procedures");
const mcpGetProcTool = (mcpManifest.tools ?? []).find((t) => t.name === "get_procedure");
assert(
  mcpSearchProcTool?.inputSchema?.properties?.level?.enum?.length === 3 &&
    Array.isArray(mcpGetProcTool?.inputSchema?.required) &&
    mcpGetProcTool.inputSchema.required.includes("code_or_slug"),
  "mcp/tools.json search_procedures and get_procedure must define level enum and required code_or_slug"
);
const openApiDocxOp = parsedOpenApi?.paths?.["/templates/{id}/docx"]?.get;
assert(
  openApiDocxOp?.operationId === "downloadTemplateDocx" &&
    Boolean(
      openApiDocxOp?.responses?.["200"]?.content?.[
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      ]
    ),
  "docs/openapi-v1.yaml /templates/{id}/docx GET must have operationId downloadTemplateDocx and binary OOXML 200 response"
);
assert(
  oaSchemas.EffectivenessStatus?.type === "string" &&
    JSON.stringify(oaSchemas.EffectivenessStatus?.enum) ===
      JSON.stringify(EXPECTED_EFFECTIVENESS_STATUS),
  "docs/openapi-v1.yaml EffectivenessStatus enum must be ['effective', 'amended', 'expired', 'not_yet_effective']"
);
assert(
  oaSchemas.SearchInScope?.type === "string" &&
    JSON.stringify(oaSchemas.SearchInScope?.enum) ===
      JSON.stringify(EXPECTED_SEARCH_IN_SCOPE),
  "docs/openapi-v1.yaml SearchInScope enum must be ['all', 'number', 'title', 'content']"
);
assert(
  JSON.stringify(oaSchemas.JurisdictionScope?.enum) ===
    JSON.stringify(["central", "provincial", "all"]),
  "docs/openapi-v1.yaml JurisdictionScope enum must be ['central', 'provincial', 'all']"
);
assert(
  JSON.stringify(oaSchemas.DocumentJurisdictionScope?.enum) ===
    JSON.stringify(evidenceSchema.$defs?.DocumentJurisdictionScope?.enum),
  "docs/openapi-v1.yaml DocumentJurisdictionScope must match specs/evidence-pack.schema.json"
);
assert(
  JSON.stringify(oaSchemas.VietnamProvinceCode?.enum) ===
    JSON.stringify(evidenceSchema.$defs?.VietnamProvinceCode?.enum),
  "docs/openapi-v1.yaml VietnamProvinceCode must match specs/evidence-pack.schema.json (64 slugs)"
);
assert(
  JSON.stringify(oaSchemas.SearchLawsRequest?.required) === JSON.stringify(["query"]) &&
    oaSchemas.SearchLawsRequest?.properties?.doc_type?.$ref ===
      "#/components/schemas/CatalogDocTypeInput" &&
    oaSchemas.SearchLawsRequest?.properties?.status?.$ref ===
      "#/components/schemas/EffectivenessStatus" &&
    oaSchemas.SearchLawsRequest?.properties?.issuer?.type === "string" &&
    oaSchemas.SearchLawsRequest?.properties?.issuer?.minLength === 1 &&
    oaSchemas.SearchLawsRequest?.properties?.issuer?.maxLength === 120 &&
    oaSchemas.SearchLawsRequest?.properties?.year?.type === "integer" &&
    oaSchemas.SearchLawsRequest?.properties?.year?.minimum === 1945 &&
    oaSchemas.SearchLawsRequest?.properties?.year?.maximum === 2100 &&
    oaSchemas.SearchLawsRequest?.properties?.search_in?.$ref ===
      "#/components/schemas/SearchInScope" &&
    oaSchemas.SearchLawsRequest?.properties?.scope?.$ref ===
      "#/components/schemas/JurisdictionScope" &&
    oaSchemas.SearchLawsRequest?.properties?.province?.type === "string" &&
    oaSchemas.SearchLawsRequest?.properties?.province?.minLength === 1 &&
    oaSchemas.SearchLawsRequest?.properties?.province?.maxLength === 120 &&
    !(oaSchemas.SearchLawsRequest?.required ?? []).includes("doc_type") &&
    !(oaSchemas.SearchLawsRequest?.required ?? []).includes("status") &&
    !(oaSchemas.SearchLawsRequest?.required ?? []).includes("issuer") &&
    !(oaSchemas.SearchLawsRequest?.required ?? []).includes("year") &&
    !(oaSchemas.SearchLawsRequest?.required ?? []).includes("search_in") &&
    !(oaSchemas.SearchLawsRequest?.required ?? []).includes("scope") &&
    !(oaSchemas.SearchLawsRequest?.required ?? []).includes("province"),
  "docs/openapi-v1.yaml SearchLawsRequest must define optional doc_type, status, issuer, year, search_in, scope, and province"
);
const oaCatalogScopeParam = (openApiCatalogOp?.parameters ?? []).find(
  (p) => p.name === "scope"
);
const oaCatalogProvinceParam = (openApiCatalogOp?.parameters ?? []).find(
  (p) => p.name === "province"
);
assert(
  oaCatalogScopeParam?.schema?.$ref === "#/components/schemas/JurisdictionScope" &&
    oaCatalogProvinceParam?.schema?.type === "string" &&
    oaCatalogProvinceParam?.schema?.minLength === 1 &&
    oaCatalogProvinceParam?.schema?.maxLength === 120,
  "docs/openapi-v1.yaml /catalog GET scope/province parameter schemas mismatch"
);
for (const optCatalogField of [
  "jurisdiction_scope",
  "province_code",
  "province_name",
]) {
  assert(
    optCatalogField in (oaSchemas.BrowseCatalogItem?.properties ?? {}),
    `docs/openapi-v1.yaml BrowseCatalogItem missing optional property ${optCatalogField}`
  );
  assert(
    !(oaSchemas.BrowseCatalogItem?.required ?? []).includes(optCatalogField),
    `docs/openapi-v1.yaml BrowseCatalogItem must keep ${optCatalogField} optional`
  );
}
const oaCatalogFacetProps = oaSchemas.BrowseCatalogResponse?.properties?.facets?.properties ?? {};
const oaCatalogFacetReq = oaSchemas.BrowseCatalogResponse?.properties?.facets?.required ?? [];
for (const optFacetField of ["counts_by_scope", "counts_by_province"]) {
  assert(
    oaCatalogFacetProps[optFacetField]?.type === "array" &&
      oaCatalogFacetProps[optFacetField]?.items?.$ref === "#/components/schemas/CatalogFacetBucket" &&
      !oaCatalogFacetReq.includes(optFacetField),
    `docs/openapi-v1.yaml BrowseCatalogResponse.facets must define optional ${optFacetField} CatalogFacetBucket[]`
  );
}
assert(
  JSON.stringify(oaSchemas.CatalogDocTypeInput?.enum) ===
    JSON.stringify(EXPECTED_CATALOG_DOC_TYPE_INPUT),
  "docs/openapi-v1.yaml CatalogDocTypeInput must list all 28 canonical + alias doc_type values"
);
assert(
  JSON.stringify(oaSchemas.BrowseCatalogSort?.enum) ===
    JSON.stringify(["issued_desc", "effective_desc", "doc_number_asc"]),
  "docs/openapi-v1.yaml BrowseCatalogSort enum mismatch"
);
for (const optField of optionalEvidenceFields) {
  assert(
    optField in (oaSchemas.EvidenceItem?.properties ?? {}),
    `docs/openapi-v1.yaml EvidenceItem missing optional property ${optField}`
  );
  assert(
    !(oaSchemas.EvidenceItem?.required ?? []).includes(optField),
    `docs/openapi-v1.yaml EvidenceItem must keep ${optField} optional`
  );
}

// 7. Repository Boundary & Hygiene Guard (Closed Core + Open Ecosystem)
const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "dist-test",
  ".venv",
  "__pycache__",
]);

function shouldSkipBuildOrVendorDir(rel) {
  return (
    (rel.startsWith("sdks/dotnet/") && /(?:^|\/)(?:bin|obj)$/.test(rel)) ||
    (rel.startsWith("examples/dotnet-aspnet-core/") && /(?:^|\/)(?:bin|obj)$/.test(rel)) ||
    rel === "sdks/php/vendor" ||
    rel === "examples/php-laravel/vendor" ||
    rel === "sdks/java/build" ||
    rel === "sdks/java/target" ||
    rel === "examples/java-spring-boot/build" ||
    rel === "examples/java-spring-boot/target" ||
    rel === "sdks/rust/target" ||
    rel === "examples/rust-axum/target"
  );
}
const FORBIDDEN_EXTENSIONS = new Set([".parquet", ".sql", ".dump", ".tf"]);
const ALLOWED_TERRAFORM_EXAMPLE_RE =
  /^examples\/mcp-proxy-helm-terraform\/terraform\/[^/]+\.tf$/;
const FORBIDDEN_TERRAFORM_CLOSED_CORE_PATTERNS = [
  { regex: /\bgoogle_cloud_run/i, label: "google_cloud_run (Closed-Core GCP Cloud Run)" },
  { regex: /\bgoogle_sql_/i, label: "google_sql_* (Closed-Core Cloud SQL)" },
  { regex: /\bgoogle_storage_bucket/i, label: "google_storage_bucket (Closed-Core GCS)" },
  { regex: /\bsupabase_/i, label: "supabase_* (Closed-Core Supabase infra)" },
  { regex: /\bdos--ai\b/i, label: "dos--ai (Closed-Core GCP project)" },
  { regex: /\bdos-legal-raw\b/i, label: "dos-legal-raw (Closed-Core raw corpus bucket)" },
  { regex: /hashicorp\/google/i, label: "hashicorp/google (Closed-Core GCP provider)" },
  { regex: /supabase\/supabase/i, label: "supabase/supabase (Closed-Core Supabase provider)" },
];
const FORBIDDEN_CODE_PATTERNS = [
  { regex: /drizzle-orm/i, label: "drizzle-orm (DB migration/ORM code)" },
  { regex: /CREATE\s+TABLE/i, label: "CREATE TABLE (DB schema DDL)" },
  { regex: /AGPL-3\.0/i, label: "AGPL-3.0 reference in code" },
];
const CODE_DIRS = ["sdks/", "mcp/", "specs/", "examples/", "connectors/", "collections/"];
const SECRET_SCAN_DIRS = [
  "sdks/",
  "mcp/",
  "specs/",
  "examples/",
  "docs/",
  "connectors/",
  "collections/",
  "site/",
  "workflows/",
  "skills/",
  "actions/",
];
const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const RETIRED_HOST_PREFIXES = [
  "sdks/",
  "mcp/configs/",
  "collections/",
  "examples/",
  "site/",
  "workflows/",
  "skills/",
  "actions/",
];
const RETIRED_HOST_FILES = new Set([
  "mcp/tools.json",
  "docs/openapi-v1.yaml",
  "docs/observability.md",
  "docs/vi/observability.md",
  "connectors/chatgpt/openapi-custom-gpt.json",
  "server.json",
]);

// 6b. Validate site/ interactive tools & zero external CDNs/network calls
const siteHtml = readFileSync(join(ROOT, "site/index.html"), "utf8");
const siteCss = readFileSync(join(ROOT, "site/styles.css"), "utf8");
const siteJs = readFileSync(join(ROOT, "site/app.js"), "utf8");
const siteFaviconPath = join(ROOT, "site/favicon.svg");
const siteLlmsPath = join(ROOT, "site/llms.txt");
const siteLlmsFullPath = join(ROOT, "site/llms-full.txt");
assert(existsSync(siteFaviconPath), "Missing site/favicon.svg");
assert(existsSync(siteLlmsPath), "Missing site/llms.txt");
assert(existsSync(siteLlmsFullPath), "Missing site/llms-full.txt");
if (existsSync(siteFaviconPath)) {
  const siteFavicon = readFileSync(siteFaviconPath, "utf8");
  assert(
    siteFavicon.includes("#0AA06E") &&
      !/<script/i.test(siteFavicon) &&
      !/https?:\/\/(?!www\.w3\.org\/2000\/svg)/i.test(siteFavicon),
    "site/favicon.svg must be a flat #0AA06E vector SVG with zero scripts or external URLs"
  );
}
const siteCdnRe =
  /(?:fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com)/i;

for (const [relPath, content] of [
  ["site/index.html", siteHtml],
  ["site/styles.css", siteCss],
  ["site/app.js", siteJs],
]) {
  assert(
    !siteCdnRe.test(content),
    `External CDN reference disallowed in ${relPath}`
  );
}
assert(
  siteHtml.includes('href="./favicon.svg"'),
  'site/index.html must reference ./favicon.svg'
);
assert(
  !/<script[^>]+src=["']https?:\/\//i.test(siteHtml) &&
    !/<link[^>]+href=["']https?:\/\//i.test(siteHtml) &&
    !/@import\s+(?:url\()?["']?https?:\/\//i.test(siteCss),
  "site/ must not load external HTTP/HTTPS scripts or stylesheets"
);
assert(
  !/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\b|navigator\.sendBeacon\b/.test(siteJs),
  "site/app.js must stay 100% client-side with zero network calls"
);
for (const marker of [
  'id="interactive-tools"',
  'id="snippet-generator"',
  'id="snippet-target-select"',
  'id="snippet-code-output"',
  'id="uri-input"',
  'id="uri-inspector-output"',
  'id="wh-secret"',
  'id="wh-timestamp"',
  'id="wh-body"',
  'id="wh-signature-input"',
  'id="wh-tester-output"',
]) {
  assert(
    siteHtml.includes(marker),
    `site/index.html missing interactive playground marker ${marker}`
  );
}
assert(
  siteJs.includes("renderSnippetGenerator") &&
    siteJs.includes("parseAndValidateCanonicalUri") &&
    siteJs.includes("computeBrowserHmacSha256") &&
    siteJs.includes("constantTimeEqual"),
  "site/app.js missing Snippet Generator, Canonical URI validator, or Web Crypto HMAC-SHA256 tester"
);

// 6c. Validate collections/ (Postman, Insomnia, Bruno) parity with docs/openapi-v1.yaml
const collectionsCheck = verifyCollections({ repoRoot: ROOT });
for (const err of collectionsCheck.errors) {
  assert(false, err);
}
for (const [docPath, expectedSwitch] of [
  ["collections/README.md", "./README.vi.md"],
  ["collections/README.vi.md", "./README.md"],
]) {
  const fullDocPath = join(ROOT, docPath);
  assert(existsSync(fullDocPath), `Missing collections documentation file: ${docPath}`);
  if (existsSync(fullDocPath)) {
    const docText = readFileSync(fullDocPath, "utf8");
    assert(
      docText.includes(expectedSwitch),
      `${docPath} missing EN/VI language switcher link (${expectedSwitch})`
    );
    assert(
      docText.includes("node scripts/generate-collections.mjs --check"),
      `${docPath} must document parity check command (node scripts/generate-collections.mjs --check)`
    );
  }
}

// 6d. Validate server.json, workflows/n8n/*.workflow.json, and skills/*/SKILL.md
const serverJsonPath = join(ROOT, "server.json");
assert(existsSync(serverJsonPath), "Missing server.json (Official MCP Registry manifest)");
if (existsSync(serverJsonPath)) {
  const rawServerJson = readFileSync(serverJsonPath, "utf8");
  assert(
    !/dos_sk_[A-Za-z0-9]{20,}/.test(rawServerJson),
    "Secret hygiene violation in server.json: looks like a real dos_sk_ API key"
  );
  try {
    const parsedServer = JSON.parse(rawServerJson);
    assert(
      parsedServer.name === "ai.dos/law" &&
        typeof parsedServer.version === "string" &&
        parsedServer.version.length > 0 &&
        Array.isArray(parsedServer.remotes) &&
        parsedServer.remotes.some((r) => r?.url === "https://api.dos.ai/mcp/law"),
      "server.json must define name 'ai.dos/law', version, and remote https://api.dos.ai/mcp/law"
    );
  } catch (err) {
    assert(false, `server.json failed JSON.parse: ${err.message}`);
  }
}

const n8nDir = join(ROOT, "workflows/n8n");
assert(existsSync(n8nDir), "Missing workflows/n8n directory");
if (existsSync(n8nDir)) {
  const n8nFiles = readdirSync(n8nDir)
    .filter((f) => f.endsWith(".workflow.json"))
    .sort();
  assert(
    n8nFiles.length >= 4,
    `Expected at least 4 *.workflow.json templates in workflows/n8n, found ${n8nFiles.length}`
  );
  assert(
    existsSync(join(n8nDir, "README.md")) && existsSync(join(n8nDir, "README.vi.md")),
    "workflows/n8n must include bilingual README.md and README.vi.md"
  );
  for (const file of n8nFiles) {
    const rel = `workflows/n8n/${file}`;
    try {
      const parsed = JSON.parse(readFileSync(join(ROOT, rel), "utf8"));
      assert(
        typeof parsed.name === "string" &&
          parsed.name.length > 0 &&
          Array.isArray(parsed.nodes) &&
          parsed.nodes.length > 0,
        `${rel} must define non-empty name and nodes array`
      );
    } catch (err) {
      assert(false, `${rel} failed JSON.parse: ${err.message}`);
    }
  }
}

const makeDir = join(ROOT, "workflows/make");
assert(existsSync(makeDir), "Missing workflows/make directory");
if (existsSync(makeDir)) {
  const makeFiles = readdirSync(makeDir)
    .filter((f) => f.endsWith(".blueprint.json"))
    .sort();
  assert(
    makeFiles.length >= 4,
    `Expected at least 4 *.blueprint.json templates in workflows/make, found ${makeFiles.length}`
  );
  assert(
    existsSync(join(makeDir, "README.md")) && existsSync(join(makeDir, "README.vi.md")),
    "workflows/make must include bilingual README.md and README.vi.md"
  );
  for (const file of makeFiles) {
    const rel = `workflows/make/${file}`;
    try {
      const parsed = JSON.parse(readFileSync(join(ROOT, rel), "utf8"));
      assert(
        typeof parsed.name === "string" &&
          parsed.name.length > 0 &&
          Array.isArray(parsed.flow) &&
          parsed.flow.length > 0 &&
          parsed.metadata &&
          typeof parsed.metadata === "object" &&
          !Array.isArray(parsed.metadata),
        `${rel} must define non-empty name, flow array, and metadata object`
      );
    } catch (err) {
      assert(false, `${rel} failed JSON.parse: ${err.message}`);
    }
  }
}

const zapierDir = join(ROOT, "workflows/zapier");
assert(existsSync(zapierDir), "Missing workflows/zapier directory");
if (existsSync(zapierDir)) {
  const zapFiles = readdirSync(zapierDir)
    .filter((f) => f.endsWith("-zap.json"))
    .sort();
  assert(
    zapFiles.length >= 2,
    `Expected at least 2 *-zap.json templates in workflows/zapier, found ${zapFiles.length}`
  );
  assert(
    existsSync(join(zapierDir, "dos-law-zapier-cli-schema.json")),
    "Missing workflows/zapier/dos-law-zapier-cli-schema.json"
  );
  assert(
    existsSync(join(zapierDir, "README.md")) && existsSync(join(zapierDir, "README.vi.md")),
    "workflows/zapier must include bilingual README.md and README.vi.md"
  );
  for (const file of [...zapFiles, "dos-law-zapier-cli-schema.json"]) {
    const rel = `workflows/zapier/${file}`;
    if (!existsSync(join(ROOT, rel))) continue;
    try {
      const raw = readFileSync(join(ROOT, rel), "utf8");
      const parsed = JSON.parse(raw);
      assert(
        parsed && typeof parsed === "object" && !raw.includes("tenant_org_id"),
        `${rel} must be valid JSON and must not expose tenant_org_id`
      );
    } catch (err) {
      assert(false, `${rel} failed JSON.parse: ${err.message}`);
    }
  }
  const zapCodeDir = join(zapierDir, "code-steps");
  assert(existsSync(zapCodeDir), "Missing workflows/zapier/code-steps directory");
  if (existsSync(zapCodeDir)) {
    const codeSteps = readdirSync(zapCodeDir)
      .filter((f) => f.endsWith(".js"))
      .sort();
    assert(
      codeSteps.length >= 2,
      `Expected at least 2 *.js files in workflows/zapier/code-steps, found ${codeSteps.length}`
    );
    for (const file of codeSteps) {
      const raw = readFileSync(join(zapCodeDir, file), "utf8");
      assert(
        !raw.includes("tenant_org_id"),
        `workflows/zapier/code-steps/${file} must not expose tenant_org_id`
      );
    }
  }
}

const ghaWfDir = join(ROOT, "workflows/github-actions");
assert(existsSync(ghaWfDir), "Missing workflows/github-actions directory");
if (existsSync(ghaWfDir)) {
  const ymlFiles = readdirSync(ghaWfDir)
    .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
    .sort();
  assert(
    ymlFiles.length >= 2,
    `Expected at least 2 *.yml templates in workflows/github-actions, found ${ymlFiles.length}`
  );
  assert(
    existsSync(join(ghaWfDir, "README.md")) && existsSync(join(ghaWfDir, "README.vi.md")),
    "workflows/github-actions must include bilingual README.md and README.vi.md"
  );
  for (const file of ymlFiles) {
    const rel = `workflows/github-actions/${file}`;
    const raw = readFileSync(join(ROOT, rel), "utf8");
    const parsed = parseSimpleYaml(raw);
    assert(
      parsed &&
        typeof parsed === "object" &&
        parsed.permissions &&
        typeof parsed.permissions === "object" &&
        !raw.includes("tenant_org_id"),
      `${rel} must be valid YAML with least-privilege permissions and no tenant_org_id`
    );
  }
}

for (const actionName of ["legal-watch-digest", "vendor-risk-gate"]) {
  const actionDir = join(ROOT, "actions", actionName);
  const actionYmlRel = `actions/${actionName}/action.yml`;
  const actionYmlPath = join(ROOT, actionYmlRel);
  assert(existsSync(actionYmlPath), `Missing ${actionYmlRel}`);
  assert(
    existsSync(join(actionDir, "README.md")) && existsSync(join(actionDir, "README.vi.md")),
    `actions/${actionName} must include bilingual README.md and README.vi.md`
  );
  if (existsSync(actionYmlPath)) {
    const raw = readFileSync(actionYmlPath, "utf8");
    const parsed = parseSimpleYaml(raw);
    assert(
      parsed?.runs?.using === "composite" &&
        !raw.includes("tenant_org_id") &&
        !/dos_sk_[A-Za-z0-9]{20,}/.test(raw),
      `${actionYmlRel} must be a valid composite GitHub Action without tenant_org_id or real API keys`
    );
  }
}

const flowiseDir = join(ROOT, "workflows/flowise");
assert(existsSync(flowiseDir), "Missing workflows/flowise directory");
if (existsSync(flowiseDir)) {
  const flowiseFiles = readdirSync(flowiseDir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  assert(
    flowiseFiles.length >= 2,
    `Expected at least 2 *.json templates in workflows/flowise, found ${flowiseFiles.length}`
  );
  for (const file of flowiseFiles) {
    const rel = `workflows/flowise/${file}`;
    try {
      const parsed = JSON.parse(readFileSync(join(ROOT, rel), "utf8"));
      const isAgentflow =
        Array.isArray(parsed.nodes) &&
        parsed.nodes.length > 0 &&
        Array.isArray(parsed.edges) &&
        parsed.edges.length > 0;
      const isCustomToolBundle =
        Array.isArray(parsed.Tool) &&
        parsed.Tool.length > 0 &&
        parsed.Tool.every(
          (tool) =>
            typeof tool?.name === "string" &&
            tool.name.length > 0 &&
            typeof tool?.func === "string" &&
            tool.func.length > 0
        );
      assert(
        isAgentflow || isCustomToolBundle,
        `${rel} must define Flowise Agentflow nodes/edges or non-empty Tool[] bundle`
      );
    } catch (err) {
      assert(false, `${rel} failed JSON.parse: ${err.message}`);
    }
  }
}

const claudePluginDir = join(ROOT, "connectors/claude-code-plugin");
const claudePluginManifestRel = "connectors/claude-code-plugin/.claude-plugin/plugin.json";
const claudePluginManifestPath = join(ROOT, claudePluginManifestRel);
assert(existsSync(claudePluginManifestPath), `Missing ${claudePluginManifestRel}`);
if (existsSync(claudePluginManifestPath)) {
  try {
    const pluginJson = JSON.parse(readFileSync(claudePluginManifestPath, "utf8"));
    const isWithinPluginDir = (targetPath) => {
      const rawRel = relative(claudePluginDir, targetPath);
      if (!rawRel || isAbsolute(rawRel)) return false;
      const rel = rawRel.replace(/\\/g, "/");
      return rel !== ".." && !rel.startsWith("../");
    };
    assert(
      pluginJson.name === "dos-law" &&
        typeof pluginJson.version === "string" &&
        pluginJson.version.length > 0 &&
        pluginJson.license === "Apache-2.0" &&
        typeof pluginJson.description === "string" &&
        pluginJson.description.trim().length > 0,
      `${claudePluginManifestRel} must define name 'dos-law', version, license 'Apache-2.0', and non-empty description`
    );
    assert(
      typeof pluginJson.mcpServers === "string" && pluginJson.mcpServers.length > 0,
      `${claudePluginManifestRel} must define mcpServers path`
    );
    if (typeof pluginJson.mcpServers === "string" && pluginJson.mcpServers.length > 0) {
      const mcpResolved = resolve(claudePluginDir, pluginJson.mcpServers);
      assert(
        isWithinPluginDir(mcpResolved) && existsSync(mcpResolved),
        `${claudePluginManifestRel} mcpServers must resolve to an existing file inside connectors/claude-code-plugin`
      );
    }
    assert(
      Array.isArray(pluginJson.commands) && pluginJson.commands.length >= 3,
      `${claudePluginManifestRel} must list at least 3 slash commands`
    );
    for (const cmdRel of pluginJson.commands ?? []) {
      const cmdResolved = typeof cmdRel === "string" ? resolve(claudePluginDir, cmdRel) : null;
      assert(
        Boolean(cmdResolved) && isWithinPluginDir(cmdResolved) && existsSync(cmdResolved),
        `${claudePluginManifestRel} references missing or out-of-bundle command: ${cmdRel}`
      );
    }
  } catch (err) {
    assert(false, `${claudePluginManifestRel} failed JSON.parse: ${err.message}`);
  }
}

const skillsDir = join(ROOT, "skills");
assert(existsSync(skillsDir), "Missing skills directory");
if (existsSync(skillsDir)) {
  const skillDirs = readdirSync(skillsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  for (const expectedSkill of [
    "vn-law-research",
    "vn-citation-verify",
    "vn-compliance-check",
    "vn-contract-review",
    "vn-tax-deadline-check",
    "vn-labor-hr-check",
    "vn-invoice-vendor-risk-check",
    "vn-regulatory-impact",
    "vn-precedent-research",
    "vn-legal-templates",
    "vn-hs-tariff",
    "vn-admin-procedures",
    "vn-customs-co-audit",
    "vn-hr-bhxh-41-2024",
    "vn-statutory-calendar",
    "vn-cloud-drive-legal-audit",
    "vn-real-estate-land-31-2024",
    "vn-fintech-aml-52-2024",
    "vn-healthcare-cosmetics-dvcqg",
    "vn-ecommerce-tax-117-2025",
  ]) {
    assert(
      skillDirs.includes(expectedSkill),
      `skills/ missing expected skill directory: ${expectedSkill}`
    );
  }
  for (const dirName of skillDirs) {
    const rel = `skills/${dirName}/SKILL.md`;
    const full = join(ROOT, rel);
    assert(existsSync(full), `Missing ${rel}`);
    if (existsSync(full)) {
      const content = readFileSync(full, "utf8");
      const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
      assert(Boolean(fmMatch), `${rel} must start with YAML frontmatter (--- ... ---)`);
      if (fmMatch) {
        const fm = fmMatch[1];
        const nameMatch = fm.match(/^name:\s*(.+)$/m);
        const descMatch = fm.match(/^description:\s*(.+)$/m);
        assert(
          nameMatch?.[1]?.trim() === dirName,
          `${rel} frontmatter name must match directory '${dirName}'`
        );
        assert(
          Boolean(descMatch?.[1]?.trim()),
          `${rel} frontmatter must define a non-empty description`
        );
        if (descMatch?.[1]) {
          const rawDesc = descMatch[1].trim();
          const isDoubleQuoted =
            rawDesc.startsWith('"') && rawDesc.endsWith('"') && rawDesc.length >= 2;
          const isSingleQuoted =
            rawDesc.startsWith("'") && rawDesc.endsWith("'") && rawDesc.length >= 2;
          if (!isDoubleQuoted && !isSingleQuoted) {
            assert(
              !(/:\s/.test(rawDesc) || rawDesc.endsWith(":")),
              `${rel} unquoted YAML description contains ': ' mapping syntax — wrap in double quotes`
            );
            assert(
              !/^[[\]{}*&!|>%@`]/.test(rawDesc),
              `${rel} unquoted YAML description starts with YAML indicator character`
            );
          } else if (isDoubleQuoted) {
            const inner = rawDesc.slice(1, -1).replace(/\\"/g, "");
            assert(
              !inner.includes('"'),
              `${rel} double-quoted YAML description contains unescaped double quote`
            );
          }
        }
      }
    }
  }
}

// 6e. Validate Wave v0.18.0 Observability docs & IDE/Desktop/OTel starters
for (const [docPath, expectedSwitch] of [
  ["docs/observability.md", "./vi/observability.md"],
  ["docs/vi/observability.md", "../observability.md"],
]) {
  const fullDocPath = join(ROOT, docPath);
  assert(existsSync(fullDocPath), `Missing observability guide: ${docPath}`);
  if (existsSync(fullDocPath)) {
    const docText = readFileSync(fullDocPath, "utf8");
    assert(
      docText.includes(expectedSwitch),
      `${docPath} missing EN/VI language switcher link (${expectedSwitch})`
    );
    assert(
      docText.includes("https://api.dos.ai/v1/law") &&
        docText.includes("https://api.dos.ai/mcp/law"),
      `${docPath} must reference canonical https://api.dos.ai/v1/law and https://api.dos.ai/mcp/law`
    );
    assert(
      !docText.includes("tenant_org_id"),
      `${docPath} must never expose server-bound tenant_org_id`
    );
  }
}

for (const starterDir of [
  "examples/vscode-extension",
  "examples/raycast-extension",
  "examples/browser-extension",
  "examples/observability-otel-ts",
  "examples/observability-otel-python",
  "examples/observability-otel-go",
]) {
  const fullStarterDir = join(ROOT, starterDir);
  assert(existsSync(fullStarterDir), `Missing Wave v0.18.0 starter directory: ${starterDir}`);
  if (!existsSync(fullStarterDir)) continue;
  assert(
    existsSync(join(fullStarterDir, "README.md")) &&
      existsSync(join(fullStarterDir, "README.vi.md")),
    `${starterDir} must include bilingual README.md and README.vi.md`
  );
  const pkgPath = join(fullStarterDir, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
      assert(
        pkg.license === "Apache-2.0" &&
          !pkg.dependencies &&
          !pkg.devDependencies,
        `${starterDir}/package.json must declare Apache-2.0 and zero dependencies/devDependencies`
      );
    } catch (err) {
      assert(false, `${starterDir}/package.json failed JSON.parse: ${err.message}`);
    }
  }
  const goModPath = join(fullStarterDir, "go.mod");
  if (existsSync(goModPath)) {
    const goMod = readFileSync(goModPath, "utf8");
    assert(
      goMod.includes("replace github.com/DOS/Luat/sdks/go => ../../sdks/go"),
      `${starterDir}/go.mod must replace local sdks/go`
    );
  }
}

// 6f. Validate Wave v0.19.0 Vietnam ERP Adapters
for (const starterDir of [
  "examples/erp-misa-bravo-adapter",
  "examples/erp-odoo-vn",
]) {
  const fullStarterDir = join(ROOT, starterDir);
  assert(existsSync(fullStarterDir), `Missing Wave v0.19.0 ERP starter directory: ${starterDir}`);
  if (!existsSync(fullStarterDir)) continue;
  assert(
    existsSync(join(fullStarterDir, "README.md")) &&
      existsSync(join(fullStarterDir, "README.vi.md")),
    `${starterDir} must include bilingual README.md and README.vi.md`
  );
  const pkgPath = join(fullStarterDir, "package.json");
  if (starterDir === "examples/erp-misa-bravo-adapter") {
    assert(existsSync(pkgPath), `${starterDir} must include package.json`);
  }
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
      assert(
        pkg.license === "Apache-2.0" &&
          !pkg.dependencies &&
          !pkg.devDependencies,
        `${starterDir}/package.json must declare Apache-2.0 and zero dependencies/devDependencies`
      );
    } catch (err) {
      assert(false, `${starterDir}/package.json failed JSON.parse: ${err.message}`);
    }
  }
  if (starterDir === "examples/erp-odoo-vn") {
    for (const pyManifest of ["requirements.txt", "pyproject.toml", "Pipfile", "poetry.lock"]) {
      assert(
        !existsSync(join(fullStarterDir, pyManifest)),
        `${starterDir} must stay pure Python stdlib without ${pyManifest}`
      );
    }
  }
}

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const rel = relative(ROOT, full).replace(/\\/g, "/");
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (shouldSkipBuildOrVendorDir(rel)) continue;
      walk(full);
      continue;
    }
    const ext = extname(rel).toLowerCase();
    const isAllowedTerraformExample =
      ext === ".tf" && ALLOWED_TERRAFORM_EXAMPLE_RE.test(rel);
    assert(
      !FORBIDDEN_EXTENSIONS.has(ext) || isAllowedTerraformExample,
      `Boundary violation: forbidden file type committed: ${rel}`
    );
    if (isAllowedTerraformExample) {
      const tfContent = readFileSync(full, "utf8");
      for (const { regex, label } of FORBIDDEN_TERRAFORM_CLOSED_CORE_PATTERNS) {
        assert(
          !regex.test(tfContent),
          `Closed-Core Terraform boundary violation in ${rel}: found ${label}`
        );
      }
    }

    if (CODE_DIRS.some((prefix) => rel.startsWith(prefix))) {
      const content = readFileSync(full, "utf8");
      for (const { regex, label } of FORBIDDEN_CODE_PATTERNS) {
        assert(
          !regex.test(content),
          `Boundary violation in ${rel}: found ${label}`
        );
      }
    }
    if (SECRET_SCAN_DIRS.some((prefix) => rel.startsWith(prefix))) {
      const content = readFileSync(full, "utf8");
      assert(
        !/dos_sk_[A-Za-z0-9]{20,}/.test(content),
        `Secret hygiene violation in ${rel}: looks like a real dos_sk_ API key`
      );
    }
    if (
      RETIRED_HOST_FILES.has(rel) ||
      RETIRED_HOST_PREFIXES.some((prefix) => rel.startsWith(prefix))
    ) {
      const content = readFileSync(full, "utf8");
      assert(
        !RETIRED_HOST_RE.test(content),
        `Retired endpoint reference in ${rel}: replace law.dos.ai with api.dos.ai/v1/law, api.dos.ai/mcp/law, or luat.app/api-mcp`
      );
    }
  }
}
walk(ROOT);

if (errors.length > 0) {
  console.error("Spec & boundary validation FAILED:");
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  "All canonical specs, benchmark schema, 26-tool MCP manifest, 17 MCP client configs, 37-route OpenAPI v1, 20 Agent Skills, and Closed-Core boundary checks PASSED."
);
