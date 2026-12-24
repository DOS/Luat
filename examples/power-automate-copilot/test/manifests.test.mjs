import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  CANONICAL_BASE_PATH,
  CANONICAL_BASE_URL,
  CANONICAL_HOST,
  DVCQG_ORIGIN,
  EN_DISCLAIMER,
  EXPECTED_21_HS_REGIMES,
  EXPECTED_OPERATIONS,
  EXPECTED_PROCEDURE_LEVELS,
  VI_DISCLAIMER,
  validateStarterManifests,
} from "../src/validator.mjs";

const STARTER_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function readJson(rel) {
  return JSON.parse(readFileSync(join(STARTER_DIR, rel), "utf8"));
}

describe("Power Automate Custom Connector & M365 Copilot Declarative Agent manifests", () => {
  it("passes validateStarterManifests with zero errors", () => {
    const res = validateStarterManifests(STARTER_DIR);
    assert.equal(res.ok, true, `Manifest validation failed: ${res.errors.join("; ")}`);
  });

  it("enforces strict OpenAPI 2.0 (Swagger 2.0) host pinning, read-only methods, and schema parity in apiDefinition.swagger.json", () => {
    const raw = readFileSync(join(STARTER_DIR, "apiDefinition.swagger.json"), "utf8");
    const swagger = JSON.parse(raw);

    assert.equal(swagger.swagger, "2.0");
    assert.equal(swagger.host, CANONICAL_HOST);
    assert.equal(swagger.basePath, CANONICAL_BASE_PATH);
    assert.deepEqual(swagger.schemes, ["https"]);
    assert.equal(raw.includes("tenant_org_id"), false, "Must never expose tenant_org_id");
    assert.ok(swagger.info.description.includes(EN_DISCLAIMER));

    // Must not use OpenAPI 3.x-only keywords like oneOf/prefixItems or type arrays
    assert.equal(raw.includes('"prefixItems"'), false);
    assert.equal(raw.includes('"oneOf"'), false);

    // Strictly read-only paths (no DELETE/PUT/PATCH, no write endpoints)
    const methods = [];
    for (const [pathKey, pathObj] of Object.entries(swagger.paths)) {
      for (const method of Object.keys(pathObj)) {
        methods.push(`${method.toUpperCase()} ${pathKey}`);
        assert.ok(
          method === "get" || method === "post",
          `Unexpected HTTP method ${method} on ${pathKey}`
        );
      }
    }
    assert.equal(methods.length, EXPECTED_OPERATIONS.length);

    // HS/FTA parameter parity (GET /hs-codes & GET /hs-codes/{code})
    const hsSearchParams = new Map(
      swagger.paths["/hs-codes"].get.parameters.map((p) => [p.name, p])
    );
    assert.deepEqual(
      [...hsSearchParams.keys()],
      ["q", "chapter", "level", "regime", "as_of", "as_of_date", "page", "limit"]
    );
    assert.deepEqual(hsSearchParams.get("level").enum, [2, 4, 6, 8]);
    assert.deepEqual(hsSearchParams.get("regime").enum, EXPECTED_21_HS_REGIMES);
    assert.equal(hsSearchParams.get("chapter").pattern, "^[0-9]{2}$");

    const hsDetailParams = new Map(
      swagger.paths["/hs-codes/{code}"].get.parameters.map((p) => [p.name, p])
    );
    assert.deepEqual([...hsDetailParams.keys()], ["code", "regime", "as_of", "as_of_date"]);
    assert.equal(hsDetailParams.get("code").in, "path");
    assert.equal(hsDetailParams.get("code").required, true);
    assert.deepEqual(hsDetailParams.get("regime").enum, EXPECTED_21_HS_REGIMES);

    // DVCQG TTHC parameter parity (GET /procedures & GET /procedures/{codeOrSlug})
    const procSearchParams = new Map(
      swagger.paths["/procedures"].get.parameters.map((p) => [p.name, p])
    );
    assert.deepEqual(
      [...procSearchParams.keys()],
      ["q", "level", "agency_code", "category", "full_process", "page", "page_size"]
    );
    assert.deepEqual(procSearchParams.get("level").enum, EXPECTED_PROCEDURE_LEVELS);
    assert.equal(procSearchParams.get("full_process").type, "boolean");

    const procDetailParams = new Map(
      swagger.paths["/procedures/{codeOrSlug}"].get.parameters.map((p) => [p.name, p])
    );
    assert.deepEqual([...procDetailParams.keys()], ["codeOrSlug", "as_of_date"]);
    assert.equal(procDetailParams.get("codeOrSlug").in, "path");
    assert.equal(procDetailParams.get("codeOrSlug").required, true);
    assert.equal(
      procDetailParams.get("codeOrSlug").pattern,
      "^(?!.*\\.\\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$"
    );
    assert.equal(
      swagger.definitions.ProcedureDetail.properties.source_url.pattern,
      "^https://dichvucong\\.gov\\.vn/"
    );
  });

  it("enforces secure apiProperties.json masked API key configuration", () => {
    const props = readJson("apiProperties.json");
    const apiKeyParam = props.properties?.connectionParameters?.api_key;
    assert.ok(apiKeyParam, "apiProperties.json must define connectionParameters.api_key");
    assert.equal(apiKeyParam.type, "securestring");
    assert.equal(apiKeyParam.uiDefinition?.constraints?.clearText, false);
    assert.equal(apiKeyParam.uiDefinition?.constraints?.required, "true");
    assert.match(apiKeyParam.uiDefinition?.description ?? "", /Bearer dos_sk_/);
    assert.equal(props.properties?.iconBrandColor, "#0AA06E");
  });

  it("enforces M365 Copilot Declarative Agent v1.2 guardrails, VBHN checks, DVCQG provenance, and bilingual disclaimers", () => {
    const agent = readJson("declarativeAgent.json");
    assert.equal(
      agent.$schema,
      "https://developer.microsoft.com/json-schemas/copilot/declarative-agent/v1.2/schema.json"
    );
    assert.equal(agent.version, "v1.2");
    assert.ok(agent.description.includes(CANONICAL_BASE_URL));
    assert.ok(agent.description.includes(EN_DISCLAIMER));

    const instr = agent.instructions;
    assert.ok(instr.includes(CANONICAL_BASE_URL), "Instructions must pin https://api.dos.ai/v1/law");
    assert.ok(instr.includes(DVCQG_ORIGIN), "Instructions must enforce https://dichvucong.gov.vn/ provenance");
    assert.match(instr, /FAIL CLOSED|fail[- ]closed/i, "Instructions must require fail-closed drift handling");
    assert.match(instr, /has_drift_alert/, "Instructions must reference has_drift_alert");
    assert.match(instr, /VBHN|Văn bản hợp nhất/i, "Instructions must enforce VBHN primary-source checks");
    assert.ok(instr.includes("01/2021/NĐ-CP") && instr.includes("168/2025/NĐ-CP") && instr.includes("2025-07-01"));
    assert.ok(instr.includes(EN_DISCLAIMER), "Instructions must embed canonical EN disclaimer");
    assert.ok(instr.includes(VI_DISCLAIMER), "Instructions must embed canonical VI disclaimer");

    const starterTexts = (agent.conversation_starters ?? []).map((s) => s.text).join("\n");
    assert.ok(starterTexts.includes("1.001193"), "Conversation starters must include official DVCQG code 1.001193");
    assert.ok(starterTexts.includes("1.004602"), "Conversation starters must include official DVCQG code 1.004602");
    assert.ok(starterTexts.includes("168/2025/NĐ-CP"), "Conversation starters must align with #545 replacement decree");
  });

  it("enforces M365 Copilot API Plugin v2.2 & OpenAPI 3.0.3 parity without hardcoded secrets", () => {
    const plugin = readJson("ai-plugin.json");
    const openapi = readJson("openapi-copilot.json");

    assert.equal(
      plugin.$schema,
      "https://developer.microsoft.com/json-schemas/copilot/plugin/v2.2/schema.json"
    );
    assert.equal(plugin.schema_version, "v2.2");
    assert.ok(plugin.description_for_human.includes(EN_DISCLAIMER));
    assert.ok(plugin.description_for_model.includes(CANONICAL_BASE_URL));
    assert.ok(plugin.description_for_model.includes(DVCQG_ORIGIN));
    assert.match(plugin.description_for_model, /fail closed/i);
    assert.match(plugin.description_for_model, /VBHN/i);

    assert.equal(plugin.runtimes.length, 1);
    assert.equal(plugin.runtimes[0].type, "OpenApi");
    assert.equal(plugin.runtimes[0].auth.type, "ApiKeyPluginVault");
    assert.equal(plugin.runtimes[0].auth.reference_id, "${{DOS_LAW_API_KEY_REGISTRATION_ID}}");
    assert.equal(plugin.runtimes[0].spec.url, "openapi-copilot.json");

    assert.equal(openapi.openapi, "3.0.3");
    assert.deepEqual(
      openapi.servers.map((s) => s.url),
      [CANONICAL_BASE_URL]
    );
    assert.equal(openapi.components.securitySchemes.BearerAuth.type, "http");
    assert.equal(openapi.components.securitySchemes.BearerAuth.scheme, "bearer");

    // All read-only POST operations must set x-openai-isConsequential: false to avoid unnecessary confirmation prompts
    for (const [pathKey, pathObj] of Object.entries(openapi.paths)) {
      if (pathObj.post) {
        assert.equal(
          pathObj.post["x-openai-isConsequential"],
          false,
          `POST ${pathKey} in openapi-copilot.json must set x-openai-isConsequential: false`
        );
      }
    }
  });
});
