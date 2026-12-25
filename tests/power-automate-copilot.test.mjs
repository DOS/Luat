/**
 * Repo-level verification test for `examples/power-automate-copilot/` (Issue #551).
 *
 * Verifies required files, zero-dependency package.json at 0.48.0, strict parity
 * between apiDefinition.swagger.json (OpenAPI 2.0), openapi-copilot.json (OpenAPI 3.0.3),
 * ai-plugin.json (v2.2), declarativeAgent.json (v1.2), and canonical docs/openapi-v1.yaml,
 * plus host pinning, DVCQG provenance, VBHN primary-source checks, #545 sample alignment,
 * zero retired hosts / hardcoded secrets, and bilingual EN/VI disclaimers.
 *
 * Run: `node --test tests/power-automate-copilot.test.mjs`
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { parseSimpleYaml } from "../scripts/build-docs-site.mjs";
import {
  CANONICAL_BASE_URL,
  DVCQG_ORIGIN,
  EN_DISCLAIMER,
  EXPECTED_21_HS_REGIMES,
  EXPECTED_OPERATIONS,
  EXPECTED_PROCEDURE_LEVELS,
  OFFLINE_FIXTURES,
  VI_DISCLAIMER,
  evaluateProcedureDriftGate,
  validateStarterManifests,
} from "../examples/power-automate-copilot/src/validator.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "power-automate-copilot");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const HARDCODED_SECRET_RE = /\bdos_sk_(?!\[REDACTED\])[A-Za-z0-9_-]{12,}/;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/i;
const OBSOLETE_PROCEDURE_CODE_RE = /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/;

const REQUIRED_FILES = [
  "package.json",
  "apiDefinition.swagger.json",
  "apiProperties.json",
  "declarativeAgent.json",
  "ai-plugin.json",
  "openapi-copilot.json",
  "README.md",
  "README.vi.md",
  "src/validator.mjs",
  "flows/sharepoint-contract-approval.flow.example.json",
  "test/manifests.test.mjs",
  "test/guardrails-and-flows.test.mjs",
];

function collectFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

describe("Microsoft Power Automate Custom Connector & M365 Copilot Declarative Agent Starter (Issue #551)", () => {
  const canonicalOpenApi = parseSimpleYaml(
    readFileSync(join(REPO_ROOT, "docs", "openapi-v1.yaml"), "utf8")
  );

  it("contains all required files and a zero-dependency package.json at 0.48.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/power-automate-copilot/${rel}`
      );
    }

    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.version, "0.48.0");
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(pkg.private, true);
    assert.equal(Object.keys(pkg.dependencies ?? {}).length, 0);
    assert.equal(Object.keys(pkg.devDependencies ?? {}).length, 0);

    const validation = validateStarterManifests(STARTER_DIR);
    assert.equal(validation.ok, true, `Starter manifest validation failed: ${validation.errors.join("; ")}`);
  });

  it("strictly matches canonical docs/openapi-v1.yaml paths, HTTP methods, operationIds, and HS/TTHC parameters", () => {
    const swagger = JSON.parse(
      readFileSync(join(STARTER_DIR, "apiDefinition.swagger.json"), "utf8")
    );
    const copilotOpenApi = JSON.parse(
      readFileSync(join(STARTER_DIR, "openapi-copilot.json"), "utf8")
    );

    const swaggerEntries = Object.entries(swagger.paths).flatMap(([pathKey, pathObj]) =>
      Object.entries(pathObj).map(([method, op]) => ({ pathKey, method, op }))
    );
    const copilotEntries = Object.entries(copilotOpenApi.paths).flatMap(([pathKey, pathObj]) =>
      Object.entries(pathObj).map(([method, op]) => ({ pathKey, method, op }))
    );

    assert.equal(swaggerEntries.length, EXPECTED_OPERATIONS.length);
    assert.equal(copilotEntries.length, EXPECTED_OPERATIONS.length);

    for (const { pathKey, method, op } of swaggerEntries) {
      const canonicalOp = canonicalOpenApi.paths?.[pathKey]?.[method];
      assert.ok(
        canonicalOp,
        `Swagger ${method.toUpperCase()} ${pathKey} does not exist in docs/openapi-v1.yaml`
      );
      assert.equal(
        op.operationId,
        canonicalOp.operationId,
        `Swagger ${method.toUpperCase()} ${pathKey} operationId must strictly match docs/openapi-v1.yaml (${canonicalOp.operationId})`
      );

      const copilotOp = copilotOpenApi.paths?.[pathKey]?.[method];
      assert.ok(
        copilotOp,
        `openapi-copilot.json missing ${method.toUpperCase()} ${pathKey}`
      );
      assert.equal(copilotOp.operationId, canonicalOp.operationId);

      // Verify GET query/path parameter names mirror docs/openapi-v1.yaml exactly
      if (method === "get" && Array.isArray(canonicalOp.parameters)) {
        const canonicalParamNames = canonicalOp.parameters.map((p) => p.name);
        const swaggerParamNames = (op.parameters ?? []).map((p) => p.name);
        const copilotParamNames = (copilotOp.parameters ?? []).map((p) => p.name);
        assert.deepEqual(
          swaggerParamNames,
          canonicalParamNames,
          `Swagger GET ${pathKey} parameters diverged from docs/openapi-v1.yaml`
        );
        assert.deepEqual(
          copilotParamNames,
          canonicalParamNames,
          `openapi-copilot.json GET ${pathKey} parameters diverged from docs/openapi-v1.yaml`
        );
      }
    }

    // Verify 21 canonical HS regimes & 3 procedure levels against docs/openapi-v1.yaml
    assert.deepEqual(
      canonicalOpenApi.components.schemas.HsTariffRegime.enum,
      EXPECTED_21_HS_REGIMES
    );
    assert.deepEqual(
      canonicalOpenApi.components.schemas.ProcedureLevel.enum,
      EXPECTED_PROCEDURE_LEVELS
    );

    // Verify Swagger 2.0 & Copilot OpenAPI 3.0.3 response schema property parity with canonical docs/openapi-v1.yaml
    for (const schemaName of ["EvidenceItem", "ProcedureLegalBasis", "ProcedureDetail"]) {
      const canonicalProps = Object.keys(
        canonicalOpenApi.components.schemas[schemaName].properties
      ).sort();
      const swaggerProps = Object.keys(swagger.definitions[schemaName].properties).sort();
      const copilotProps = Object.keys(
        copilotOpenApi.components.schemas[schemaName].properties
      ).sort();
      assert.deepEqual(
        swaggerProps,
        canonicalProps,
        `Swagger ${schemaName} properties must match canonical docs/openapi-v1.yaml`
      );
      assert.deepEqual(
        copilotProps,
        canonicalProps,
        `openapi-copilot.json ${schemaName} properties must match canonical docs/openapi-v1.yaml`
      );
    }

    // Verify HsTariffRate/HsCodeSummary/HsCodeDetail valid_range is non-null 2-item array matching canonical
    for (const hsSchema of ["HsTariffRate", "HsCodeSummary", "HsCodeDetail"]) {
      const vr = swagger.definitions[hsSchema].properties.valid_range;
      assert.equal(vr["x-nullable"], undefined, `${hsSchema}.valid_range array itself must not be nullable`);
      assert.equal(vr.minItems, 2);
      assert.equal(vr.maxItems, 2);
      assert.equal(vr.items["x-nullable"], true);
    }

    // Verify Swagger 2.0 response nullability markers match canonical nullable fields in docs/openapi-v1.yaml
    assert.equal(swagger.definitions.VerifyCitationResponse.properties.effective_on_date["x-nullable"], true);
    assert.equal(swagger.definitions.CheckEffectivenessResponse.properties.valid_range["x-nullable"], true);
    assert.equal(swagger.definitions.HsCodeDetail.properties.best_preferential_rate["x-nullable"], true);
    assert.equal(swagger.definitions.ProcedureLegalBasis.properties.doc_uri["x-nullable"], true);
    assert.equal(swagger.definitions.ProcedureLegalBasis.properties.effectiveness_status["x-nullable"], true);
    assert.equal(swagger.definitions.ProcedureLegalBasis.properties.drift_severity["x-nullable"], true);
    assert.equal(swagger.definitions.ProcedureLegalBasis.properties.drift_message["x-nullable"], true);
    assert.equal(swagger.definitions.ProcedureSummary.properties.decision_date["x-nullable"], true);
    assert.equal(swagger.definitions.ProcedureDetail.properties.decision_date["x-nullable"], true);
    assert.equal(swagger.definitions.HsCodeSearchResponse.properties.as_of["x-nullable"], true);
  });

  it("maintains strict hygiene (zero retired hosts, hardcoded secrets, tenant_org_id, or obsolete #545 codes) and bilingual disclaimers", () => {
    const files = collectFiles(STARTER_DIR);
    for (const file of files) {
      const content = readFileSync(file, "utf8");
      assert.equal(RETIRED_HOST_RE.test(content), false, `Retired host found in ${file}`);
      assert.equal(HARDCODED_SECRET_RE.test(content), false, `Hardcoded API key found in ${file}`);
      if (file.endsWith(".json")) {
        assert.equal(TENANT_ORG_ID_RE.test(content), false, `tenant_org_id found in ${file}`);
      }
      assert.equal(
        OBSOLETE_PROCEDURE_CODE_RE.test(content),
        false,
        `Obsolete/mismatched procedure code found in ${file}`
      );
    }

    const readmeEn = readFileSync(join(STARTER_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(STARTER_DIR, "README.vi.md"), "utf8");

    assert.ok(readmeEn.includes(EN_DISCLAIMER), "README.md must include canonical EN disclaimer");
    assert.ok(readmeEn.includes(CANONICAL_BASE_URL));
    assert.ok(readmeEn.includes(DVCQG_ORIGIN));
    assert.ok(readmeEn.includes("01/2021/NĐ-CP") && readmeEn.includes("168/2025/NĐ-CP"));
    assert.ok(readmeEn.includes("1.001193") && readmeEn.includes("1.004602"));

    assert.ok(readmeVi.includes(VI_DISCLAIMER), "README.vi.md must include canonical VI disclaimer");
    assert.ok(readmeVi.includes(CANONICAL_BASE_URL));
    assert.ok(readmeVi.includes(DVCQG_ORIGIN));
    assert.ok(readmeVi.includes("01/2021/NĐ-CP") && readmeVi.includes("168/2025/NĐ-CP"));
    assert.ok(readmeVi.includes("1.001193") && readmeVi.includes("1.004602"));
  });

  it("aligns offline fixtures with Issue #545 (Decree 01/2021/NĐ-CP expired -> 168/2025/NĐ-CP from 2025-07-01, 1.001193, 1.004602)", () => {
    assert.equal(OFFLINE_FIXTURES.effectivenessExpiredDecree01.effectiveness_status, "expired");
    assert.equal(
      OFFLINE_FIXTURES.effectivenessExpiredDecree01.modifying_edges[0].source_node_uri,
      "vn/nd/2025/168-nd-cp"
    );
    assert.equal(
      OFFLINE_FIXTURES.effectivenessExpiredDecree01.modifying_edges[0].effective_from,
      "2025-07-01"
    );

    assert.equal(OFFLINE_FIXTURES.procedureBirthRegistration.procedure_code, "1.001193");
    assert.equal(OFFLINE_FIXTURES.procedureBirthRegistration.name, "Đăng ký khai sinh");
    assert.ok(
      OFFLINE_FIXTURES.procedureBirthRegistration.source_url.startsWith(DVCQG_ORIGIN) &&
        OFFLINE_FIXTURES.procedureBirthRegistration.source_url.includes("ma_thu_tuc=1.001193")
    );

    assert.equal(OFFLINE_FIXTURES.procedureIntlTravelLicense.procedure_code, "1.004602");
    assert.equal(
      OFFLINE_FIXTURES.procedureIntlTravelLicense.name,
      "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế"
    );
    assert.ok(
      OFFLINE_FIXTURES.procedureIntlTravelLicense.source_url.startsWith(DVCQG_ORIGIN) &&
        OFFLINE_FIXTURES.procedureIntlTravelLicense.source_url.includes("ma_thu_tuc=1.004602")
    );

    const drifted = evaluateProcedureDriftGate(OFFLINE_FIXTURES.procedureEnterpriseDrifted);
    assert.equal(drifted.approved, false);
    assert.equal(drifted.decision, "HOLD_FOR_LEGAL_REVIEW");
  });
});
