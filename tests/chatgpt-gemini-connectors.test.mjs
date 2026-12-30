import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parseSimpleYaml } from "../scripts/build-docs-site.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const CANONICAL_REST_BASE = "https://api.dos.ai/v1/law";
const CANONICAL_MCP_ENDPOINT = "https://api.dos.ai/mcp/law";
const DVCQG_ORIGIN = "https://dichvucong.gov.vn/";

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const REAL_SECRET_RE = /dos_sk_[A-Za-z0-9]{20,}/;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/i;

const EXPECTED_14_OPERATIONS = [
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

const EXPECTED_21_HS_REGIMES = [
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
];

const EXPECTED_PROCEDURE_LEVELS = ["ministry", "province", "ward"];

function readUtf8(relPath) {
  const fullPath = join(REPO_ROOT, relPath);
  assert.ok(existsSync(fullPath), `Missing required file: ${relPath}`);
  return readFileSync(fullPath, "utf8");
}

function readJson(relPath) {
  const raw = readUtf8(relPath);
  try {
    return JSON.parse(raw);
  } catch (err) {
    assert.fail(`${relPath} is not valid JSON: ${err.message}`);
  }
}

function assertHygiene(text, label) {
  assert.equal(RETIRED_HOST_RE.test(text), false, `${label} must not reference retired law.dos.ai`);
  assert.equal(REAL_SECRET_RE.test(text), false, `${label} must not contain a hardcoded real API key`);
  assert.equal(TENANT_ORG_ID_RE.test(text), false, `${label} must not expose tenant_org_id`);
}

function assertPromptGuardrails(text, label) {
  assert.ok(
    text.includes(DVCQG_ORIGIN),
    `${label} must enforce ${DVCQG_ORIGIN} DVCQG citation provenance`
  );
  assert.match(
    text,
    /has_drift_alert|drift_alert/i,
    `${label} must include fail-closed legal-basis drift warning rules`
  );
  assert.match(
    text,
    /fail[- ]closed/i,
    `${label} must explicitly specify fail-closed handling for legal-basis drift`
  );
  assert.match(
    text,
    /not legal advice|do not constitute legal|không phải tư vấn pháp lý/i,
    `${label} must include non-legal-advice disclaimer`
  );
  assert.match(
    text,
    /not (?:tax|legal, tax)|không phải tư vấn thuế/i,
    `${label} must include non-tax-advice disclaimer`
  );
  assert.match(
    text,
    /not professional advice|không phải tư vấn chuyên môn|dịch vụ hành chính công/i,
    `${label} must include non-professional-advice disclaimer`
  );
}

describe("ChatGPT Custom GPT Actions & Gemini Function-Calling Connectors (HS/FTA & TTHC — #525)", () => {
  const openApiDoc = parseSimpleYaml(readUtf8("docs/openapi-v1.yaml"));
  const mcpManifest = readJson("mcp/tools.json");
  const mcpToolMap = new Map(mcpManifest.tools.map((t) => [t.name, t]));

  const customGptRaw = readUtf8("connectors/chatgpt/openapi-custom-gpt.json");
  const customGpt = JSON.parse(customGptRaw);

  const geminiFuncsRaw = readUtf8("connectors/gemini/function-declarations.json");
  const geminiFuncs = JSON.parse(geminiFuncsRaw);

  const geminiVertexRaw = readUtf8("connectors/gemini/vertex-ai-tools.json");
  const geminiVertex = JSON.parse(geminiVertexRaw);

  it("validates connectors/chatgpt/openapi-custom-gpt.json has 14 read-only operations (<= 30 GPT limit) & clean hygiene", () => {
    assertHygiene(customGptRaw, "connectors/chatgpt/openapi-custom-gpt.json");
    assert.equal(customGpt.openapi, "3.1.0");
    assert.equal(customGpt.servers?.[0]?.url, CANONICAL_REST_BASE);
    assert.equal(
      customGptRaw.includes("additionalProperties"),
      false,
      "connectors/chatgpt/openapi-custom-gpt.json must omit additionalProperties"
    );

    const allOps = Object.entries(customGpt.paths ?? {}).flatMap(([pathKey, pathObj]) =>
      Object.entries(pathObj).map(([method, op]) => ({ pathKey, method, op }))
    );
    assert.ok(
      allOps.length <= 30,
      `ChatGPT Custom GPT Actions allows at most 30 operations, found ${allOps.length}`
    );
    assert.deepEqual(
      allOps.map((x) => x.op.operationId),
      EXPECTED_14_OPERATIONS
    );

    for (const { pathKey, method, op } of allOps) {
      assert.equal(
        op["x-openai-isConsequential"],
        false,
        `${method.toUpperCase()} ${pathKey} (${op.operationId}) must set x-openai-isConsequential: false`
      );
      assert.ok(
        (op.summary?.length ?? 0) <= 300,
        `${method.toUpperCase()} ${pathKey} (${op.operationId}) summary must be <= 300 chars for GPT Actions`
      );
      assert.ok(
        (op.description?.length ?? 0) <= 300,
        `${method.toUpperCase()} ${pathKey} (${op.operationId}) description must be <= 300 chars for GPT Actions`
      );
      assert.ok(
        openApiDoc.paths?.[pathKey]?.[method],
        `${method.toUpperCase()} ${pathKey} must exist in canonical docs/openapi-v1.yaml`
      );
    }
  });

  it("verifies ChatGPT OpenAPI HS/FTA & TTHC parameters mirror canonical docs/openapi-v1.yaml & mcp/tools.json", () => {
    const hsSearchOp = customGpt.paths?.["/hs-codes"]?.get;
    assert.equal(hsSearchOp?.operationId, "searchHsCodes");
    const hsSearchParams = new Map((hsSearchOp?.parameters ?? []).map((p) => [p.name, p]));
    assert.deepEqual(
      [...hsSearchParams.keys()],
      ["q", "chapter", "level", "regime", "as_of", "as_of_date", "page", "limit"]
    );
    assert.deepEqual(hsSearchParams.get("level")?.schema?.enum, [2, 4, 6, 8]);
    assert.deepEqual(hsSearchParams.get("regime")?.schema?.enum, EXPECTED_21_HS_REGIMES);
    assert.equal(hsSearchParams.get("chapter")?.schema?.pattern, "^[0-9]{2}$");
    assert.equal(hsSearchParams.get("limit")?.schema?.maximum, 50);

    const hsDetailOp = customGpt.paths?.["/hs-codes/{code}"]?.get;
    assert.equal(hsDetailOp?.operationId, "getHsTariff");
    const hsDetailParams = new Map((hsDetailOp?.parameters ?? []).map((p) => [p.name, p]));
    assert.deepEqual([...hsDetailParams.keys()], ["code", "regime", "as_of", "as_of_date"]);
    assert.equal(hsDetailParams.get("code")?.in, "path");
    assert.equal(hsDetailParams.get("code")?.required, true);
    assert.deepEqual(hsDetailParams.get("regime")?.schema?.enum, EXPECTED_21_HS_REGIMES);

    const procSearchOp = customGpt.paths?.["/procedures"]?.get;
    assert.equal(procSearchOp?.operationId, "searchProcedures");
    assert.ok(procSearchOp?.description?.includes(DVCQG_ORIGIN));
    const procSearchParams = new Map((procSearchOp?.parameters ?? []).map((p) => [p.name, p]));
    assert.deepEqual(
      [...procSearchParams.keys()],
      ["q", "level", "agency_code", "category", "full_process", "page", "page_size"]
    );
    assert.deepEqual(procSearchParams.get("level")?.schema?.enum, EXPECTED_PROCEDURE_LEVELS);
    assert.equal(procSearchParams.get("full_process")?.schema?.type, "boolean");
    assert.equal(procSearchParams.get("page_size")?.schema?.maximum, 100);

    const procDetailOp = customGpt.paths?.["/procedures/{codeOrSlug}"]?.get;
    assert.equal(procDetailOp?.operationId, "getProcedure");
    assert.ok(procDetailOp?.description?.includes(DVCQG_ORIGIN));
    assert.match(procDetailOp?.description ?? "", /has_drift_alert/i);
    const procDetailParams = new Map((procDetailOp?.parameters ?? []).map((p) => [p.name, p]));
    assert.deepEqual([...procDetailParams.keys()], ["codeOrSlug", "as_of_date"]);
    assert.equal(procDetailParams.get("codeOrSlug")?.in, "path");
    assert.equal(procDetailParams.get("codeOrSlug")?.required, true);
    assert.equal(
      procDetailParams.get("codeOrSlug")?.schema?.pattern,
      mcpToolMap.get("get_procedure")?.inputSchema?.properties?.code_or_slug?.pattern
    );

    // Cross-check regime enum matches mcp/tools.json search_hs_codes & get_hs_tariff
    assert.deepEqual(
      mcpToolMap.get("search_hs_codes")?.inputSchema?.properties?.regime?.enum,
      EXPECTED_21_HS_REGIMES
    );
    assert.deepEqual(
      mcpToolMap.get("get_hs_tariff")?.inputSchema?.properties?.regime?.enum,
      EXPECTED_21_HS_REGIMES
    );
  });

  it("validates connectors/gemini/function-declarations.json & vertex-ai-tools.json schemas and guardrails", () => {
    assertHygiene(geminiFuncsRaw, "connectors/gemini/function-declarations.json");
    assertHygiene(geminiVertexRaw, "connectors/gemini/vertex-ai-tools.json");
    assert.equal(
      geminiFuncsRaw.includes("additionalProperties"),
      false,
      "connectors/gemini/function-declarations.json must omit additionalProperties for Gemini compatibility"
    );

    assert.equal(geminiFuncs.endpoints?.restBaseUrl, CANONICAL_REST_BASE);
    assert.equal(geminiFuncs.endpoints?.mcpEndpoint, CANONICAL_MCP_ENDPOINT);
    assert.equal(geminiFuncs.guardrails?.dvcqgSourceUrlPrefix, DVCQG_ORIGIN);
    assert.equal(geminiFuncs.guardrails?.failClosedOnLegalBasisDrift, true);
    assert.equal(geminiFuncs.guardrails?.nonProfessionalAdviceDisclaimerRequired, true);
    assertPromptGuardrails(
      geminiFuncs.systemInstruction ?? "",
      "connectors/gemini/function-declarations.json systemInstruction"
    );

    const decls = geminiFuncs.tools?.[0]?.functionDeclarations ?? [];
    assert.deepEqual(
      decls.map((d) => d.name),
      EXPECTED_14_OPERATIONS
    );
    assert.deepEqual(Object.keys(geminiFuncs.restOperationMap ?? {}), EXPECTED_14_OPERATIONS);

    assert.deepEqual(geminiFuncs.restOperationMap?.searchHsCodes, {
      method: "GET",
      path: "/hs-codes",
      mcpTool: "search_hs_codes",
    });
    assert.deepEqual(geminiFuncs.restOperationMap?.getHsTariff, {
      method: "GET",
      path: "/hs-codes/{code}",
      mcpTool: "get_hs_tariff",
    });
    assert.deepEqual(geminiFuncs.restOperationMap?.searchProcedures, {
      method: "GET",
      path: "/procedures",
      mcpTool: "search_procedures",
    });
    assert.deepEqual(geminiFuncs.restOperationMap?.getProcedure, {
      method: "GET",
      path: "/procedures/{codeOrSlug}",
      mcpTool: "get_procedure",
    });

    const declByName = new Map(decls.map((d) => [d.name, d]));
    for (const decl of decls) {
      for (const [propName, propSchema] of Object.entries(decl.parameters?.properties ?? {})) {
        assert.equal(
          Boolean(propSchema?.enum && propSchema?.type !== "string"),
          false,
          `Gemini Schema.enum is only allowed for STRING type: ${decl.name}.${propName} has type=${propSchema?.type}`
        );
      }
    }
    assert.deepEqual(
      declByName.get("searchHsCodes")?.parameters?.properties?.regime?.enum,
      EXPECTED_21_HS_REGIMES
    );
    assert.equal(
      declByName.get("searchHsCodes")?.parameters?.properties?.level?.type,
      "integer"
    );
    assert.equal(
      declByName.get("searchHsCodes")?.parameters?.properties?.level?.enum,
      undefined
    );
    assert.deepEqual(declByName.get("getHsTariff")?.parameters?.required, ["code"]);
    assert.deepEqual(
      declByName.get("getHsTariff")?.parameters?.properties?.regime?.enum,
      EXPECTED_21_HS_REGIMES
    );
    assert.deepEqual(
      declByName.get("searchProcedures")?.parameters?.properties?.level?.enum,
      EXPECTED_PROCEDURE_LEVELS
    );
    assert.deepEqual(declByName.get("getProcedure")?.parameters?.required, ["codeOrSlug"]);
    assert.ok(declByName.get("searchProcedures")?.description?.includes(DVCQG_ORIGIN));
    assert.ok(declByName.get("getProcedure")?.description?.includes(DVCQG_ORIGIN));
    assert.match(declByName.get("getProcedure")?.description ?? "", /has_drift_alert/i);

    // Vertex AI tools bundle
    assert.equal(geminiVertex.endpoints?.restBaseUrl, CANONICAL_REST_BASE);
    assert.equal(geminiVertex.endpoints?.mcpStreamableHttpUrl, CANONICAL_MCP_ENDPOINT);
    assert.equal(geminiVertex.guardrails?.dvcqgSourceUrlPrefix, DVCQG_ORIGIN);
    assert.equal(geminiVertex.guardrails?.failClosedOnLegalBasisDrift, true);
    assert.equal(geminiVertex.guardrails?.nonProfessionalAdviceDisclaimerRequired, true);
    assertPromptGuardrails(
      geminiVertex.systemInstruction ?? "",
      "connectors/gemini/vertex-ai-tools.json systemInstruction"
    );
    assert.deepEqual(
      (geminiVertex.openApiTool?.operations ?? []).map((o) => o.operationId),
      EXPECTED_14_OPERATIONS
    );
    for (const op of geminiVertex.openApiTool?.operations ?? []) {
      assert.equal(op.readOnly, true, `Vertex AI op ${op.operationId} must be readOnly: true`);
    }
  });

  it("verifies bilingual READMEs in connectors/chatgpt/ and connectors/gemini/ enforce DVCQG provenance, fail-closed drift & disclaimers", () => {
    const readmePairs = [
      ["connectors/chatgpt/README.md", "./README.vi.md"],
      ["connectors/chatgpt/README.vi.md", "./README.md"],
      ["connectors/gemini/README.md", "./README.vi.md"],
      ["connectors/gemini/README.vi.md", "./README.md"],
    ];

    for (const [relPath, expectedSwitch] of readmePairs) {
      const content = readUtf8(relPath);
      assertHygiene(content, relPath);
      assert.ok(
        content.includes(expectedSwitch),
        `${relPath} missing EN/VI language switcher link (${expectedSwitch})`
      );
      for (const opName of ["searchHsCodes", "getHsTariff", "searchProcedures", "getProcedure"]) {
        assert.ok(content.includes(opName), `${relPath} missing operation reference: ${opName}`);
      }
      assertPromptGuardrails(content, relPath);
    }
  });
});
