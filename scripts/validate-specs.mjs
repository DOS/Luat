#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSimpleYaml } from "./build-docs-site.mjs";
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

assert(
  CANONICAL_URI_RE.test(enrichedEvidencePack.evidence[0].node_uri),
  "Enriched EvidencePack fixture node_uri must satisfy CanonicalUri"
);

// 2. Validate specs/webhook-events.schema.json (flat discriminated union)
const webhookSchema = readJson("specs/webhook-events.schema.json");
assert(
  Array.isArray(webhookSchema.oneOf) && webhookSchema.oneOf.length === 2,
  "specs/webhook-events.schema.json must be a flat oneOf discriminated union"
);
const obligationConst =
  webhookSchema.$defs?.ObligationImpactedWebhookEvent?.properties?.event_type
    ?.const;
const standardEvents =
  webhookSchema.$defs?.StandardLegalWebhookEvent?.properties?.event_type
    ?.enum ?? [];
const allWebhookEvents = [obligationConst, ...standardEvents].filter(Boolean);
for (const ev of [
  "legal.document.published",
  "legal.document.amended",
  "legal.document.repealed",
  "legal.wiki.stale",
  "legal.obligation.impacted",
]) {
  assert(
    allWebhookEvents.includes(ev),
    `specs/webhook-events.schema.json missing event_type: ${ev}`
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
  mcpManifest.endpoint === "https://law.dos.ai/mcp",
  "mcp/tools.json endpoint must be https://law.dos.ai/mcp"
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
];
assert(
  Array.isArray(mcpManifest.tools) && mcpManifest.tools.length === 11,
  `mcp/tools.json must define exactly 11 tools, found ${mcpManifest.tools?.length}`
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
for (const prop of ["domains", "doc_uris", "entity_profile_id", "webhook_url"]) {
  assert(
    prop in subscribeProps,
    `subscribe_changes missing property: ${prop}`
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

// 5. Validate mcp/configs/*.json and codex-cli.toml
const configDir = join(ROOT, "mcp/configs");
const configFiles = readdirSync(configDir).filter((f) => f.endsWith(".json"));
assert(
  configFiles.length >= 7,
  `Expected at least 7 JSON MCP client configs, found ${configFiles.length}`
);
for (const file of configFiles) {
  const rel = join("mcp/configs", file);
  const raw = readFileSync(join(ROOT, rel), "utf8");
  JSON.parse(raw);
  assert(
    raw.includes("https://law.dos.ai/mcp"),
    `${rel} must target https://law.dos.ai/mcp`
  );
  assert(
    !/dos_sk_[A-Za-z0-9]{16,}/.test(raw),
    `${rel} appears to contain a real dos_sk_ API key`
  );
}
const codexToml = readFileSync(join(ROOT, "mcp/configs/codex-cli.toml"), "utf8");
assert(
  codexToml.includes("https://law.dos.ai/mcp") &&
    codexToml.includes('bearer_token_env_var = "DOS_API_KEY"'),
  "mcp/configs/codex-cli.toml must target https://law.dos.ai/mcp using bearer_token_env_var"
);
assert(
  !/dos_sk_[A-Za-z0-9]{16,}/.test(codexToml),
  "mcp/configs/codex-cli.toml appears to contain a real dos_sk_ API key"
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
  customGpt.servers?.[0]?.url === "https://law.dos.ai/v1",
  "connectors/chatgpt/openapi-custom-gpt.json must target https://law.dos.ai/v1"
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
];
const actualGptOps = Object.values(customGpt.paths ?? {}).flatMap((pathObj) =>
  Object.values(pathObj).map((op) => op.operationId)
);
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
const customGptCatalogOp = customGpt.paths?.["/laws/catalog"]?.get;
const expectedCatalogParams = [
  "domain",
  "doc_type",
  "as_of_date",
  "status",
  "issuer",
  "year",
  "sort",
  "page",
  "limit",
];
assert(
  customGptCatalogOp?.operationId === "browseCatalog" &&
    customGptCatalogOp?.["x-openai-isConsequential"] === false,
  "connectors/chatgpt/openapi-custom-gpt.json /laws/catalog GET must be read-only browseCatalog"
);
assert(
  JSON.stringify((customGptCatalogOp?.parameters ?? []).map((p) => p.name)) ===
    JSON.stringify(expectedCatalogParams),
  "connectors/chatgpt/openapi-custom-gpt.json /laws/catalog missing expected 9 query parameters"
);
const customGptLawAsOfOp = customGpt.paths?.["/laws/as-of"]?.get;
const customGptLocaleParam = (customGptLawAsOfOp?.parameters ?? []).find(
  (p) => p.name === "locale"
);
assert(
  customGptLawAsOfOp?.operationId === "getLawAsOf" &&
    customGptLocaleParam?.in === "query" &&
    customGptLocaleParam?.required === false &&
    customGptLocaleParam?.schema?.type === "string" &&
    JSON.stringify(customGptLocaleParam?.schema?.enum) === JSON.stringify(["vi", "en"]),
  "connectors/chatgpt/openapi-custom-gpt.json /laws/as-of GET must define optional locale query param (vi|en)"
);

// 6. Validate docs/openapi-v1.yaml canonical structure
const openapi = readFileSync(join(ROOT, "docs/openapi-v1.yaml"), "utf8");
assert(
  openapi.includes("openapi: 3.1.0"),
  "docs/openapi-v1.yaml must declare openapi: 3.1.0"
);
assert(
  openapi.includes("url: https://law.dos.ai/v1"),
  "docs/openapi-v1.yaml must declare server https://law.dos.ai/v1"
);
assert(
  openapi.includes("EvidencePack:") && openapi.includes("LawApiError:"),
  "docs/openapi-v1.yaml must define EvidencePack and LawApiError schemas"
);
const expectedPaths = [
  "/laws/search:",
  "/laws/article:",
  "/laws/as-of:",
  "/laws/effectiveness:",
  "/laws/compare:",
  "/laws/related:",
  "/laws/recent-changes:",
  "/laws/catalog:",
  "/wiki/topics:",
  "/wiki/topics/{slug}:",
  "/citations/verify:",
  "/compliance/obligations:",
  "/watch/subscriptions:",
  "/watch/subscriptions/{id}:",
  "/feedback:",
  "/annotations:",
  "/annotations/{id}:",
];
for (const p of expectedPaths) {
  assert(openapi.includes(p), `docs/openapi-v1.yaml missing path ${p}`);
}

const parsedOpenApi = parseSimpleYaml(openapi);
const openApiCatalogOp = parsedOpenApi?.paths?.["/laws/catalog"]?.get;
assert(
  openApiCatalogOp?.operationId === "browseCatalog",
  "docs/openapi-v1.yaml /laws/catalog GET must have operationId browseCatalog"
);
assert(
  JSON.stringify((openApiCatalogOp?.parameters ?? []).map((p) => p.name)) ===
    JSON.stringify(expectedCatalogParams) &&
    (openApiCatalogOp?.parameters ?? []).every(
      (p) => p.in === "query" && p.required === false
    ),
  "docs/openapi-v1.yaml /laws/catalog GET must define all 9 optional query parameters"
);
for (const statusCode of ["200", "400", "401", "402", "429", "503"]) {
  assert(
    Boolean(openApiCatalogOp?.responses?.[statusCode]),
    `docs/openapi-v1.yaml /laws/catalog GET missing response ${statusCode}`
  );
}
const oaSchemas = parsedOpenApi?.components?.schemas ?? {};
const openApiLawAsOfOp = parsedOpenApi?.paths?.["/laws/as-of"]?.get;
const openApiLawAsOfLocale = (openApiLawAsOfOp?.parameters ?? []).find(
  (p) => p.name === "locale"
);
assert(
  openApiLawAsOfOp?.operationId === "getLawAsOf" &&
    openApiLawAsOfLocale?.in === "query" &&
    openApiLawAsOfLocale?.required === false &&
    openApiLawAsOfLocale?.schema?.type === "string" &&
    JSON.stringify(openApiLawAsOfLocale?.schema?.enum) === JSON.stringify(["vi", "en"]),
  "docs/openapi-v1.yaml /laws/as-of GET must define optional locale query param (vi|en)"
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
  "CatalogDocTypeInput",
  "BrowseCatalogSort",
  "CatalogFacetBucket",
  "CatalogPagination",
  "BrowseCatalogItem",
  "BrowseCatalogResponse",
]) {
  assert(
    Boolean(oaSchemas[schemaName]),
    `docs/openapi-v1.yaml missing component schema ${schemaName}`
  );
}
assert(
  Array.isArray(oaSchemas.CatalogDocTypeInput?.enum) &&
    oaSchemas.CatalogDocTypeInput.enum.length === 28,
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
const FORBIDDEN_EXTENSIONS = new Set([".parquet", ".sql", ".dump", ".tf"]);
const FORBIDDEN_CODE_PATTERNS = [
  { regex: /drizzle-orm/i, label: "drizzle-orm (DB migration/ORM code)" },
  { regex: /CREATE\s+TABLE/i, label: "CREATE TABLE (DB schema DDL)" },
  { regex: /AGPL-3\.0/i, label: "AGPL-3.0 reference in code" },
];
const CODE_DIRS = ["sdks/", "mcp/", "specs/", "examples/", "connectors/", "collections/"];
const SECRET_SCAN_DIRS = ["sdks/", "mcp/", "specs/", "examples/", "docs/", "connectors/", "collections/", "site/"];

// 6b. Validate site/ interactive tools & zero external CDNs/network calls
const siteHtml = readFileSync(join(ROOT, "site/index.html"), "utf8");
const siteCss = readFileSync(join(ROOT, "site/styles.css"), "utf8");
const siteJs = readFileSync(join(ROOT, "site/app.js"), "utf8");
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
  siteJs.includes("parseAndValidateCanonicalUri") &&
    siteJs.includes("computeBrowserHmacSha256") &&
    siteJs.includes("constantTimeEqual"),
  "site/app.js missing Canonical URI validator or Web Crypto HMAC-SHA256 tester"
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

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walk(full);
      continue;
    }
    const rel = relative(ROOT, full).replace(/\\/g, "/");
    const ext = extname(rel).toLowerCase();
    assert(
      !FORBIDDEN_EXTENSIONS.has(ext),
      `Boundary violation: forbidden file type committed: ${rel}`
    );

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
  "All canonical specs, benchmark schema, 11-tool MCP manifest, configs, OpenAPI v1, and Closed-Core boundary checks PASSED."
);
