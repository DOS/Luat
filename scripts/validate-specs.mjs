#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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
    evidenceSchema.$defs.LawErrorCode.enum.length === 12,
  "specs/evidence-pack.schema.json must define all 12 LawErrorCode values"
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
const CODE_DIRS = ["sdks/", "mcp/", "specs/", "examples/", "connectors/"];
const SECRET_SCAN_DIRS = ["sdks/", "mcp/", "specs/", "examples/", "docs/", "connectors/"];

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
