import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { parseSimpleYaml } from "../scripts/build-docs-site.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const N8N_22_DIR = join(REPO_ROOT, "workflows/n8n/mcp-22tools");
const DIFY_DIR = join(REPO_ROOT, "workflows/dify");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const REAL_KEY_RE = /dos_sk_[A-Za-z0-9]{16,}/;
const TENANT_ORG_RE = /\btenant_org_id\b/i;
const OBSOLETE_DVCQG_RE = /\b1\.007410\b|\b1\.004912\b/;

const EXPECTED_PAID_TOOLS = new Set([
  "check_obligations",
  "subscribe_changes",
  "assess_regulatory_impact",
  "check_business_risk",
  "check_invoice_vendor_risk",
]);

const N8N_WORKFLOW_FILES = [
  "hs-fta-customs-co-comparison.workflow.json",
  "tthc-dvcqg-drift-monitor.workflow.json",
  "einvoice-mst-preposting-risk-gate.workflow.json",
  "regulatory-impact-precedents-templates.workflow.json",
];

const DIFY_DSL_FILES = [
  "hs-fta-customs-co-workflow.dsl.yml",
  "tthc-dvcqg-drift-monitor.dsl.yml",
  "einvoice-mst-risk-gate.dsl.yml",
  "regulatory-impact-precedents-templates.dsl.yml",
];

const MCP_ONLY_TAX_SCREENER_TOOLS = new Set([
  "screen_decree_141",
  "screen_decree_441",
  "check_vat_2027",
  "check_pit_bhxh_2026",
]);
const mcpManifest = JSON.parse(readFileSync(join(REPO_ROOT, "mcp/tools.json"), "utf8"));
const CANONICAL_22_TOOLS = mcpManifest.tools
  .map((t) => t.name)
  .filter((name) => !MCP_ONLY_TAX_SCREENER_TOOLS.has(name));

const openApiSpec = parseSimpleYaml(readFileSync(join(REPO_ROOT, "docs/openapi-v1.yaml"), "utf8"));
const CANONICAL_OPENAPI_PATHS = new Set(Object.keys(openApiSpec.paths ?? {}));

async function runN8nCodeNode(jsCode, { inputItem = {}, inputItems = null, env = {}, nodes = {} } = {}) {
  const items = Array.isArray(inputItems) ? inputItems : [inputItem];
  const sandbox = {
    Buffer,
    URL,
    console,
    $env: { ...env },
    $input: {
      first: () => items[0],
      all: () => items,
    },
    $: (nodeName) => ({
      first: () => {
        if (!(nodeName in nodes)) {
          throw new Error(`Node not mocked: ${nodeName}`);
        }
        return { json: nodes[nodeName] };
      },
    }),
  };
  const context = vm.createContext(sandbox);
  const runner = vm.runInContext(`(async function() {\n${jsCode}\n})`, context);
  return runner.call({});
}

function runPythonFunction(pyCode, args) {
  const runner = `
import json, sys
ns = {}
exec(sys.argv[1], ns)
fn = ns["main"]
args = json.loads(sys.argv[2])
print(json.dumps(fn(*args), ensure_ascii=False))
`;
  const res = spawnSync("python3", ["-c", runner, pyCode, JSON.stringify(args)], {
    encoding: "utf8",
  });
  assert.equal(res.status, 0, `Python execution failed: ${res.stderr}`);
  return JSON.parse(res.stdout);
}

function extractDifyPythonCodeByNodeId(rawYaml, nodeId) {
  const escapedId = String(nodeId).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const blocks = rawYaml.split(/\n      - data:\n/);
  for (const block of blocks.slice(1)) {
    if (!new RegExp(`\\n        id:\\s*"?${escapedId}"?(?:\\n|$)`).test(block)) continue;
    const match = block.match(/          code: \|\n([\s\S]*?)\n          code_language: python3/);
    assert.ok(match, `Missing python3 code block for Dify node ${nodeId}`);
    return match[1]
      .split("\n")
      .map((line) => (line.startsWith("            ") ? line.slice(12) : line))
      .join("\n");
  }
  assert.fail(`Dify node ${nodeId} not found in YAML`);
}

function assertCommonHygiene(raw, label) {
  assert.equal(RETIRED_HOST_RE.test(raw), false, `${label} must not reference retired law.dos.ai`);
  assert.equal(REAL_KEY_RE.test(raw), false, `${label} must not contain hardcoded dos_sk_ secrets`);
  assert.equal(TENANT_ORG_RE.test(raw), false, `${label} must never expose client-side tenant_org_id`);
  assert.equal(OBSOLETE_DVCQG_RE.test(raw), false, `${label} must not contain obsolete DVCQG codes`);
  assert.match(raw, /Not legal or tax advice/i, `${label} missing EN non-legal/non-tax disclaimer`);
  assert.match(raw, /Không phải tư vấn pháp lý hoặc thuế/i, `${label} missing VI non-legal/non-tax disclaimer`);
  assert.match(raw, /\bVBHN\b/, `${label} missing VBHN primary-source warning`);
}

function normalizeRestPathFromUrl(urlStr) {
  const cleaned = String(urlStr)
    .replace(/^=/, "")
    .replace(/\{\{[\s\S]*?\}\}/g, (expr) => {
      if (expr.includes("hs_code")) return "{code}";
      if (expr.includes("code_or_slug")) return "{codeOrSlug}";
      if (expr.includes("precedent_slug")) return "{slug}";
      if (expr.includes("template_id")) return "{id}";
      return "{param}";
    });
  const m = cleaned.match(/^https:\/\/api\.dos\.ai\/v1\/law(\/[^?\s]*)/);
  return m ? m[1] : null;
}

function collectDifyOpenApiOpParamKeys(oa) {
  const schemas = oa.components?.schemas ?? {};
  const map = new Map();
  for (const methods of Object.values(oa.paths ?? {})) {
    for (const [method, op] of Object.entries(methods ?? {})) {
      if (!op?.operationId) continue;
      const keys = new Set();
      for (const p of op.parameters ?? []) {
        if (p?.name) keys.add(p.name);
      }
      const ref = op.requestBody?.content?.["application/json"]?.schema?.$ref;
      if (method === "post") {
        assert.ok(ref && ref.startsWith("#/components/schemas/"), `POST ${op.operationId} must reference a typed request schema`);
        const schemaName = ref.replace("#/components/schemas/", "");
        const schemaObj = schemas[schemaName];
        const props = schemaObj?.properties ?? {};
        assert.ok(
          Object.keys(props).length > 0,
          `POST ${op.operationId} schema ${schemaName} must declare typed properties for Dify tool parameters`
        );
        for (const propKey of Object.keys(props)) keys.add(propKey);
      }
      map.set(op.operationId, keys);
    }
  }
  return map;
}

describe("22-Tool MCP 2025-03-26 Parity — n8n & Dify Connectors and OpenAPI", () => {
  it("verifies n8n MCP connector JSON matches all 22 mcp/tools.json tools (17 Free + 5 Paid) and canonical OpenAPI v1 routes", () => {
    const connPath = join(N8N_22_DIR, "dos-law-mcp-22tools-connector.json");
    assert.ok(existsSync(connPath), "Missing workflows/n8n/mcp-22tools/dos-law-mcp-22tools-connector.json");
    const raw = readFileSync(connPath, "utf8");
    assertCommonHygiene(raw, "n8n MCP connector");
    assert.ok(raw.includes("{{$env.DOS_API_KEY}}"), "n8n connector must use {{$env.DOS_API_KEY}} placeholder");

    const conn = JSON.parse(raw);
    assert.equal(conn.mcp.protocolVersion, "2025-03-26");
    assert.equal(conn.mcp.transport, "streamable-http");
    assert.equal(conn.mcp.endpoint, "https://api.dos.ai/mcp/law");
    assert.equal(conn.mcp.headers["MCP-Protocol-Version"], "2025-03-26");
    assert.equal(conn.summary.total_tools, 22);
    assert.equal(conn.summary.free_tools, 17);
    assert.equal(conn.summary.paid_tools, 5);

    const names = conn.tools.map((t) => t.name);
    assert.deepEqual(names, CANONICAL_22_TOOLS, "n8n connector tools must match mcp/tools.json exactly");

    const paid = conn.tools.filter((t) => t.tier === "paid").map((t) => t.name);
    const free = conn.tools.filter((t) => t.tier === "free").map((t) => t.name);
    assert.equal(free.length, 17);
    assert.equal(paid.length, 5);
    assert.deepEqual(new Set(paid), EXPECTED_PAID_TOOLS);

    for (const tool of conn.tools) {
      assert.ok(
        CANONICAL_OPENAPI_PATHS.has(tool.rest_path),
        `n8n connector tool ${tool.name} references non-canonical OpenAPI path ${tool.rest_path}`
      );
    }
  });

  it("verifies Dify MCP connector YAML, typed OpenAPI 22-tool schema, and DSL tool_parameters alignment", () => {
    const mcpYamlPath = join(DIFY_DIR, "dos-law-mcp-22tools-connector.yaml");
    const openApiPath = join(DIFY_DIR, "dos-law-openapi-22tools.yaml");
    assert.ok(existsSync(mcpYamlPath), "Missing workflows/dify/dos-law-mcp-22tools-connector.yaml");
    assert.ok(existsSync(openApiPath), "Missing workflows/dify/dos-law-openapi-22tools.yaml");

    const mcpRaw = readFileSync(mcpYamlPath, "utf8");
    assertCommonHygiene(mcpRaw, "Dify MCP connector YAML");
    assert.ok(mcpRaw.includes("{{#env.DOS_API_KEY#}}"), "Dify MCP connector must use secret env placeholder");
    const mcpConn = parseSimpleYaml(mcpRaw);
    assert.equal(mcpConn.mcp.protocolVersion, "2025-03-26");
    assert.equal(mcpConn.mcp.endpoint, "https://api.dos.ai/mcp/law");
    assert.equal(mcpConn.mcp.headers["MCP-Protocol-Version"], "2025-03-26");
    assert.deepEqual(
      mcpConn.tools.map((t) => t.name),
      CANONICAL_22_TOOLS,
      "Dify MCP connector tools must match mcp/tools.json exactly"
    );
    assert.equal(mcpConn.tools.filter((t) => t.tier === "free").length, 17);
    assert.equal(mcpConn.tools.filter((t) => t.tier === "paid").length, 5);
    for (const tool of mcpConn.tools) {
      assert.ok(
        CANONICAL_OPENAPI_PATHS.has(tool.rest_path),
        `Dify MCP connector tool ${tool.name} references non-canonical path ${tool.rest_path}`
      );
    }

    const oaRaw = readFileSync(openApiPath, "utf8");
    assertCommonHygiene(oaRaw, "Dify OpenAPI 22-tool schema");
    const oa = parseSimpleYaml(oaRaw);
    assert.equal(oa.openapi, "3.0.3");
    assert.equal(oa.servers?.[0]?.url, "https://api.dos.ai/v1/law");

    for (const pathKey of Object.keys(oa.paths ?? {})) {
      assert.ok(
        CANONICAL_OPENAPI_PATHS.has(pathKey),
        `Dify OpenAPI 22-tool path ${pathKey} not found in docs/openapi-v1.yaml`
      );
    }
    const opParamMap = collectDifyOpenApiOpParamKeys(oa);
    for (const toolName of CANONICAL_22_TOOLS) {
      assert.ok(opParamMap.has(toolName), `Dify OpenAPI 22-tool schema missing operationId for MCP tool ${toolName}`);
    }

    // Verify every DSL tool node parameter key exists in the matching OpenAPI operation
    for (const file of DIFY_DSL_FILES) {
      const dsl = parseSimpleYaml(readFileSync(join(DIFY_DIR, file), "utf8"));
      for (const node of dsl.workflow?.graph?.nodes ?? []) {
        if (node.data?.type !== "tool") continue;
        const toolName = node.data.tool_name;
        assert.ok(opParamMap.has(toolName), `${file} node ${node.id} references unknown tool ${toolName}`);
        const allowedKeys = opParamMap.get(toolName);
        for (const paramKey of Object.keys(node.data.tool_parameters ?? {})) {
          assert.ok(
            allowedKeys.has(paramKey),
            `${file} tool ${toolName} parameter '${paramKey}' is not declared in dos-law-openapi-22tools.yaml`
          );
        }
      }
    }
  });
});

describe("n8n 22-Tool MCP Workflow Templates (workflows/n8n/mcp-22tools/)", () => {
  it("validates JSON structure, node connectivity, {{$env.DOS_API_KEY}}, canonical endpoints, and hygiene across all 4 workflows", () => {
    for (const file of N8N_WORKFLOW_FILES) {
      const full = join(N8N_22_DIR, file);
      assert.ok(existsSync(full), `Missing workflows/n8n/mcp-22tools/${file}`);
      const raw = readFileSync(full, "utf8");
      assertCommonHygiene(raw, file);
      assert.ok(raw.includes("{{$env.DOS_API_KEY}}"), `${file} must reference {{$env.DOS_API_KEY}}`);
      assert.ok(raw.includes("2025-03-26"), `${file} must declare MCP-Protocol-Version 2025-03-26`);

      const wf = JSON.parse(raw);
      assert.ok(typeof wf.name === "string" && wf.name.length > 0);
      assert.ok(Array.isArray(wf.nodes) && wf.nodes.length >= 8);

      const nodeNames = new Set(wf.nodes.map((n) => n.name));
      assert.equal(nodeNames.size, wf.nodes.length, `${file} node names must be unique`);
      for (const [src, spec] of Object.entries(wf.connections ?? {})) {
        assert.ok(nodeNames.has(src), `${file} connection source missing: ${src}`);
        for (const branch of spec.main ?? []) {
          for (const edge of branch ?? []) {
            assert.ok(nodeNames.has(edge.node), `${file} connection target missing: ${edge.node}`);
          }
        }
      }

      for (const node of wf.nodes.filter((n) => n.type === "n8n-nodes-base.httpRequest")) {
        const url = node.parameters?.url;
        if (typeof url === "string" && url.includes("api.dos.ai/v1/law")) {
          const restPath = normalizeRestPathFromUrl(url);
          assert.ok(
            restPath && CANONICAL_OPENAPI_PATHS.has(restPath),
            `${file} HTTP node '${node.name}' uses non-canonical REST path: ${restPath} (from ${url})`
          );
        }
      }
    }
  });

  it("executes HS/FTA customs duty & C/O comparison Code nodes (explicit HS, query-only resolution, unresolved fail-closed)", async () => {
    const wf = JSON.parse(readFileSync(join(N8N_22_DIR, "hs-fta-customs-co-comparison.workflow.json"), "utf8"));
    const valNode = wf.nodes.find((n) => n.name === "Validate HS Input & Build MCP/REST Payloads");
    const searchHttpNode = wf.nodes.find((n) => n.name === "REST Search HS Codes (GET /v1/law/hs-codes)");
    const resNode = wf.nodes.find((n) => n.name === "Resolve HS Code From Search Result");
    const cmpNode = wf.nodes.find((n) => n.name === "Compare MFN vs EVFTA/ATIGA/CPTPP/RCEP & C/O");
    assert.equal(searchHttpNode?.parameters?.method, "GET");
    assert.equal(searchHttpNode?.parameters?.url, "https://api.dos.ai/v1/law/hs-codes");

    // 0. Omitted as_of defaults dynamically to today in Asia/Ho_Chi_Minh
    const todayVn = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
    const [omittedDate] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { query: "laptop" } } },
    });
    assert.equal(omittedDate.json.valid_input, true);
    assert.equal(omittedDate.json.as_of, todayVn);
    assert.equal(omittedDate.json.rest_search_query.level, 8);

    // 1. Explicit HS code
    const [valid] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { hs_code: "0901.21.10", as_of: "2026-07-01", cif_value_vnd: 1000000000 } } },
    });
    assert.equal(valid.json.valid_input, true);
    assert.equal(valid.json.hs_code, "09012110");
    assert.deepEqual(Array.from(valid.json.compare_regimes), ["MFN", "EVFTA", "ATIGA", "CPTPP", "RCEP"]);

    const [resolvedExplicit] = await runN8nCodeNode(resNode.parameters.jsCode, {
      nodes: { "Validate HS Input & Build MCP/REST Payloads": valid.json },
      inputItem: { json: { statusCode: 200, body: { result: { structuredContent: { items: [] } } } } },
    });
    assert.equal(resolvedExplicit.json.resolved, true);
    assert.equal(resolvedExplicit.json.hs_code, "09012110");

    // 2. Query-only ("laptop") resolves 84713020 from search result (never defaults to coffee 09012110)
    const [qOnly] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { query: "laptop", as_of: "2026-07-01" } } },
    });
    assert.equal(qOnly.json.valid_input, true);
    assert.equal(qOnly.json.hs_code, null);
    assert.equal(qOnly.json.mode, "search_then_compare");

    const [resolvedLaptop] = await runN8nCodeNode(resNode.parameters.jsCode, {
      nodes: { "Validate HS Input & Build MCP/REST Payloads": qOnly.json },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            result: {
              structuredContent: {
                items: [{ code: "84713020", code_formatted: "8471.30.20", description_vi: "Máy tính xách tay" }],
              },
            },
          },
        },
      },
    });
    assert.equal(resolvedLaptop.json.resolved, true);
    assert.equal(resolvedLaptop.json.hs_code, "84713020");
    assert.equal(resolvedLaptop.json.resolved_from, "search_hs_codes");

    // 3. Query-only with zero matches fails closed (never falls back to 09012110)
    const [unresolved] = await runN8nCodeNode(resNode.parameters.jsCode, {
      nodes: { "Validate HS Input & Build MCP/REST Payloads": qOnly.json },
      inputItem: { json: { statusCode: 200, body: { result: { structuredContent: { items: [] } } } } },
    });
    assert.equal(unresolved.json.resolved, false);
    assert.equal(unresolved.json.error_code, "HS_CODE_NOT_RESOLVED");

    // 3b. Query-only prefers 8-digit candidate over earlier 4-digit hit, exposes alternatives, and handles data fallback
    const [resolvedPref8] = await runN8nCodeNode(resNode.parameters.jsCode, {
      nodes: { "Validate HS Input & Build MCP/REST Payloads": qOnly.json },
      inputItem: {
        json: {
          statusCode: 200,
          data: JSON.stringify({
            items: [
              { code: "8471", description_vi: "Máy xử lý dữ liệu tự động" },
              { code: "84713020", description_vi: "Máy tính xách tay" },
              { code: "84713090", description_vi: "Loại khác" },
            ],
          }),
        },
      },
    });
    assert.equal(resolvedPref8.json.resolved, true);
    assert.equal(resolvedPref8.json.hs_code, "84713020");
    assert.equal(resolvedPref8.json.alternative_candidates.length, 2);

    // 4. Compare MFN vs EVFTA/ATIGA/CPTPP/RCEP
    const [compared] = await runN8nCodeNode(cmpNode.parameters.jsCode, {
      nodes: { "Resolve HS Code From Search Result": resolvedExplicit.json },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            code: "09012110",
            code_formatted: "0901.21.10",
            description_vi: "Cà phê rang",
            as_of: "2026-07-01",
            rates: [
              { regime: "MFN", rate_pct: 30, source_doc_uri: "vn/nd/2023/26-2023-nd-cp" },
              { regime: "EVFTA", rate_pct: 0, co_form: "EUR.1 / REX", source_doc_uri: "vn/nd/2022/116-2022-nd-cp" },
              { regime: "ATIGA", rate_pct: 5, co_form: "Form D", source_doc_uri: "vn/nd/2022/126-2022-nd-cp" },
              { regime: "CPTPP", rate_pct: 0, co_form: "CPTPP Self-Cert", source_doc_uri: "vn/nd/2022/115-2022-nd-cp" },
              { regime: "RCEP", rate_pct: 10, co_form: "Form RCEP", source_doc_uri: "vn/vbhn/2025/01-vbhn-btc" },
            ],
          },
        },
      },
    });
    assert.equal(compared.json.ok, true);
    assert.equal(compared.json.mfn_rate_pct, 30);
    assert.equal(compared.json.best_fta_option.regime, "EVFTA");
    assert.equal(compared.json.best_fta_option.savings_vs_mfn_vnd, 300000000);
    const rcepRow = compared.json.regime_comparison.find((r) => r.regime === "RCEP");
    assert.equal(rcepRow.source_is_vbhn_reference_only, true);

    // 5. Non-FTA regime (EXPORT 0%) must NOT be chosen as best_fta_option or get import duty savings
    const [exportCompare] = await runN8nCodeNode(cmpNode.parameters.jsCode, {
      nodes: {
        "Resolve HS Code From Search Result": {
          ...resolvedExplicit.json,
          compare_regimes: ["MFN", "EXPORT", "VAT", "EVFTA"],
        },
      },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            code: "09012110",
            rates: [
              { regime: "MFN", rate_pct: 15 },
              { regime: "EXPORT", rate_pct: 0 },
              { regime: "VAT", rate_pct: 10 },
              { regime: "EVFTA", rate_pct: 5, co_form: "EUR.1 / REX" },
            ],
          },
        },
      },
    });
    assert.equal(exportCompare.json.ok, true);
    assert.equal(exportCompare.json.best_fta_option.regime, "EVFTA");
    const exportRow = exportCompare.json.regime_comparison.find((r) => r.regime === "EXPORT");
    assert.equal(exportRow.is_fta, false);
    assert.equal(exportRow.savings_vs_mfn_vnd, null);

    // 6. Empty rates fails closed with NO_TARIFF_RATES
    const [emptyRates] = await runN8nCodeNode(cmpNode.parameters.jsCode, {
      nodes: { "Resolve HS Code From Search Result": resolvedExplicit.json },
      inputItem: { json: { statusCode: 200, body: { code: "0901", rates: [] } } },
    });
    assert.equal(emptyRates.json.ok, false);
    assert.equal(emptyRates.json.error_code, "NO_TARIFF_RATES");

    // 7. FTA rate >= MFN rate (e.g. MFN 0% vs EVFTA 5%, ATIGA 0%) must NOT be recommended as best_fta_option
    const [mfnZero] = await runN8nCodeNode(cmpNode.parameters.jsCode, {
      nodes: { "Resolve HS Code From Search Result": resolvedExplicit.json },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            code: "84713020",
            rates: [
              { regime: "MFN", rate_pct: 0 },
              { regime: "EVFTA", rate_pct: 5, co_form: "EUR.1 / REX" },
              { regime: "ATIGA", rate_pct: 0, co_form: "Form D" },
            ],
          },
        },
      },
    });
    assert.equal(mfnZero.json.ok, true);
    assert.equal(mfnZero.json.mfn_rate_pct, 0);
    assert.equal(mfnZero.json.best_fta_option, null);

    // 8. Missing/null MFN rate must NOT recommend any FTA as best_fta_option
    const [mfnMissing] = await runN8nCodeNode(cmpNode.parameters.jsCode, {
      nodes: { "Resolve HS Code From Search Result": resolvedExplicit.json },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            code: "84713020",
            rates: [
              { regime: "MFN", rate_pct: null, rate_text: "Theo hạn ngạch", in_quota_rate_pct: 5, out_quota_rate_pct: 40 },
              { regime: "EVFTA", rate_pct: 5, co_form: "EUR.1 / REX" },
            ],
          },
        },
      },
    });
    assert.equal(mfnMissing.json.ok, true);
    assert.equal(mfnMissing.json.mfn_rate_pct, null);
    assert.equal(mfnMissing.json.best_fta_option, null);
    assert.ok(String(mfnMissing.json.best_fta_note).includes("MFN"));
    const mfnMissingRow = mfnMissing.json.regime_comparison.find((r) => r.regime === "MFN");
    assert.equal(mfnMissingRow.in_quota_rate_pct, 5);
    assert.equal(mfnMissingRow.out_quota_rate_pct, 40);
  });

  it("executes DVCQG TTHC & #545 Drift Monitor Code nodes (2.002043 drift + 1.001193 no false drift)", async () => {
    const wf = JSON.parse(readFileSync(join(N8N_22_DIR, "tthc-dvcqg-drift-monitor.workflow.json"), "utf8"));
    const valNode = wf.nodes.find((n) => n.name === "Validate DVCQG Code & Build TTHC Drift Payloads");
    const selNode = wf.nodes.find((n) => n.name === "Select Linked Legal Basis URI For Effectiveness Check");
    const auditNode = wf.nodes.find((n) => n.name === "Audit #545 Decree 01/2021 -> 168/2025 Drift & DVCQG Provenance");

    for (const code of ["1.001193", "1.004602", "2.002043"]) {
      const [res] = await runN8nCodeNode(valNode.parameters.jsCode, {
        inputItem: { json: { body: { code_or_slug: code, as_of_date: "2026-07-01" } } },
      });
      assert.equal(res.json.valid_input, true);
      assert.ok(res.json.preset_info?.name, `Missing canonical DVCQG preset for ${code}`);
    }

    const [badCode] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { code_or_slug: "../etc/passwd" } } },
    });
    assert.equal(badCode.json.valid_input, false);

    // Missing code_or_slug fails closed with MISSING_PROCEDURE_CODE (never silently defaults to 2.002043)
    const [missingCode] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: {} } },
    });
    assert.equal(missingCode.json.valid_input, false);
    assert.equal(missingCode.json.error_code, "MISSING_PROCEDURE_CODE");

    // Omitted as_of_date resolves dynamically to current Asia/Ho_Chi_Minh date (never stale hardcoded 2026-07-01)
    const todayVn = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
    const [defaultDateCtx] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { code_or_slug: "2.002043" } } },
    });
    assert.equal(defaultDateCtx.json.valid_input, true);
    assert.equal(defaultDateCtx.json.as_of_date, todayVn);

    // 1. 2.002043 with Decree 01/2021/NĐ-CP at 2025-07-01 -> drift alert naming 168/2025/NĐ-CP
    const [ctx2002043] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { code_or_slug: "2.002043", as_of_date: "2025-07-01" } } },
    });
    const proc2002043 = {
      statusCode: 200,
      body: {
        procedure_code: "2.002043",
        name: "Đăng ký thành lập doanh nghiệp",
        as_of_date: "2025-07-01",
        has_drift_alert: false,
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
        legal_bases: [
          { doc_number: "01/2021/NĐ-CP", doc_uri: "vn/nd/2021/01-2021-nd-cp", effectiveness_status: "effective", drift_alert: false },
        ],
      },
    };
    const [sel2002043] = await runN8nCodeNode(selNode.parameters.jsCode, {
      nodes: { "Validate DVCQG Code & Build TTHC Drift Payloads": ctx2002043.json },
      inputItem: { json: proc2002043 },
    });
    assert.equal(sel2002043.json.target_doc_uri, "vn/nd/2021/01-2021-nd-cp");

    const [audited] = await runN8nCodeNode(auditNode.parameters.jsCode, {
      nodes: {
        "Validate DVCQG Code & Build TTHC Drift Payloads": ctx2002043.json,
        "Get DVCQG Procedure (GET /v1/law/procedures/{codeOrSlug})": proc2002043,
        "Select Linked Legal Basis URI For Effectiveness Check": sel2002043.json,
      },
      inputItem: { json: { statusCode: 200, body: { uri: "vn/nd/2021/01-2021-nd-cp", effectiveness_status: "expired" } } },
    });
    assert.equal(audited.json.ok, true);
    assert.equal(audited.json.has_drift_alert, true);
    assert.equal(audited.json.drifted_legal_bases[0].effectiveness_status, "expired");
    assert.equal(audited.json.drifted_legal_bases[0].replacement_doc_number, "168/2025/NĐ-CP");
    assert.equal(audited.json.drifted_legal_bases[0].replacement_effective_date, "2025-07-01");

    // 2. No-drift test for 1.001193 (Đăng ký khai sinh): unrelated expired Decree 01/2021 must NOT cause false drift
    const [ctx1001193] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { code_or_slug: "1.001193", as_of_date: "2026-07-01" } } },
    });
    const proc1001193 = {
      statusCode: 200,
      body: {
        procedure_code: "1.001193",
        name: "Đăng ký khai sinh",
        as_of_date: "2026-07-01",
        has_drift_alert: false,
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
        legal_bases: [
          { doc_number: "60/2014/QH13", doc_uri: "vn/luat/2014/60-2014-qh13", effectiveness_status: "effective", drift_alert: false },
        ],
      },
    };
    const [sel1001193] = await runN8nCodeNode(selNode.parameters.jsCode, {
      nodes: { "Validate DVCQG Code & Build TTHC Drift Payloads": ctx1001193.json },
      inputItem: { json: proc1001193 },
    });
    assert.equal(sel1001193.json.target_doc_uri, "vn/luat/2014/60-2014-qh13");

    const [noDrift] = await runN8nCodeNode(auditNode.parameters.jsCode, {
      nodes: {
        "Validate DVCQG Code & Build TTHC Drift Payloads": ctx1001193.json,
        "Get DVCQG Procedure (GET /v1/law/procedures/{codeOrSlug})": proc1001193,
        "Select Linked Legal Basis URI For Effectiveness Check": sel1001193.json,
      },
      inputItem: { json: { statusCode: 200, body: { uri: "vn/luat/2014/60-2014-qh13", effectiveness_status: "effective" } } },
    });
    assert.equal(noDrift.json.ok, true);
    assert.equal(noDrift.json.effectiveness_verified, true);
    assert.equal(noDrift.json.has_drift_alert, false);
    assert.equal(noDrift.json.drift_count, 0);

    // 3. /effectiveness HTTP 503 fails closed with effectiveness_verified: false + source_errors + alert
    const [eff503] = await runN8nCodeNode(auditNode.parameters.jsCode, {
      nodes: {
        "Validate DVCQG Code & Build TTHC Drift Payloads": ctx1001193.json,
        "Get DVCQG Procedure (GET /v1/law/procedures/{codeOrSlug})": proc1001193,
        "Select Linked Legal Basis URI For Effectiveness Check": sel1001193.json,
      },
      inputItem: { json: { statusCode: 503, body: { error: { code: "SERVICE_UNAVAILABLE" } } } },
    });
    assert.equal(eff503.json.ok, false);
    assert.equal(eff503.json.effectiveness_verified, false);
    assert.equal(eff503.json.has_drift_alert, true);
    assert.equal(eff503.json.source_errors.check_effectiveness.status, 503);

    // 4. Unlinked legal basis (doc_uri: null, effectiveness_status: null) raises unverified alert
    const procNullBasis = {
      statusCode: 200,
      body: {
        procedure_code: "1.004602",
        name: "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
        as_of_date: "2026-07-01",
        has_drift_alert: false,
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
        legal_bases: [{ doc_number: "09/2017/QH14", doc_uri: null, effectiveness_status: null, drift_alert: false }],
      },
    };
    const [selNull] = await runN8nCodeNode(selNode.parameters.jsCode, {
      nodes: { "Validate DVCQG Code & Build TTHC Drift Payloads": ctx1001193.json },
      inputItem: { json: procNullBasis },
    });
    assert.equal(selNull.json.has_target_uri, false);
    const [nullBasisAudit] = await runN8nCodeNode(auditNode.parameters.jsCode, {
      nodes: {
        "Validate DVCQG Code & Build TTHC Drift Payloads": ctx1001193.json,
        "Get DVCQG Procedure (GET /v1/law/procedures/{codeOrSlug})": procNullBasis,
        "Select Linked Legal Basis URI For Effectiveness Check": selNull.json,
      },
      inputItem: { json: selNull.json },
    });
    assert.equal(nullBasisAudit.json.ok, true, "Procedure with unlinked basis should return HTTP 200 data-gap audit, not 502");
    assert.equal(nullBasisAudit.json.effectiveness_verified, false);
    assert.equal(nullBasisAudit.json.has_drift_alert, true);
    assert.equal(nullBasisAudit.json.unverified_legal_bases.length, 1);

    // 5. Explicit unlinked legal_basis_doc_uri (not in procedure legal_bases) fails closed & records mismatch + expired drift
    const [ctxUnlinkedOverride] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: {
        json: {
          body: {
            code_or_slug: "1.001193",
            as_of_date: "2026-07-01",
            legal_basis_doc_uri: "vn/nd/2021/01-2021-nd-cp",
          },
        },
      },
    });
    const [selOverride] = await runN8nCodeNode(selNode.parameters.jsCode, {
      nodes: { "Validate DVCQG Code & Build TTHC Drift Payloads": ctxUnlinkedOverride.json },
      inputItem: { json: proc1001193 },
    });
    assert.equal(selOverride.json.target_doc_uri, "vn/nd/2021/01-2021-nd-cp");
    const [unlinkedAudit] = await runN8nCodeNode(auditNode.parameters.jsCode, {
      nodes: {
        "Validate DVCQG Code & Build TTHC Drift Payloads": ctxUnlinkedOverride.json,
        "Get DVCQG Procedure (GET /v1/law/procedures/{codeOrSlug})": proc1001193,
        "Select Linked Legal Basis URI For Effectiveness Check": selOverride.json,
      },
      inputItem: { json: { statusCode: 200, body: { uri: "vn/nd/2021/01-2021-nd-cp", effectiveness_status: "expired" } } },
    });
    assert.equal(unlinkedAudit.json.ok, false);
    assert.equal(unlinkedAudit.json.effectiveness_verified, false);
    assert.equal(unlinkedAudit.json.has_drift_alert, true);
    assert.equal(unlinkedAudit.json.source_errors.check_effectiveness.code, "TARGET_URI_NOT_IN_PROCEDURE_BASES");
    assert.equal(unlinkedAudit.json.effectiveness_check.in_procedure_bases, false);

    // 6. Multi-basis procedure checks every linked URI and fails closed if coverage < total or source_url is non-DVCQG
    const procMulti = {
      statusCode: 200,
      body: {
        procedure_code: "1.001193",
        name: "Đăng ký khai sinh",
        as_of_date: "2026-07-01",
        has_drift_alert: false,
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
        legal_bases: [
          { doc_number: "60/2014/QH13", doc_uri: "vn/luat/2014/60-2014-qh13", effectiveness_status: "effective", drift_alert: false },
          { doc_number: "123/2015/NĐ-CP", doc_uri: "vn/nd/2015/123-2015-nd-cp", effectiveness_status: "effective", drift_alert: false },
        ],
      },
    };
    const selMulti = await runN8nCodeNode(selNode.parameters.jsCode, {
      nodes: { "Validate DVCQG Code & Build TTHC Drift Payloads": ctx1001193.json },
      inputItem: { json: procMulti },
    });
    assert.equal(selMulti.length, 2, "Must emit one effectiveness check item per linked legal basis");
    const [multiAllChecked] = await runN8nCodeNode(auditNode.parameters.jsCode, {
      nodes: {
        "Validate DVCQG Code & Build TTHC Drift Payloads": ctx1001193.json,
        "Get DVCQG Procedure (GET /v1/law/procedures/{codeOrSlug})": procMulti,
        "Select Linked Legal Basis URI For Effectiveness Check": selMulti[0].json,
      },
      inputItems: [
        { json: { statusCode: 200, body: { uri: "vn/luat/2014/60-2014-qh13", effectiveness_status: "effective" } } },
        { json: { statusCode: 200, body: { uri: "vn/nd/2015/123-2015-nd-cp", effectiveness_status: "effective" } } },
      ],
    });
    assert.equal(multiAllChecked.json.linked_bases_checked, 2);
    assert.equal(multiAllChecked.json.linked_bases_total, 2);
    assert.equal(multiAllChecked.json.effectiveness_verified, true);
    assert.equal(multiAllChecked.json.source_url_verified, true);
    assert.equal(multiAllChecked.json.has_drift_alert, false);

    const [multiPartial] = await runN8nCodeNode(auditNode.parameters.jsCode, {
      nodes: {
        "Validate DVCQG Code & Build TTHC Drift Payloads": ctx1001193.json,
        "Get DVCQG Procedure (GET /v1/law/procedures/{codeOrSlug})": procMulti,
        "Select Linked Legal Basis URI For Effectiveness Check": selMulti[0].json,
      },
      inputItems: [{ json: { statusCode: 200, body: { uri: "vn/luat/2014/60-2014-qh13", effectiveness_status: "effective" } } }],
    });
    assert.equal(multiPartial.json.linked_bases_checked, 1);
    assert.equal(multiPartial.json.linked_bases_total, 2);
    assert.equal(multiPartial.json.effectiveness_verified, false);
    assert.equal(multiPartial.json.has_drift_alert, true);

    // 7. Non-DVCQG source_url sets source_url_verified: false and raises drift alert
    const procBadUrl = {
      statusCode: 200,
      body: { ...proc1001193.body, source_url: "https://evil.example.com/fake-tthc" },
    };
    const [badUrlAudit] = await runN8nCodeNode(auditNode.parameters.jsCode, {
      nodes: {
        "Validate DVCQG Code & Build TTHC Drift Payloads": ctx1001193.json,
        "Get DVCQG Procedure (GET /v1/law/procedures/{codeOrSlug})": procBadUrl,
        "Select Linked Legal Basis URI For Effectiveness Check": sel1001193.json,
      },
      inputItem: { json: { statusCode: 200, body: { uri: "vn/luat/2014/60-2014-qh13", effectiveness_status: "effective" } } },
    });
    assert.equal(badUrlAudit.json.source_url_verified, false);
    assert.equal(badUrlAudit.json.has_drift_alert, true);
    assert.equal(badUrlAudit.json.ok, false);

    // 8. Slack alert node is gated behind IF Has Drift Alert (never directly wired to audit output)
    const auditTargets = wf.connections["Audit #545 Decree 01/2021 -> 168/2025 Drift & DVCQG Provenance"].main[0].map((e) => e.node);
    assert.ok(auditTargets.includes("IF Has Drift Alert"));
    assert.equal(auditTargets.includes("Notify Compliance Slack (Disabled by Default)"), false);
    const slackTargets = wf.connections["IF Has Drift Alert"].main[0].map((e) => e.node);
    assert.ok(slackTargets.includes("Notify Compliance Slack (Disabled by Default)"));

    // 9. Regression: 101/2021/NĐ-CP must NOT falsely match Decree 01/2021/NĐ-CP (#545 anchored boundary)
    const proc101 = {
      statusCode: 200,
      body: {
        procedure_code: "1.001193",
        name: "Đăng ký khai sinh",
        as_of_date: "2026-07-01",
        has_drift_alert: false,
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
        legal_bases: [
          { doc_number: "101/2021/NĐ-CP", doc_uri: "vn/nd/2021/101-2021-nd-cp", effectiveness_status: "effective", drift_alert: false },
        ],
      },
    };
    const [sel101] = await runN8nCodeNode(selNode.parameters.jsCode, {
      nodes: { "Validate DVCQG Code & Build TTHC Drift Payloads": ctx1001193.json },
      inputItem: { json: proc101 },
    });
    const [audit101] = await runN8nCodeNode(auditNode.parameters.jsCode, {
      nodes: {
        "Validate DVCQG Code & Build TTHC Drift Payloads": ctx1001193.json,
        "Get DVCQG Procedure (GET /v1/law/procedures/{codeOrSlug})": proc101,
        "Select Linked Legal Basis URI For Effectiveness Check": sel101.json,
      },
      inputItem: { json: { statusCode: 200, body: { uri: "vn/nd/2021/101-2021-nd-cp", effectiveness_status: "effective" } } },
    });
    assert.equal(audit101.json.has_drift_alert, false);
    assert.equal(audit101.json.drift_count, 0);

    // 10. Procedures with >20 linked legal bases emit all URIs without silent 20-item truncation
    const manyBases = Array.from({ length: 25 }, (_, i) => ({
      doc_number: `${i + 1}/2022/NĐ-CP`,
      doc_uri: `vn/nd/2022/${i + 1}-2022-nd-cp`,
      effectiveness_status: "effective",
      drift_alert: false,
    }));
    const selMany = await runN8nCodeNode(selNode.parameters.jsCode, {
      nodes: { "Validate DVCQG Code & Build TTHC Drift Payloads": ctx1001193.json },
      inputItem: { json: { statusCode: 200, body: { legal_bases: manyBases } } },
    });
    assert.equal(selMany.length, 25);

    // 11. Explicit legal_basis_doc_uri checks the UNION of explicit URI + all linked URIs (never drops other bases)
    const [ctxUnion] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: {
        json: {
          body: {
            code_or_slug: "1.001193",
            as_of_date: "2026-07-01",
            legal_basis_doc_uri: "vn/luat/2014/60-2014-qh13",
          },
        },
      },
    });
    const selUnion = await runN8nCodeNode(selNode.parameters.jsCode, {
      nodes: { "Validate DVCQG Code & Build TTHC Drift Payloads": ctxUnion.json },
      inputItem: { json: procMulti },
    });
    assert.equal(selUnion.length, 2, "Explicit legal_basis_doc_uri must still include all other linked bases");

    // 12. Basis listed effective in procedure but reported expired by /effectiveness is added to drifted_legal_bases (drift_count >= 1)
    const [effOnlyDrift] = await runN8nCodeNode(auditNode.parameters.jsCode, {
      nodes: {
        "Validate DVCQG Code & Build TTHC Drift Payloads": ctx1001193.json,
        "Get DVCQG Procedure (GET /v1/law/procedures/{codeOrSlug})": proc1001193,
        "Select Linked Legal Basis URI For Effectiveness Check": sel1001193.json,
      },
      inputItem: { json: { statusCode: 200, body: { uri: "vn/luat/2014/60-2014-qh13", effectiveness_status: "expired" } } },
    });
    assert.equal(effOnlyDrift.json.has_drift_alert, true);
    assert.equal(effOnlyDrift.json.drift_count, 1);
    assert.equal(effOnlyDrift.json.drifted_legal_bases[0].doc_uri, "vn/luat/2014/60-2014-qh13");

    // 13. Regression (#628): Decree 01/2021/NĐ-CP with null doc_uri & effectiveness_status on >= 2025-07-01
    //     MUST emit BOTH the #545 supersession drift warning AND keep effectiveness_verified: false
    const proc01NullWithLinked = {
      statusCode: 200,
      body: {
        procedure_code: "2.002043",
        name: "Đăng ký thành lập doanh nghiệp",
        as_of_date: "2025-07-01",
        has_drift_alert: false,
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
        legal_bases: [
          { doc_number: "59/2020/QH14", doc_uri: "vn/luat/2020/59-2020-qh14", effectiveness_status: "effective", drift_alert: false },
          { doc_number: "01/2021/NĐ-CP", doc_uri: null, effectiveness_status: null, drift_alert: false },
        ],
      },
    };
    const [sel01Null] = await runN8nCodeNode(selNode.parameters.jsCode, {
      nodes: { "Validate DVCQG Code & Build TTHC Drift Payloads": ctx2002043.json },
      inputItem: { json: proc01NullWithLinked },
    });
    const [audit01Null] = await runN8nCodeNode(auditNode.parameters.jsCode, {
      nodes: {
        "Validate DVCQG Code & Build TTHC Drift Payloads": ctx2002043.json,
        "Get DVCQG Procedure (GET /v1/law/procedures/{codeOrSlug})": proc01NullWithLinked,
        "Select Linked Legal Basis URI For Effectiveness Check": sel01Null.json,
      },
      inputItem: { json: { statusCode: 200, body: { uri: "vn/luat/2020/59-2020-qh14", effectiveness_status: "effective" } } },
    });
    assert.equal(audit01Null.json.has_drift_alert, true);
    assert.equal(audit01Null.json.drift_count, 1);
    assert.equal(audit01Null.json.drifted_legal_bases[0].replacement_doc_number, "168/2025/NĐ-CP");
    assert.equal(audit01Null.json.effectiveness_verified, false);
    assert.equal(audit01Null.json.unverified_legal_bases.length, 1);
    assert.equal(audit01Null.json.unverified_legal_bases[0].doc_number, "01/2021/NĐ-CP");
  });

  it("executes E-Invoice & Supplier MST Pre-Posting Risk Gate Code nodes with strict fail-closed HOLD/WARN/ALLOW", async () => {
    const wf = JSON.parse(readFileSync(join(N8N_22_DIR, "einvoice-mst-preposting-risk-gate.workflow.json"), "utf8"));
    const valNode = wf.nodes.find((n) => n.name === "Validate MST & Law 48/2024 5M VND Threshold");
    const evalNode = wf.nodes.find((n) => n.name === "Evaluate HOLD / WARN / ALLOW Pre-Posting Gate");

    // 0. Missing invoice_date and missing invoice_amount_vnd fail closed with HOLD
    const [missingDate] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { tax_code: "0101234567", invoice_amount_vnd: 5000000 } } },
    });
    assert.equal(missingDate.json.valid_input, false);
    assert.equal(missingDate.json.error_code, "MISSING_INVOICE_DATE");
    assert.equal(missingDate.json.decision, "HOLD");
    assert.equal(missingDate.json.block_payment, true);

    const [missingAmt] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { tax_code: "0101234567", invoice_date: "2026-07-15" } } },
    });
    assert.equal(missingAmt.json.valid_input, false);
    assert.equal(missingAmt.json.error_code, "MISSING_INVOICE_AMOUNT");
    assert.equal(missingAmt.json.decision, "HOLD");
    assert.equal(missingAmt.json.block_payment, true);

    const [ctxWarn] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: {
        json: {
          body: {
            tax_code: "0101234567",
            invoice_date: "2025-07-01",
            invoice_amount_vnd: 5000000,
            cashless_proof_provided: false,
          },
        },
      },
    });
    assert.equal(ctxWarn.json.statutory_threshold_vnd, 5000000);
    assert.equal(ctxWarn.json.cashless_proof_mandatory, true);

    const [ctxClean] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: {
        json: {
          body: {
            tax_code: "0101234567",
            invoice_date: "2026-07-15",
            invoice_amount_vnd: 8000000,
            cashless_proof_provided: true,
          },
        },
      },
    });

    // 1. Missing cashless proof above 5M VND -> WARN
    const [warnRes] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxWarn.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "no_notice_recorded_verify_directly",
            triggering_notices: [],
            applicable_regime: { gate4_approved: true, cashless_threshold_vnd: 5000000 },
            business_risk_summary: {
              overall_status: "no_adverse_record",
              entity_profile: { degraded: false },
              confirmed_signals: [],
            },
          },
        },
      },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            overall_status: "no_adverse_record",
            entity_profile: { degraded: false },
            confirmed_signals: [],
          },
        },
      },
    });
    assert.equal(warnRes.json.decision, "WARN");

    // 2. Fail-closed: status_unverified -> HOLD
    const [unverifiedHold] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxClean.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "no_notice_recorded_verify_directly",
            applicable_regime: { gate4_approved: true },
            business_risk_summary: { overall_status: "status_unverified" },
          },
        },
      },
      inputItem: { json: { statusCode: 200, body: { overall_status: "no_adverse_record" } } },
    });
    assert.equal(unverifiedHold.json.decision, "HOLD");
    assert.equal(unverifiedHold.json.block_payment, true);

    // 3. Fail-closed: applicable_regime: null -> HOLD
    const [nullRegimeHold] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxClean.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "no_notice_recorded_verify_directly",
            applicable_regime: null,
            business_risk_summary: { overall_status: "no_adverse_record" },
          },
        },
      },
      inputItem: { json: { statusCode: 200, body: { overall_status: "no_adverse_record" } } },
    });
    assert.equal(nullRegimeHold.json.decision, "HOLD");
    assert.equal(nullRegimeHold.json.block_payment, true);

    // 4. Fail-closed: unknown verdict -> HOLD
    const [unknownVerdictHold] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxClean.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "unexpected_future_verdict",
            applicable_regime: { gate4_approved: true },
            business_risk_summary: { overall_status: "no_adverse_record" },
          },
        },
      },
      inputItem: { json: { statusCode: 200, body: { overall_status: "no_adverse_record" } } },
    });
    assert.equal(unknownVerdictHold.json.decision, "HOLD");

    // 5. Fail-closed: /risk/lookup fails (503) -> HOLD even if invoice-check was clean
    const [lookupFailHold] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxClean.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "no_notice_recorded_verify_directly",
            applicable_regime: { gate4_approved: true },
            business_risk_summary: { overall_status: "no_adverse_record" },
          },
        },
      },
      inputItem: { json: { statusCode: 503, body: { error: { code: "SERVICE_UNAVAILABLE" } } } },
    });
    assert.equal(lookupFailHold.json.ok, false);
    assert.equal(lookupFailHold.json.decision, "HOLD");
    assert.equal(lookupFailHold.json.block_payment, true);

    // 6. /risk/lookup adverse_bulletin_recorded is NOT dropped when invoice summary is no_adverse_record -> WARN
    const [lookupAdverseWarn] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxClean.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "no_notice_recorded_verify_directly",
            triggering_notices: [],
            applicable_regime: { gate4_approved: true },
            business_risk_summary: {
              overall_status: "no_adverse_record",
              entity_profile: { degraded: false },
              confirmed_signals: [],
            },
          },
        },
      },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            overall_status: "adverse_bulletin_recorded",
            entity_profile: { degraded: false },
            confirmed_signals: [],
          },
        },
      },
    });
    assert.equal(lookupAdverseWarn.json.decision, "WARN");

    // 7. Clean verified ALLOW (and missing entity_profile.degraded fails closed to HOLD)
    const [missingDegradedHold] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxClean.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "no_notice_recorded_verify_directly",
            triggering_notices: [],
            applicable_regime: { gate4_approved: true, cashless_threshold_vnd: 5000000 },
            business_risk_summary: { overall_status: "no_adverse_record", confirmed_signals: [] },
          },
        },
      },
      inputItem: { json: { statusCode: 200, body: { overall_status: "no_adverse_record", confirmed_signals: [] } } },
    });
    assert.equal(missingDegradedHold.json.decision, "HOLD");
    assert.equal(missingDegradedHold.json.block_payment, true);
    assert.deepEqual(Array.from(missingDegradedHold.json.reasons), ["entity_profile_degraded"]);

    const [allowRes] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxClean.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "no_notice_recorded_verify_directly",
            triggering_notices: [],
            applicable_regime: { gate4_approved: true, cashless_threshold_vnd: 5000000 },
            business_risk_summary: {
              overall_status: "no_adverse_record",
              entity_profile: { degraded: false },
              confirmed_signals: [],
            },
          },
        },
      },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            overall_status: "no_adverse_record",
            entity_profile: { degraded: false },
            confirmed_signals: [],
          },
        },
      },
    });
    assert.equal(allowRes.json.decision, "ALLOW");
    assert.equal(allowRes.json.block_payment, false);

    // 8. Split-invoice / omitted same_day_total_vnd safeguards under Law 48/2024/QH15
    const [ctxOmittedSdt] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: {
        json: {
          body: {
            tax_code: "0101234567",
            invoice_date: "2026-07-15",
            invoice_amount_vnd: 4000000,
            cashless_proof_provided: false,
          },
        },
      },
    });
    assert.equal(ctxOmittedSdt.json.valid_input, true);
    assert.equal(ctxOmittedSdt.json.same_day_total_known, false);
    assert.equal("same_day_total_vnd" in ctxOmittedSdt.json.invoice_check_request, false);

    const [omittedSdtWarn] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxOmittedSdt.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "no_notice_recorded_verify_directly",
            triggering_notices: [],
            applicable_regime: {
              gate4_approved: true,
              cashless_threshold_vnd: 5000000,
              cashless_proof_required: "conditional_on_same_day_total",
            },
            business_risk_summary: {
              overall_status: "no_adverse_record",
              entity_profile: { degraded: false },
              confirmed_signals: [],
            },
          },
        },
      },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            overall_status: "no_adverse_record",
            entity_profile: { degraded: false },
            confirmed_signals: [],
          },
        },
      },
    });
    assert.equal(omittedSdtWarn.json.decision, "WARN");

    const [ctxSplitWarn] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: {
        json: {
          body: {
            tax_code: "0101234567",
            invoice_date: "2026-07-15",
            invoice_amount_vnd: 4000000,
            same_day_total_vnd: 8000000,
            cashless_proof_provided: false,
          },
        },
      },
    });
    assert.equal(ctxSplitWarn.json.valid_input, true);
    assert.equal(ctxSplitWarn.json.same_day_total_known, true);
    assert.equal(ctxSplitWarn.json.invoice_check_request.same_day_total_vnd, 8000000);
    assert.equal(ctxSplitWarn.json.cashless_proof_mandatory, true);

    const [badSdt] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: {
        json: {
          body: {
            tax_code: "0101234567",
            invoice_date: "2026-07-15",
            invoice_amount_vnd: 4000000,
            same_day_total_vnd: 3000000,
          },
        },
      },
    });
    assert.equal(badSdt.json.valid_input, false);
    assert.equal(badSdt.json.error_code, "INVALID_SAME_DAY_TOTAL");
    assert.equal(badSdt.json.decision, "HOLD");

    const [ctxConfirmedSmall] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: {
        json: {
          body: {
            tax_code: "0101234567",
            invoice_date: "2026-07-15",
            invoice_amount_vnd: 4000000,
            same_day_total_vnd: 4000000,
            cashless_proof_provided: false,
          },
        },
      },
    });
    const [confirmedSmallAllow] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxConfirmedSmall.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "no_notice_recorded_verify_directly",
            triggering_notices: [],
            applicable_regime: {
              gate4_approved: true,
              cashless_threshold_vnd: 5000000,
              cashless_proof_required: "recommended",
            },
            business_risk_summary: {
              overall_status: "no_adverse_record",
              entity_profile: { degraded: false },
              confirmed_signals: [],
            },
          },
        },
      },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            overall_status: "no_adverse_record",
            entity_profile: { degraded: false },
            confirmed_signals: [],
          },
        },
      },
    });
    assert.equal(confirmedSmallAllow.json.decision, "ALLOW");

    // 9. Pre-2025-07-01 invoice uses pre_2025_07_01_vat_regime suffix (never cites Law 48/2024/QH15 before effective date)
    const [ctxPre2025] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: {
        json: {
          body: {
            tax_code: "0101234567",
            invoice_date: "2025-06-15",
            invoice_amount_vnd: 25000000,
            same_day_total_vnd: 25000000,
            cashless_proof_provided: false,
          },
        },
      },
    });
    const [pre2025Warn] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxPre2025.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "no_notice_recorded_verify_directly",
            triggering_notices: [],
            applicable_regime: { gate4_approved: true, cashless_threshold_vnd: 20000000, cashless_proof_required: "mandatory" },
            business_risk_summary: {
              overall_status: "no_adverse_record",
              entity_profile: { degraded: false },
              confirmed_signals: [],
            },
          },
        },
      },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            overall_status: "no_adverse_record",
            entity_profile: { degraded: false },
            confirmed_signals: [],
          },
        },
      },
    });
    assert.equal(pre2025Warn.json.decision, "WARN");
    assert.ok(pre2025Warn.json.reasons.includes("cashless_proof_required_gte_20000000_vnd_pre_2025_07_01_vat_regime"));
    assert.equal(pre2025Warn.json.reasons.some((r) => r.includes("law_48_2024_qh15")), false);

    // 10. Fail-closed HOLD on nested business_risk_summary.entity_profile.degraded, adverse triggering_notices, and active confirmed_signals (exempting tax_invoice_suspension_lifted)
    const [degradedHold] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxClean.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "no_notice_recorded_verify_directly",
            triggering_notices: [],
            applicable_regime: { gate4_approved: true },
            business_risk_summary: {
              overall_status: "no_adverse_record",
              entity_profile: { degraded: true },
              confirmed_signals: [],
            },
          },
        },
      },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            overall_status: "no_adverse_record",
            entity_profile: { degraded: false },
            confirmed_signals: [],
          },
        },
      },
    });
    assert.equal(degradedHold.json.decision, "HOLD");
    assert.equal(degradedHold.json.block_payment, true);
    assert.deepEqual(Array.from(degradedHold.json.reasons), ["entity_profile_degraded"]);

    const [nestedSignalHold] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxClean.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "no_notice_recorded_verify_directly",
            triggering_notices: [],
            applicable_regime: { gate4_approved: true },
            business_risk_summary: {
              overall_status: "no_adverse_record",
              entity_profile: { degraded: false },
              confirmed_signals: [{ notice_type: "tax_abandoned_address", is_active: true }],
            },
          },
        },
      },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            overall_status: "no_adverse_record",
            entity_profile: { degraded: false },
            confirmed_signals: [],
          },
        },
      },
    });
    assert.equal(nestedSignalHold.json.decision, "HOLD");
    assert.deepEqual(Array.from(nestedSignalHold.json.reasons), ["active_confirmed_signals_present"]);

    // 11. issued_before_notice returns WARN (ALLOW_WITH_DOSSIER) even when current-state /risk/lookup has subsequent active adverse notice
    const [preNoticeWarn] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxClean.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "issued_before_notice",
            earliest_subsequent_adverse_notice_date: "2026-08-01",
            explanatory_dossier_checklist: [{ code: "CONTRACT", label: "Hợp đồng kinh tế" }],
            triggering_notices: [],
            applicable_regime: { gate4_approved: true },
            business_risk_summary: {
              overall_status: "tax_status_abnormal",
              entity_profile: { degraded: false },
              confirmed_signals: [{ notice_type: "tax_abandoned_address", is_active: true }],
            },
          },
        },
      },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            overall_status: "tax_status_abnormal",
            entity_profile: { degraded: false },
            confirmed_signals: [{ notice_type: "tax_abandoned_address", is_active: true }],
          },
        },
      },
    });
    assert.equal(preNoticeWarn.json.decision, "WARN");
    assert.equal(preNoticeWarn.json.block_payment, false);
    assert.equal(preNoticeWarn.json.earliest_subsequent_adverse_notice_date, "2026-08-01");
    assert.equal(preNoticeWarn.json.explanatory_dossier_checklist.length, 1);

    // 11b. issued_before_notice STILL fails closed (HOLD) if /risk/lookup returns status_unverified or not_found
    const [preNoticeUnverifiedHold] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxClean.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "issued_before_notice",
            triggering_notices: [],
            applicable_regime: { gate4_approved: true },
            business_risk_summary: { overall_status: "tax_status_abnormal" },
          },
        },
      },
      inputItem: { json: { statusCode: 200, body: { overall_status: "status_unverified" } } },
    });
    assert.equal(preNoticeUnverifiedHold.json.decision, "HOLD");
    assert.equal(preNoticeUnverifiedHold.json.block_payment, true);

    // 12. upcoming_notices raises WARN (never clean ALLOW)
    const [upcomingWarn] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxClean.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "no_notice_recorded_verify_directly",
            triggering_notices: [],
            applicable_regime: { gate4_approved: true },
            business_risk_summary: {
              overall_status: "no_adverse_record",
              entity_profile: { degraded: false },
              confirmed_signals: [],
              upcoming_notices: [{ notice_type: "tax_invoice_suspension" }],
            },
          },
        },
      },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            overall_status: "no_adverse_record",
            entity_profile: { degraded: false },
            confirmed_signals: [],
          },
        },
      },
    });
    assert.equal(upcomingWarn.json.decision, "WARN");
    assert.ok(upcomingWarn.json.reasons.includes("upcoming_notices_present"));

    // 13. Isolated triggering_notices & confirmed_signals HOLD vs ALLOW control (#628)
    const [triggeringControlAllow] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxClean.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "no_notice_recorded_verify_directly",
            applicable_regime: { gate4_approved: true },
            business_risk_summary: {
              overall_status: "no_adverse_record",
              entity_profile: { degraded: false },
              confirmed_signals: [],
            },
            triggering_notices: [],
          },
        },
      },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            overall_status: "no_adverse_record",
            entity_profile: { degraded: false },
            confirmed_signals: [],
          },
        },
      },
    });
    assert.equal(triggeringControlAllow.json.decision, "ALLOW");

    const [triggeringHold] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxClean.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "no_notice_recorded_verify_directly",
            applicable_regime: { gate4_approved: true },
            business_risk_summary: {
              overall_status: "no_adverse_record",
              entity_profile: { degraded: false },
              confirmed_signals: [],
            },
            triggering_notices: [{ notice_type: "tax_invoice_suspension" }],
          },
        },
      },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            overall_status: "no_adverse_record",
            entity_profile: { degraded: false },
            confirmed_signals: [],
          },
        },
      },
    });
    assert.equal(triggeringHold.json.decision, "HOLD");
    assert.deepEqual(Array.from(triggeringHold.json.reasons), ["adverse_triggering_notices_present"]);

    const [activeSignalHold] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxClean.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "no_notice_recorded_verify_directly",
            applicable_regime: { gate4_approved: true },
            triggering_notices: [],
            business_risk_summary: {
              overall_status: "no_adverse_record",
              entity_profile: { degraded: false },
              confirmed_signals: [],
            },
          },
        },
      },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            overall_status: "no_adverse_record",
            entity_profile: { degraded: false },
            confirmed_signals: [{ notice_type: "tax_abandoned_address", is_active: true }],
          },
        },
      },
    });
    assert.equal(activeSignalHold.json.decision, "HOLD");
    assert.deepEqual(Array.from(activeSignalHold.json.reasons), ["active_confirmed_signals_present"]);

    // 14. Regression (#628): missing or non-array triggering_notices / confirmed_signals fail closed to HOLD
    for (const badCase of [
      {
        label: "missing triggering_notices",
        invExtra: {},
        invSummarySignals: [],
        bizSignals: [],
        expectedReason: "missing_or_malformed_triggering_notices",
      },
      {
        label: "non-array triggering_notices",
        invExtra: { triggering_notices: "none" },
        invSummarySignals: [],
        bizSignals: [],
        expectedReason: "missing_or_malformed_triggering_notices",
      },
      {
        label: "missing invoice confirmed_signals",
        invExtra: { triggering_notices: [] },
        invSummarySignals: undefined,
        bizSignals: [],
        expectedReason: "missing_or_malformed_invoice_confirmed_signals",
      },
      {
        label: "non-array lookup confirmed_signals",
        invExtra: { triggering_notices: [] },
        invSummarySignals: [],
        bizSignals: { invalid: true },
        expectedReason: "missing_or_malformed_lookup_confirmed_signals",
      },
    ]) {
      const invSummaryObj = {
        overall_status: "no_adverse_record",
        entity_profile: { degraded: false },
        ...(badCase.invSummarySignals !== undefined ? { confirmed_signals: badCase.invSummarySignals } : {}),
      };
      const bizBodyObj = {
        overall_status: "no_adverse_record",
        entity_profile: { degraded: false },
        ...(badCase.bizSignals !== undefined ? { confirmed_signals: badCase.bizSignals } : {}),
      };
      const [badCollRes] = await runN8nCodeNode(evalNode.parameters.jsCode, {
        nodes: {
          "Validate MST & Law 48/2024 5M VND Threshold": ctxClean.json,
          "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
            statusCode: 200,
            body: {
              temporal_verdict: "no_notice_recorded_verify_directly",
              applicable_regime: { gate4_approved: true },
              business_risk_summary: invSummaryObj,
              ...badCase.invExtra,
            },
          },
        },
        inputItem: { json: { statusCode: 200, body: bizBodyObj } },
      });
      assert.equal(badCollRes.json.decision, "HOLD", `Expected HOLD for ${badCase.label}`);
      assert.equal(badCollRes.json.block_payment, true);
      assert.ok(
        badCollRes.json.reasons.includes(badCase.expectedReason),
        `Expected reason ${badCase.expectedReason} for ${badCase.label}, got ${JSON.stringify(badCollRes.json.reasons)}`
      );
    }

    const [liftedNoticeAllow] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxClean.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "no_notice_recorded_verify_directly",
            applicable_regime: { gate4_approved: true },
            business_risk_summary: {
              overall_status: "no_adverse_record",
              entity_profile: { degraded: false },
              confirmed_signals: [],
            },
            triggering_notices: [{ notice_type: "tax_invoice_suspension_lifted" }],
          },
        },
      },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            overall_status: "no_adverse_record",
            entity_profile: { degraded: false },
            confirmed_signals: [{ notice_type: "tax_invoice_suspension_lifted", is_active: true }],
          },
        },
      },
    });
    assert.equal(liftedNoticeAllow.json.decision, "ALLOW");
  });

  it("executes Regulatory Impact, Precedents & Templates Code nodes (22-tool parity, VBHN separation, upstream failure handling)", async () => {
    const wf = JSON.parse(readFileSync(join(N8N_22_DIR, "regulatory-impact-precedents-templates.workflow.json"), "utf8"));
    const prepNode = wf.nodes.find((n) => n.name === "Prepare Allowlisted Impact, Precedent & Template Payloads");
    const tplDetailHttpNode = wf.nodes.find((n) => n.name === "Get Legal Template Detail (GET /v1/law/templates/{id})");
    const aggNode = wf.nodes.find((n) => n.name === "Aggregate Impact, Verified Precedents & Templates (VBHN Separated)");
    const respNode = wf.nodes.find((n) => n.name === "Respond Impact & Research Bundle");
    assert.ok(String(respNode?.parameters?.options?.responseCode).includes("$json.ok"));
    assert.equal(tplDetailHttpNode?.parameters?.sendQuery, true);
    assert.ok(String(tplDetailHttpNode?.parameters?.jsonQuery).includes("as_of_date"));

    // Missing doc_uri, missing date range, and unsupported mcp_tool fail closed with HTTP 400
    const [missingDoc] = await runN8nCodeNode(prepNode.parameters.jsCode, {
      inputItem: { json: { body: { date_a: "2025-05-01", date_b: "2025-07-01" } } },
    });
    assert.equal(missingDoc.json.valid_input, false);
    assert.equal(missingDoc.json.error_code, "MISSING_DOC_URI");

    const [missingDates] = await runN8nCodeNode(prepNode.parameters.jsCode, {
      inputItem: { json: { body: { doc_uri: "vn/nd/2020/123-2020-nd-cp" } } },
    });
    assert.equal(missingDates.json.valid_input, false);
    assert.equal(missingDates.json.error_code, "MISSING_DATE_RANGE");

    const [badMcpTool] = await runN8nCodeNode(prepNode.parameters.jsCode, {
      inputItem: {
        json: {
          body: {
            doc_uri: "vn/nd/2020/123-2020-nd-cp",
            date_a: "2025-05-01",
            date_b: "2025-07-01",
            mcp_tool: "search_laws",
          },
        },
      },
    });
    assert.equal(badMcpTool.json.valid_input, false);
    assert.equal(badMcpTool.json.error_code, "UNSUPPORTED_MCP_TOOL");

    const [badEntity] = await runN8nCodeNode(prepNode.parameters.jsCode, {
      inputItem: {
        json: {
          body: {
            doc_uri: "vn/nd/2020/123-2020-nd-cp",
            date_a: "2025-05-01",
            date_b: "2025-07-01",
            entity_type: "invalid_type",
          },
        },
      },
    });
    assert.equal(badEntity.json.valid_input, false);
    assert.equal(badEntity.json.error_code, "INVALID_ENTITY_TYPE");

    // Malformed precedent_slug and template_id are rejected instead of silently defaulting
    const [badSlug] = await runN8nCodeNode(prepNode.parameters.jsCode, {
      inputItem: {
        json: {
          body: {
            doc_uri: "vn/nd/2020/123-2020-nd-cp",
            date_a: "2025-05-01",
            date_b: "2025-07-01",
            precedent_slug: "../etc/passwd",
          },
        },
      },
    });
    assert.equal(badSlug.json.valid_input, false);
    assert.equal(badSlug.json.error_code, "INVALID_PRECEDENT_SLUG");

    const [badTpl] = await runN8nCodeNode(prepNode.parameters.jsCode, {
      inputItem: {
        json: {
          body: {
            doc_uri: "vn/nd/2020/123-2020-nd-cp",
            date_a: "2025-05-01",
            date_b: "2025-07-01",
            template_id: "evil:../../secret",
          },
        },
      },
    });
    assert.equal(badTpl.json.valid_input, false);
    assert.equal(badTpl.json.error_code, "INVALID_TEMPLATE_ID");

    // Omitted precedent_slug & template_id skip unrelated defaults (has_precedent_slug: false, has_template_id: false)
    const [prepOmitted] = await runN8nCodeNode(prepNode.parameters.jsCode, {
      inputItem: {
        json: {
          body: {
            doc_uri: "vn/nd/2020/123-2020-nd-cp",
            date_a: "2025-05-01",
            date_b: "2025-07-01",
            entity_type: "sme",
          },
        },
      },
    });
    assert.equal(prepOmitted.json.valid_input, true);
    assert.equal(prepOmitted.json.has_precedent_slug, false);
    assert.equal(prepOmitted.json.precedent_slug, null);
    assert.equal(prepOmitted.json.has_template_id, false);
    assert.equal(prepOmitted.json.template_id, null);

    const [prep] = await runN8nCodeNode(prepNode.parameters.jsCode, {
      inputItem: {
        json: {
          body: {
            doc_uri: "vn/nd/2020/123-2020-nd-cp",
            date_a: "2025-05-01",
            date_b: "2025-07-01",
            entity_type: "sme",
            precedent_slug: "an-le-so-08-2016-al",
            template_id: "curated:hdld-xac-dinh-thoi-han",
            extra_untrusted_field: "should-be-dropped",
          },
        },
      },
    });
    assert.equal(prep.json.valid_input, true);
    assert.equal(prep.json.has_precedent_slug, true);
    assert.equal(prep.json.has_template_id, true);
    assert.deepEqual(Array.from(prep.json.supported_mcp_tools), CANONICAL_22_TOOLS);
    assert.equal("extra_untrusted_field" in prep.json.impact_request, false);

    // 1. Happy path with partial error on get_precedent surfaced in source_errors
    const [agg] = await runN8nCodeNode(aggNode.parameters.jsCode, {
      nodes: {
        "Prepare Allowlisted Impact, Precedent & Template Payloads": prep.json,
        "Assess Regulatory Impact (POST /v1/law/compliance/impact)": {
          statusCode: 200,
          body: {
            impact_level: "high",
            impact_basis: "mapped_obligations",
            added_obligations: [{ rule_code: "EINVOICE_POS_2025", title: "Hóa đơn máy tính tiền" }],
            modified_obligations: [{ rule_code: "VAT_CASHLESS", title: "Ngưỡng 5M VND" }],
            removed_obligations: [{ rule_code: "OLD_RULE", title: "Bãi bỏ" }],
            action_items: ["Cập nhật mẫu hóa đơn"],
            transition_notes: ["Áp dụng lộ trình chuyển tiếp từ 2025-06-01"],
            warnings: ["Kiểm tra chuyển tiếp"],
            diff_summary: {
              operative_amending_acts: [
                { doc_uri: "vn/nd/2025/70-2025-nd-cp", doc_number: "70/2025/NĐ-CP" },
                { doc_uri: "vn/vbhn/2025/01-vbhn-btc", doc_number: "01/VBHN-BTC" },
              ],
            },
          },
        },
        "Search Precedents (GET /v1/law/case-law)": {
          statusCode: 200,
          body: {
            items: [
              { slug: "an-le-so-08-2016-al", source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/08" },
              { slug: "fake", source_url: "https://evil.example.com/fake" },
            ],
          },
        },
        "Get Precedent Detail (GET /v1/law/case-law/{slug})": { statusCode: 503, body: { error: { code: "SERVICE_UNAVAILABLE" } } },
        "Search Legal Templates (GET /v1/law/templates)": {
          statusCode: 200,
          body: {
            items: [{ id: "curated:hdld-xac-dinh-thoi-han", title: "Hợp đồng lao động", form_code: "HDLD-01", domain: "labor" }],
          },
        },
      },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            id: "curated:hdld-xac-dinh-thoi-han",
            title: "Hợp đồng lao động",
            preview_text: "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM...",
            as_of_date: "2025-07-01",
          },
        },
      },
    });
    assert.equal(agg.json.ok, true);
    assert.equal(agg.json.target_uri, "vn/nd/2020/123-2020-nd-cp");
    assert.equal(agg.json.date_a, "2025-05-01");
    assert.equal(agg.json.date_b, "2025-07-01");
    assert.equal(agg.json.added_obligations.length, 1);
    assert.equal(agg.json.modified_obligations.length, 1);
    assert.equal(agg.json.removed_obligations.length, 1);
    assert.equal(agg.json.action_items.length, 1);
    assert.equal(agg.json.transition_notes.length, 1);
    assert.equal(agg.json.warnings.length, 1);
    assert.equal(agg.json.operative_amending_acts.length, 1);
    assert.equal(agg.json.vbhn_reference_only_docs.length, 1);
    assert.equal(agg.json.verified_precedents.length, 1);
    assert.equal(agg.json.rejected_non_canonical_precedents, 1);
    assert.equal(agg.json.source_errors.get_precedent.status, 503);
    assert.equal(agg.json.matched_templates.length, 1);
    assert.equal(agg.json.template_detail.preview_text, "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM...");
    assert.equal(agg.json.human_review_required, true);

    // 1b. Precedent detail returns allowlisted CaseLawPrecedentDetail fields when canonical and rejects spoofed source_url
    const [aggCanonicalPrec] = await runN8nCodeNode(aggNode.parameters.jsCode, {
      nodes: {
        "Prepare Allowlisted Impact, Precedent & Template Payloads": prep.json,
        "Assess Regulatory Impact (POST /v1/law/compliance/impact)": { statusCode: 200, body: { impact_level: "low", diff_summary: {} } },
        "Search Precedents (GET /v1/law/case-law)": { statusCode: 200, body: { items: [] } },
        "Get Precedent Detail (GET /v1/law/case-law/{slug})": {
          statusCode: 200,
          body: {
            slug: "an-le-so-08-2016-al",
            precedent_number: "Án lệ số 08/2016/AL",
            title: "Về xác định lãi suất",
            legal_issue: "Xác định lãi suất quá hạn trong hợp đồng tín dụng",
            situation_summary: "Khách hàng vay không trả nợ đúng hạn",
            legal_solution: "Tiếp tục tính lãi theo mức thỏa thuận trong hợp đồng tín dụng",
            source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/08",
          },
        },
        "Search Legal Templates (GET /v1/law/templates)": { statusCode: 200, body: { items: [] } },
      },
      inputItem: { json: { statusCode: 200, body: { id: "curated:hdld-xac-dinh-thoi-han" } } },
    });
    assert.equal(aggCanonicalPrec.json.precedent_detail.legal_issue, "Xác định lãi suất quá hạn trong hợp đồng tín dụng");
    assert.ok(aggCanonicalPrec.json.precedent_detail.legal_solution.includes("hợp đồng tín dụng"));

    const [aggSpoofPrec] = await runN8nCodeNode(aggNode.parameters.jsCode, {
      nodes: {
        "Prepare Allowlisted Impact, Precedent & Template Payloads": prep.json,
        "Assess Regulatory Impact (POST /v1/law/compliance/impact)": { statusCode: 200, body: { impact_level: "low", diff_summary: {} } },
        "Search Precedents (GET /v1/law/case-law)": { statusCode: 200, body: { items: [] } },
        "Get Precedent Detail (GET /v1/law/case-law/{slug})": {
          statusCode: 200,
          body: { slug: "spoof", source_url: "https://evil.example.com/spoof" },
        },
        "Search Legal Templates (GET /v1/law/templates)": { statusCode: 200, body: { items: [] } },
      },
      inputItem: { json: { statusCode: 200, body: { id: "curated:hdld-xac-dinh-thoi-han" } } },
    });
    assert.equal(aggSpoofPrec.json.precedent_detail, null);
    assert.equal(aggSpoofPrec.json.source_errors.get_precedent_provenance.code, "NON_CANONICAL_PRECEDENT_SOURCE_URL");

    // 1c. Singular amending_doc_uri/amending_doc_number fallback & consolidated_source_doc_number-only VBHN preserved
    const [aggSingular] = await runN8nCodeNode(aggNode.parameters.jsCode, {
      nodes: {
        "Prepare Allowlisted Impact, Precedent & Template Payloads": prepOmitted.json,
        "Assess Regulatory Impact (POST /v1/law/compliance/impact)": {
          statusCode: 200,
          body: {
            impact_level: "medium",
            diff_summary: {
              amending_doc_uri: "vn/nd/2025/70-2025-nd-cp",
              amending_doc_number: "70/2025/NĐ-CP",
              consolidated_source_doc_number: "01/VBHN-BTC",
            },
          },
        },
        "Search Precedents (GET /v1/law/case-law)": { statusCode: 200, body: { items: [] } },
        "Search Legal Templates (GET /v1/law/templates)": { statusCode: 200, body: { items: [] } },
      },
      inputItem: { json: { statusCode: 200, body: { items: [] } } },
    });
    assert.equal(aggSingular.json.operative_amending_acts.length, 1);
    assert.equal(aggSingular.json.operative_amending_acts[0].doc_number, "70/2025/NĐ-CP");
    assert.equal(aggSingular.json.vbhn_reference_only_docs.length, 1);
    assert.equal(aggSingular.json.vbhn_reference_only_docs[0].doc_number, "01/VBHN-BTC");
    assert.equal(aggSingular.json.precedent_detail, null);
    assert.equal(aggSingular.json.template_detail, null);
    assert.equal(Object.keys(aggSingular.json.source_errors).length, 0);
    assert.deepEqual(Array.from(aggSingular.json.mcp_tools_used), [
      "assess_regulatory_impact",
      "search_precedents",
      "search_templates",
    ]);

    // 2. Upstream failure on impact API (HTTP 402) fails closed with ok: false and upstream_status: 402
    const [impactFail] = await runN8nCodeNode(aggNode.parameters.jsCode, {
      nodes: {
        "Prepare Allowlisted Impact, Precedent & Template Payloads": prep.json,
        "Assess Regulatory Impact (POST /v1/law/compliance/impact)": {
          statusCode: 402,
          body: { error: { code: "PAYMENT_REQUIRED" } },
        },
        "Search Precedents (GET /v1/law/case-law)": { statusCode: 200, body: { items: [] } },
        "Get Precedent Detail (GET /v1/law/case-law/{slug})": { statusCode: 200, body: { slug: "an-le-so-08-2016-al" } },
        "Search Legal Templates (GET /v1/law/templates)": { statusCode: 200, body: { items: [] } },
      },
      inputItem: { json: { statusCode: 200, body: { id: "curated:hdld-xac-dinh-thoi-han" } } },
    });
    assert.equal(impactFail.json.ok, false);
    assert.equal(impactFail.json.upstream_status, 402);
    assert.equal(impactFail.json.source_errors.assess_regulatory_impact.status, 402);
  });
});

describe("Dify 22-Tool MCP DSL Workflows (workflows/dify/*.dsl.yml)", () => {
  it("parses all 4 new Dify DSL YAML workflows cleanly, checks graph integrity, secret env vars, invalid-input wiring, and hygiene", () => {
    for (const file of DIFY_DSL_FILES) {
      const full = join(DIFY_DIR, file);
      assert.ok(existsSync(full), `Missing workflows/dify/${file}`);
      const raw = readFileSync(full, "utf8");
      assertCommonHygiene(raw, file);
      assert.ok(raw.includes("https://api.dos.ai/mcp/law"), `${file} missing MCP endpoint`);
      assert.ok(raw.includes("2025-03-26"), `${file} missing MCP protocol version 2025-03-26`);
      assert.ok(raw.includes("ApiToolProvider.id"), `${file} must document rebinding placeholder provider_id to persisted ApiToolProvider.id`);

      const dsl = parseSimpleYaml(raw);
      assert.equal(dsl.kind, "app");
      const envVars = dsl.workflow?.environment_variables ?? [];
      const apiKeyVar = envVars.find((v) => v.name === "DOS_API_KEY");
      assert.ok(apiKeyVar, `${file} must declare DOS_API_KEY environment variable`);
      assert.equal(apiKeyVar.value_type, "secret", `${file} DOS_API_KEY must have value_type: secret`);
      assert.equal(apiKeyVar.value, "", `${file} DOS_API_KEY default value must be empty string`);

      const nodes = dsl.workflow?.graph?.nodes ?? [];
      const edges = dsl.workflow?.graph?.edges ?? [];
      assert.ok(nodes.length >= 6, `${file} must have >= 6 nodes`);
      const nodeIds = new Set(nodes.map((n) => String(n.id)));
      assert.equal(nodeIds.size, nodes.length, `${file} node IDs must be unique`);
      for (const edge of edges) {
        assert.ok(nodeIds.has(String(edge.source)), `${file} missing edge source ${edge.source}`);
        assert.ok(nodeIds.has(String(edge.target)), `${file} missing edge target ${edge.target}`);
      }

      // Every tool node across ALL 4 Dify DSLs must define error_strategy (fail-branch with edge OR default-value)
      for (const node of nodes) {
        if (node.data?.type !== "tool") continue;
        const strat = node.data.error_strategy;
        assert.ok(
          strat === "fail-branch" || strat === "default-value",
          `${file} tool node ${node.id} (${node.data.tool_name}) must declare error_strategy: fail-branch or default-value`
        );
        if (strat === "fail-branch") {
          const failEdge = edges.find(
            (e) => String(e.source) === String(node.id) && String(e.sourceHandle) === "fail-branch"
          );
          assert.ok(failEdge, `${file} tool node ${node.id} with error_strategy: fail-branch must have a fail-branch edge`);
        } else {
          assert.ok(
            Array.isArray(node.data.default_value) && node.data.default_value.length > 0,
            `${file} tool node ${node.id} with error_strategy: default-value must declare default_value`
          );
        }
      }
    }

    // Verify einvoice-mst-risk-gate invalid-input branch routes to dedicated End node selecting from 1738000001002
    const riskDsl = parseSimpleYaml(readFileSync(join(DIFY_DIR, "einvoice-mst-risk-gate.dsl.yml"), "utf8"));
    const invalidEdge = riskDsl.workflow.graph.edges.find(
      (e) => String(e.source) === "1738000001003" && String(e.sourceHandle) === "false"
    );
    assert.equal(String(invalidEdge?.target), "1738000001011");
    const invalidEnd = riskDsl.workflow.graph.nodes.find((n) => String(n.id) === "1738000001011");
    for (const out of invalidEnd.data.outputs) {
      assert.equal(String(out.value_selector[0]), "1738000001002", "Invalid input End node must read from 1738000001002");
    }
    // Verify einvoice-mst-risk-gate Start invoice_date & invoice_amount_vnd have no prefilled defaults
    const riskStartVars = riskDsl.workflow.graph.nodes.find((n) => String(n.id) === "1738000001001").data.variables;
    assert.equal(riskStartVars.find((v) => v.variable === "invoice_date").default, undefined);
    assert.equal(riskStartVars.find((v) => v.variable === "invoice_amount_vnd").default, undefined);
    // Verify all 3 risk tool nodes declare error_strategy: fail-branch wired to fail-closed HOLD node 1738000001014 -> 1738000001015
    for (const toolId of ["1738000001004", "1738000001013", "1738000001005"]) {
      const toolNode = riskDsl.workflow.graph.nodes.find((n) => String(n.id) === toolId);
      assert.equal(toolNode?.data?.error_strategy, "fail-branch", `Risk tool node ${toolId} must declare error_strategy: fail-branch`);
      const failEdge = riskDsl.workflow.graph.edges.find(
        (e) => String(e.source) === toolId && String(e.sourceHandle) === "fail-branch"
      );
      assert.equal(String(failEdge?.target), "1738000001014", `Risk tool node ${toolId} fail-branch must route to 1738000001014`);
    }
    const failEndEdge = riskDsl.workflow.graph.edges.find(
      (e) => String(e.source) === "1738000001014" && String(e.target) === "1738000001015"
    );
    assert.ok(failEndEdge, "Fail-branch HOLD code node 1738000001014 must connect to End node 1738000001015");

    // Verify hs-fta-customs-co-workflow Start hs_code & as_of have no hardcoded defaults, search fail-branch goes to 1736000001009, invalid input goes to 1736000001013
    const hsDsl = parseSimpleYaml(readFileSync(join(DIFY_DIR, "hs-fta-customs-co-workflow.dsl.yml"), "utf8"));
    const hsStartVars = hsDsl.workflow.graph.nodes.find((n) => String(n.id) === "1736000001001").data.variables;
    assert.equal(hsStartVars.find((v) => v.variable === "hs_code").default, undefined, "hs_code Start field must not default to 09012110");
    assert.equal(hsStartVars.find((v) => v.variable === "as_of").default, undefined, "HS as_of Start field must default dynamically to today in Asia/Ho_Chi_Minh");
    const hsSearchFailEdge = hsDsl.workflow.graph.edges.find(
      (e) => String(e.source) === "1736000001003" && String(e.sourceHandle) === "fail-branch"
    );
    assert.equal(String(hsSearchFailEdge?.target), "1736000001009");
    const hsInvalidEdge = hsDsl.workflow.graph.edges.find(
      (e) => String(e.source) === "1736000001008" && String(e.sourceHandle) === "false"
    );
    assert.equal(String(hsInvalidEdge?.target), "1736000001013");
    const hsTariffFailEdge = hsDsl.workflow.graph.edges.find(
      (e) => String(e.source) === "1736000001004" && String(e.sourceHandle) === "fail-branch"
    );
    assert.equal(String(hsTariffFailEdge?.target), "1736000001014");

    // Verify tthc-dvcqg-drift-monitor Start procedure_code & as_of_date have no stale hardcoded defaults and uses an Iteration node for check_effectiveness
    const tthcDsl = parseSimpleYaml(readFileSync(join(DIFY_DIR, "tthc-dvcqg-drift-monitor.dsl.yml"), "utf8"));
    const tthcStartVars = tthcDsl.workflow.graph.nodes.find((n) => String(n.id) === "1737000001001").data.variables;
    assert.equal(tthcStartVars.find((v) => v.variable === "procedure_code").default, undefined, "TTHC procedure_code Start field must not default to 2.002043");
    assert.equal(tthcStartVars.find((v) => v.variable === "as_of_date").default, undefined, "TTHC as_of_date Start field must default dynamically to today in Asia/Ho_Chi_Minh");
    const tthcIterNode = tthcDsl.workflow.graph.nodes.find((n) => String(n.id) === "1737000001013");
    assert.equal(tthcIterNode?.data?.type, "iteration", "Dify TTHC monitor must check all linked bases via an Iteration node");
    const tthcSelectNode = tthcDsl.workflow.graph.nodes.find((n) => String(n.id) === "1737000001009");
    assert.equal(tthcSelectNode?.data?.error_strategy, "fail-branch", "1737000001009 must fail-branch on >30 bases array limit");

    // Verify regulatory-impact Start doc_uri, date_a, date_b have NO hardcoded Decree 123/2020 defaults & invalid-input routes to 1739000001014
    const impDsl = parseSimpleYaml(readFileSync(join(DIFY_DIR, "regulatory-impact-precedents-templates.dsl.yml"), "utf8"));
    const impStartVars = impDsl.workflow.graph.nodes.find((n) => String(n.id) === "1739000001001").data.variables;
    for (const key of ["doc_uri", "date_a", "date_b"]) {
      assert.equal(impStartVars.find((v) => v.variable === key).default, undefined, `Impact Start ${key} must not have a silent default`);
    }
    const impInvalidEdge = impDsl.workflow.graph.edges.find(
      (e) => String(e.source) === "1739000001011" && String(e.sourceHandle) === "false"
    );
    assert.equal(String(impInvalidEdge?.target), "1739000001014");
  });

  it("executes embedded Python3 Code nodes across all 4 Dify DSL templates including edge & fail-closed cases", () => {
    // 1. HS/FTA: prefers query HS code 84713020, rejects invalid explicit hs_code, resolves query-only from search
    const hsRaw = readFileSync(join(DIFY_DIR, "hs-fta-customs-co-workflow.dsl.yml"), "utf8");
    const hsNormCode = extractDifyPythonCodeByNodeId(hsRaw, "1736000001002");
    const hsResolveCode = extractDifyPythonCodeByNodeId(hsRaw, "1736000001009");
    const hsCompareCode = extractDifyPythonCodeByNodeId(hsRaw, "1736000001005");

    const laptopNorm = runPythonFunction(hsNormCode, [
      "Tra cứu mã HS 84713020 máy tính xách tay và ưu đãi thuế nhập khẩu FTA",
      "",
      "2026-07-01",
      "1000000000",
    ]);
    assert.equal(laptopNorm.valid_input, true);
    assert.equal(laptopNorm.hs_code, "84713020");

    // Explicit hs_code field takes precedence over numbers in chat query (e.g., 500000 USD)
    const explicitPrecedence = runPythonFunction(hsNormCode, [
      "laptop trị giá 500000 USD",
      "84713020",
      "",
      "1000000000",
    ]);
    const todayVnHs = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
    assert.equal(explicitPrecedence.valid_input, true);
    assert.equal(explicitPrecedence.hs_code, "84713020");
    assert.equal(explicitPrecedence.as_of, todayVnHs);

    // Unlabeled 6-digit currency amount in chat query is NOT treated as an HS code
    const unlabeledNumber = runPythonFunction(hsNormCode, [
      "laptop trị giá 500000 USD",
      "",
      "",
      "1000000000",
    ]);
    assert.equal(unlabeledNumber.valid_input, true);
    assert.equal(unlabeledNumber.hs_code, "");
    assert.equal(unlabeledNumber.as_of, todayVnHs);

    // Shipped suggested question verbatim extracts BOTH HS code and as_of date from sys.query
    const hsSuggested = runPythonFunction(hsNormCode, [
      "So sánh thuế suất MFN, EVFTA, ATIGA, CPTPP, RCEP và mẫu C/O cho mã HS 09012110 tại ngày 2026-07-01",
      "",
      "",
      "1000000000",
    ]);
    assert.equal(hsSuggested.valid_input, true);
    assert.equal(hsSuggested.hs_code, "09012110");
    assert.equal(hsSuggested.as_of, "2026-07-01");

    // Conflicting date between Start as_of and query date is refused
    const hsConflictDate = runPythonFunction(hsNormCode, [
      "So sánh thuế suất mã HS 09012110 tại ngày 2026-07-01",
      "",
      "2025-01-01",
      "1000000000",
    ]);
    assert.equal(hsConflictDate.valid_input, false);

    // Unlabeled decimal price (1500.50) and dotted date (2026.07.01) are NOT treated as HS codes
    const hsPriceAndDate = runPythonFunction(hsNormCode, [
      "laptop giá 1500.50 USD ngày 2026.07.01",
      "",
      "",
      "1000000000",
    ]);
    assert.equal(hsPriceAndDate.valid_input, true);
    assert.equal(hsPriceAndDate.hs_code, "");
    assert.equal(hsPriceAndDate.as_of, "2026-07-01");

    // Vietnamese date dd/mm/yyyy parsed to ISO; invalid dd/mm/yyyy refused; HS 2022 edition not misread as HS code; HS conflict refused
    const hsVnDate = runPythonFunction(hsNormCode, ["mã HS 09012110 tại ngày 30/06/2025", "", "", "1000000000"]);
    assert.equal(hsVnDate.valid_input, true);
    assert.equal(hsVnDate.hs_code, "09012110");
    assert.equal(hsVnDate.as_of, "2025-06-30");

    const hsBadVnDate = runPythonFunction(hsNormCode, ["mã HS 09012110 tại ngày 31/02/2025", "", "", "1000000000"]);
    assert.equal(hsBadVnDate.valid_input, false);

    const hsEdition2022 = runPythonFunction(hsNormCode, ["biểu thuế HS 2022 cho laptop", "", "", "1000000000"]);
    assert.equal(hsEdition2022.valid_input, true);
    assert.equal(hsEdition2022.hs_code, "");

    const hsConflictCode = runPythonFunction(hsNormCode, ["thuế mã HS 84713020", "09012110", "", "1000000000"]);
    assert.equal(hsConflictCode.valid_input, false);

    // Chapter 19/20 dotted HS codes (1905.90.90, 1901.10.20) are NOT mistaken for YYYY.MM.DD dates, and multi-HS queries are refused
    const hsCh19 = runPythonFunction(hsNormCode, ["mã HS 1905.90.90", "", "", "1000000000"]);
    assert.equal(hsCh19.valid_input, true);
    assert.equal(hsCh19.hs_code, "19059090");

    const hsCh19WithDate = runPythonFunction(hsNormCode, ["mã HS 1901.10.20 tại ngày 2026-07-01", "", "", "1000000000"]);
    assert.equal(hsCh19WithDate.valid_input, true);
    assert.equal(hsCh19WithDate.hs_code, "19011020");
    assert.equal(hsCh19WithDate.as_of, "2026-07-01");

    const hsMultiCode = runPythonFunction(hsNormCode, ["so sánh mã HS 84713020 và mã HS 09012110", "", "", "1000000000"]);
    assert.equal(hsMultiCode.valid_input, false);

    // Chained multi-code ("mã HS 84713020 và 09012110"), filler ("mã HS là 84713020"), and malformed dotted ("mã HS 8471.3020")
    const hsChainedMulti = runPythonFunction(hsNormCode, ["mã HS 84713020 và 09012110", "", "", "1000000000"]);
    assert.equal(hsChainedMulti.valid_input, false);

    const hsFillerLa = runPythonFunction(hsNormCode, ["mã HS là 84713020", "", "", "1000000000"]);
    assert.equal(hsFillerLa.valid_input, true);
    assert.equal(hsFillerLa.hs_code, "84713020");

    const hsMalformedDot = runPythonFunction(hsNormCode, ["mã HS 8471.3020", "", "", "1000000000"]);
    assert.equal(hsMalformedDot.valid_input, false);

    // Dates or currency amounts following a comma after an HS code are NOT mistaken for a second HS code
    const hsCommaDate = runPythonFunction(hsNormCode, ["mã HS 09012110, 2026-07-01", "", "", "1000000000"]);
    assert.equal(hsCommaDate.valid_input, true);
    assert.equal(hsCommaDate.hs_code, "09012110");
    assert.equal(hsCommaDate.as_of, "2026-07-01");

    const hsCommaCurrency = runPythonFunction(hsNormCode, ["mã HS 84713020, 500000 USD", "", "", "1000000000"]);
    assert.equal(hsCommaCurrency.valid_input, true);
    assert.equal(hsCommaCurrency.hs_code, "84713020");

    // Trailing sentence periods, quantity after comma, connectors (với/hoặc/slash), and ambiguous YYYY.MM.DD without date cue
    const hsTrailingDot = runPythonFunction(hsNormCode, ["So sánh thuế mã HS 09012110.", "", "", "1000000000"]);
    assert.equal(hsTrailingDot.valid_input, true);
    assert.equal(hsTrailingDot.hs_code, "09012110");

    const hsDottedTrailingDot = runPythonFunction(hsNormCode, ["mã HS 0901.21.10.", "", "", "1000000000"]);
    assert.equal(hsDottedTrailingDot.valid_input, true);
    assert.equal(hsDottedTrailingDot.hs_code, "09012110");

    const hsConflictTrailingDot = runPythonFunction(hsNormCode, ["mã HS 09012110.", "84713020", "", "1000000000"]);
    assert.equal(hsConflictTrailingDot.valid_input, false);

    const hsChainTrailingDot = runPythonFunction(hsNormCode, ["mã HS 84713020 và 09012110.", "", "", "1000000000"]);
    assert.equal(hsChainTrailingDot.valid_input, false);

    const hsChainVoi = runPythonFunction(hsNormCode, ["so sánh mã HS 84713020 với 09012110", "", "", "1000000000"]);
    assert.equal(hsChainVoi.valid_input, false);

    const hsChainSlash = runPythonFunction(hsNormCode, ["mã HS 84713020 / 09012110", "", "", "1000000000"]);
    assert.equal(hsChainSlash.valid_input, false);

    const hsQuantityAfterComma = runPythonFunction(hsNormCode, ["mã HS 84713020, 1000 chiếc", "", "", "1000000000"]);
    assert.equal(hsQuantityAfterComma.valid_input, true);
    assert.equal(hsQuantityAfterComma.hs_code, "84713020");

    const hsAmbiguousDottedDate = runPythonFunction(hsNormCode, ["thuế nhập khẩu 2008.11.10", "", "", "1000000000"]);
    assert.equal(hsAmbiguousDottedDate.valid_input, false);

    // Wrong undotted digit lengths after label (5/7/9 digits) are refused; 6- & 8-digit VNĐ / quantity units are NOT mistaken for HS codes
    for (const badLen of ["mã HS 12345", "thuế máy tính xách tay mã HS 8471302", "mã HS 123456789"]) {
      const r = runPythonFunction(hsNormCode, [badLen, "", "", "1000000000"]);
      assert.equal(r.valid_input, false, `Expected refusal for malformed labeled HS: ${badLen}`);
    }
    const hsVnd8 = runPythonFunction(hsNormCode, ["mã HS 84713020, 50000000 VNĐ", "", "", "1000000000"]);
    assert.equal(hsVnd8.valid_input, true);
    assert.equal(hsVnd8.hs_code, "84713020");
    const hsQty6 = runPythonFunction(hsNormCode, ["mã HS 84713020, 100000 chiếc", "", "", "1000000000"]);
    assert.equal(hsQty6.valid_input, true);
    assert.equal(hsQty6.hs_code, "84713020");

    const badHsNorm = runPythonFunction(hsNormCode, ["", "ABC-999", "2026-07-01", "1000000000"]);
    assert.equal(badHsNorm.valid_input, false);

    // Invalid CIF value is rejected (never silently replaced with 1B VND), and LLM prompt surfaces CIF
    const badCifNeg = runPythonFunction(hsNormCode, ["", "84713020", "2026-07-01", "-500"]);
    assert.equal(badCifNeg.valid_input, false);
    const badCifText = runPythonFunction(hsNormCode, ["", "84713020", "2026-07-01", "not-a-number"]);
    assert.equal(badCifText.valid_input, false);
    assert.ok(hsRaw.includes("1736000001002.cif_value_vnd"), "HS/FTA LLM prompt must surface CIF value used");

    const unresolvedSearch = runPythonFunction(hsResolveCode, ["", JSON.stringify({ items: [] })]);
    assert.equal(unresolvedSearch.resolved, false);
    assert.equal(unresolvedSearch.upstream_error, false);

    const searchUpstreamFail = runPythonFunction(hsResolveCode, ["", ""]);
    assert.equal(searchUpstreamFail.resolved, false);
    assert.equal(searchUpstreamFail.upstream_error, true);

    // Dify fail-branch passes None for the failed tool's text output
    const searchUpstreamNone = runPythonFunction(hsResolveCode, ["", null]);
    assert.equal(searchUpstreamNone.resolved, false);
    assert.equal(searchUpstreamNone.upstream_error, true);

    const tariffUpstreamNone = runPythonFunction(hsCompareCode, [null, 1000000000]);
    assert.equal(tariffUpstreamNone.ok, false);
    assert.ok(tariffUpstreamNone.comparison_markdown.includes("Lỗi API get_hs_tariff"));

    const pref8Dify = runPythonFunction(hsResolveCode, [
      "",
      JSON.stringify({
        items: [
          { code: "8471", description_vi: "Máy xử lý dữ liệu" },
          { code: "84713020", description_vi: "Máy tính xách tay" },
        ],
      }),
    ]);
    assert.equal(pref8Dify.resolved, true);
    assert.equal(pref8Dify.resolved_hs_code, "84713020");
    assert.ok(pref8Dify.alternative_candidates_text.includes("8471"));

    const hsOut = runPythonFunction(hsCompareCode, [
      JSON.stringify({
        rates: [
          { regime: "MFN", rate_pct: 20 },
          { regime: "EVFTA", rate_pct: 0, co_form: "EUR.1 / REX" },
          { regime: "ATIGA", rate_pct: 5, co_form: "Form D" },
          { regime: "CPTPP", rate_pct: 0, co_form: "CPTPP" },
          { regime: "RCEP", rate_pct: 10, co_form: "Form RCEP" },
        ],
      }),
      1000000000,
    ]);
    assert.equal(hsOut.ok, true);
    assert.ok(hsOut.best_fta.startsWith("EVFTA"));

    // FTA >= MFN (e.g. MFN 0% vs EVFTA 5%, ATIGA 0%) must NOT recommend an FTA
    const hsMfnZero = runPythonFunction(hsCompareCode, [
      JSON.stringify({
        rates: [
          { regime: "MFN", rate_pct: 0 },
          { regime: "EVFTA", rate_pct: 5, co_form: "EUR.1 / REX" },
          { regime: "ATIGA", rate_pct: 0, co_form: "Form D" },
        ],
      }),
      1000000000,
    ]);
    assert.equal(hsMfnZero.ok, true);
    assert.equal(hsMfnZero.best_fta, "");

    // Missing/null MFN rate must NOT recommend an FTA as best_fta, and null rate_pct renders rate_text + quota rates
    const hsMfnNull = runPythonFunction(hsCompareCode, [
      JSON.stringify({
        rates: [
          { regime: "MFN", rate_pct: null, rate_text: "Theo hạn ngạch", in_quota_rate_pct: 5, out_quota_rate_pct: 40 },
          { regime: "EVFTA", rate_pct: 5, co_form: "EUR.1 / REX" },
        ],
      }),
      1000000000,
    ]);
    assert.equal(hsMfnNull.ok, true);
    assert.equal(hsMfnNull.best_fta, "");
    assert.ok(hsMfnNull.best_fta_note.includes("MFN"));
    assert.ok(hsMfnNull.comparison_markdown.includes("Theo hạn ngạch"));
    assert.ok(hsMfnNull.comparison_markdown.includes("trong hạn ngạch 5%"));
    assert.ok(hsMfnNull.comparison_markdown.includes("ngoài hạn ngạch 40%"));

    // 2. TTHC #545 drift monitor (2.002043 drift, 1.001193 no drift, amended severity, expired check_effectiveness, invalid date)
    const tthcRaw = readFileSync(join(DIFY_DIR, "tthc-dvcqg-drift-monitor.dsl.yml"), "utf8");
    const tthcValCode = extractDifyPythonCodeByNodeId(tthcRaw, "1737000001002");
    const tthcSelectCode = extractDifyPythonCodeByNodeId(tthcRaw, "1737000001009");
    const tthcAuditCode = extractDifyPythonCodeByNodeId(tthcRaw, "1737000001006");

    const badTthcDate = runPythonFunction(tthcValCode, ["", "2.002043", "2026-13-45"]);
    assert.equal(badTthcDate.valid_input, false);

    const todayVn = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
    const defaultTthcDate = runPythonFunction(tthcValCode, ["", "2.002043", ""]);
    assert.equal(defaultTthcDate.valid_input, true);
    assert.equal(defaultTthcDate.as_of_date, todayVn);

    // Shipped suggested question verbatim extracts BOTH 2.002043 and 2026-07-01 from sys.query
    const tthcSuggested = runPythonFunction(tthcValCode, [
      "Kiểm toán drift căn cứ pháp lý TTHC 2.002043 (Đăng ký doanh nghiệp) tại ngày 2026-07-01",
      "2.002043",
      "",
    ]);
    assert.equal(tthcSuggested.valid_input, true);
    assert.equal(tthcSuggested.code_or_slug, "2.002043");
    assert.equal(tthcSuggested.as_of_date, "2026-07-01");

    // Multi-code query, missing-code query, and conflicting date query are refused explicitly; Vietnamese dd/mm/yyyy & multi-segment DVCQG code work
    const tthcNoCode = runPythonFunction(tthcValCode, ["Kiểm tra thủ tục đăng ký khai sinh", "", ""]);
    assert.equal(tthcNoCode.valid_input, false);
    const tthcVnDate = runPythonFunction(tthcValCode, ["TTHC 2.002043 tại ngày 30/06/2025", "", ""]);
    assert.equal(tthcVnDate.valid_input, true);
    assert.equal(tthcVnDate.as_of_date, "2025-06-30");
    const tthcBadVnDate = runPythonFunction(tthcValCode, ["TTHC 2.002043 tại ngày 31/02/2025", "", ""]);
    assert.equal(tthcBadVnDate.valid_input, false);
    const tthcMultiSeg = runPythonFunction(tthcValCode, ["Kiểm tra TTHC 1.001193.000.00.00.H01 tại ngày 2026-07-01", "", ""]);
    assert.equal(tthcMultiSeg.valid_input, true);
    assert.equal(tthcMultiSeg.code_or_slug, "1.001193.000.00.00.H01");
    const tthcMultiCode = runPythonFunction(tthcValCode, ["Kiểm tra 1.001193 và 1.004602", "", ""]);
    assert.equal(tthcMultiCode.valid_input, false);
    const tthcConflictDate = runPythonFunction(tthcValCode, ["TTHC 2.002043 tại ngày 2025-05-01", "", "2026-07-01"]);
    assert.equal(tthcConflictDate.valid_input, false);

    const selBirth = runPythonFunction(tthcSelectCode, [
      JSON.stringify({ legal_bases: [{ doc_number: "60/2014/QH13", doc_uri: "vn/luat/2014/60-2014-qh13" }] }),
    ]);
    assert.equal(selBirth.has_target_uri, true);
    assert.equal(selBirth.target_doc_uri, "vn/luat/2014/60-2014-qh13");

    const tthcOut = runPythonFunction(tthcAuditCode, [
      JSON.stringify({
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
        legal_bases: [{ doc_number: "01/2021/NĐ-CP", doc_uri: "vn/nd/2021/01-2021-nd-cp", effectiveness_status: "effective", drift_alert: false }],
      }),
      JSON.stringify({ uri: "vn/nd/2021/01-2021-nd-cp", effectiveness_status: "expired" }),
      "2025-07-01",
    ]);
    assert.equal(tthcOut.has_drift_alert, true);
    assert.ok(tthcOut.drift_summary.includes("168/2025/NĐ-CP"));

    const tthcNoDrift = runPythonFunction(tthcAuditCode, [
      JSON.stringify({
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
        has_drift_alert: false,
        legal_bases: [{ doc_number: "60/2014/QH13", doc_uri: "vn/luat/2014/60-2014-qh13", effectiveness_status: "effective", drift_alert: false }],
      }),
      JSON.stringify({ uri: "vn/luat/2014/60-2014-qh13", effectiveness_status: "effective" }),
      "2026-07-01",
    ]);
    assert.equal(tthcNoDrift.has_drift_alert, false);
    assert.equal(tthcNoDrift.effectiveness_verified, true);

    const tthcAmended = runPythonFunction(tthcAuditCode, [
      JSON.stringify({
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
        legal_bases: [{ doc_number: "09/2017/QH14", doc_uri: "vn/luat/2017/09-2017-qh14", effectiveness_status: "amended", drift_alert: true, drift_severity: "amended" }],
      }),
      JSON.stringify({ uri: "vn/luat/2017/09-2017-qh14", effectiveness_status: "amended" }),
      "2026-07-01",
    ]);
    assert.equal(tthcAmended.has_drift_alert, true);
    assert.ok(tthcAmended.drift_summary.includes("[amended]"));

    const tthcNullBasis = runPythonFunction(tthcAuditCode, [
      JSON.stringify({
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
        legal_bases: [{ doc_number: "09/2017/QH14", doc_uri: null, effectiveness_status: null, drift_alert: false }],
      }),
      "",
      "2026-07-01",
    ]);
    assert.equal(tthcNullBasis.has_drift_alert, true);
    assert.equal(tthcNullBasis.effectiveness_verified, false);

    // Empty raw_eff_json when procedure has linked URIs must fail closed (effectiveness_verified: false)
    const tthcMissingEff = runPythonFunction(tthcAuditCode, [
      JSON.stringify({
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
        has_drift_alert: false,
        legal_bases: [{ doc_number: "60/2014/QH13", doc_uri: "vn/luat/2014/60-2014-qh13", effectiveness_status: "effective", drift_alert: false }],
      }),
      "",
      "2026-07-01",
    ]);
    assert.equal(tthcMissingEff.effectiveness_verified, false);
    assert.equal(tthcMissingEff.has_drift_alert, true);

    // Mismatched checked_uri (not in proc_uris) must fail closed (effectiveness_verified: false)
    const tthcMismatchedEff = runPythonFunction(tthcAuditCode, [
      JSON.stringify({
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
        has_drift_alert: false,
        legal_bases: [{ doc_number: "60/2014/QH13", doc_uri: "vn/luat/2014/60-2014-qh13", effectiveness_status: "effective", drift_alert: false }],
      }),
      JSON.stringify({ uri: "vn/nd/2021/01-2021-nd-cp", effectiveness_status: "expired" }),
      "2026-07-01",
    ]);
    assert.equal(tthcMismatchedEff.effectiveness_verified, false);
    assert.equal(tthcMismatchedEff.has_drift_alert, true);

    // Multi-basis clean procedure: Iteration checks all 2/2 linked legal bases -> effectiveness_verified: true, has_drift_alert: false
    const selMultiDify = runPythonFunction(tthcSelectCode, [
      JSON.stringify({
        legal_bases: [
          { doc_number: "60/2014/QH13", doc_uri: "vn/luat/2014/60-2014-qh13" },
          { doc_number: "123/2015/NĐ-CP", doc_uri: "vn/nd/2015/123-2015-nd-cp" },
        ],
      }),
    ]);
    assert.deepEqual(selMultiDify.target_doc_uris, ["vn/luat/2014/60-2014-qh13", "vn/nd/2015/123-2015-nd-cp"]);

    const tthcMultiCleanDify = runPythonFunction(tthcAuditCode, [
      JSON.stringify({
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
        has_drift_alert: false,
        legal_bases: [
          { doc_number: "60/2014/QH13", doc_uri: "vn/luat/2014/60-2014-qh13", effectiveness_status: "effective", drift_alert: false },
          { doc_number: "123/2015/NĐ-CP", doc_uri: "vn/nd/2015/123-2015-nd-cp", effectiveness_status: "effective", drift_alert: false },
        ],
      }),
      [
        JSON.stringify({ uri: "vn/luat/2014/60-2014-qh13", effectiveness_status: "effective" }),
        JSON.stringify({ uri: "vn/nd/2015/123-2015-nd-cp", effectiveness_status: "effective" }),
      ],
      "2026-07-01",
    ]);
    assert.equal(tthcMultiCleanDify.linked_bases_checked, 2);
    assert.equal(tthcMultiCleanDify.linked_bases_total, 2);
    assert.equal(tthcMultiCleanDify.effectiveness_verified, true);
    assert.equal(tthcMultiCleanDify.has_drift_alert, false);

    // Regression: 101/2021/NĐ-CP must NOT falsely match Decree 01/2021/NĐ-CP (#545 anchored boundary)
    const tthc101Dify = runPythonFunction(tthcAuditCode, [
      JSON.stringify({
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
        has_drift_alert: false,
        legal_bases: [
          { doc_number: "101/2021/NĐ-CP", doc_uri: "vn/nd/2021/101-2021-nd-cp", effectiveness_status: "effective", drift_alert: false },
        ],
      }),
      [JSON.stringify({ uri: "vn/nd/2021/101-2021-nd-cp", effectiveness_status: "effective" })],
      "2026-07-01",
    ]);
    assert.equal(tthc101Dify.has_drift_alert, false);
    assert.equal(tthc101Dify.effectiveness_verified, true);

    // Partial coverage (only 1 of 2 linked legal bases returned from Iteration) must set effectiveness_verified: false
    const tthcPartialDify = runPythonFunction(tthcAuditCode, [
      JSON.stringify({
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
        has_drift_alert: false,
        legal_bases: [
          { doc_number: "60/2014/QH13", doc_uri: "vn/luat/2014/60-2014-qh13", effectiveness_status: "effective", drift_alert: false },
          { doc_number: "123/2015/NĐ-CP", doc_uri: "vn/nd/2015/123-2015-nd-cp", effectiveness_status: "effective", drift_alert: false },
        ],
      }),
      [JSON.stringify({ uri: "vn/luat/2014/60-2014-qh13", effectiveness_status: "effective" })],
      "2026-07-01",
    ]);
    assert.equal(tthcPartialDify.linked_bases_checked, 1);
    assert.equal(tthcPartialDify.linked_bases_total, 2);
    assert.equal(tthcPartialDify.effectiveness_verified, false);
    assert.equal(tthcPartialDify.has_drift_alert, true);

    // Missing/non-DVCQG source_url sets source_url_verified: false and alerts
    const tthcBadUrlDify = runPythonFunction(tthcAuditCode, [
      JSON.stringify({
        source_url: "https://evil.example.com/tthc",
        has_drift_alert: false,
        legal_bases: [{ doc_number: "60/2014/QH13", doc_uri: "vn/luat/2014/60-2014-qh13", effectiveness_status: "effective", drift_alert: false }],
      }),
      JSON.stringify({ uri: "vn/luat/2014/60-2014-qh13", effectiveness_status: "effective" }),
      "2026-07-01",
    ]);
    assert.equal(tthcBadUrlDify.source_url_verified, false);
    assert.equal(tthcBadUrlDify.has_drift_alert, true);

    // Regression (#628): Decree 01/2021/NĐ-CP with null doc_uri & effectiveness_status on >= 2025-07-01
    // MUST emit BOTH the #545 supersession drift warning AND keep effectiveness_verified: false
    const tthc01NullDify = runPythonFunction(tthcAuditCode, [
      JSON.stringify({
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
        has_drift_alert: false,
        legal_bases: [
          { doc_number: "59/2020/QH14", doc_uri: "vn/luat/2020/59-2020-qh14", effectiveness_status: "effective", drift_alert: false },
          { doc_number: "01/2021/NĐ-CP", doc_uri: null, effectiveness_status: null, drift_alert: false },
        ],
      }),
      [JSON.stringify({ uri: "vn/luat/2020/59-2020-qh14", effectiveness_status: "effective" })],
      "2025-07-01",
    ]);
    assert.equal(tthc01NullDify.has_drift_alert, true);
    assert.equal(tthc01NullDify.effectiveness_verified, false);
    assert.ok(tthc01NullDify.drift_summary.includes("168/2025/NĐ-CP"));
    assert.ok(tthc01NullDify.drift_summary.includes("[unverified]"));

    // 3. E-Invoice 5M VND & strict fail-closed HOLD/WARN/ALLOW gate (including same_day_total_vnd split-invoice rules & fail-branch)
    const riskRaw = readFileSync(join(DIFY_DIR, "einvoice-mst-risk-gate.dsl.yml"), "utf8");
    const riskValCode = extractDifyPythonCodeByNodeId(riskRaw, "1738000001002");
    const riskEvalCode = extractDifyPythonCodeByNodeId(riskRaw, "1738000001006");
    const riskFailBranchCode = extractDifyPythonCodeByNodeId(riskRaw, "1738000001014");

    const failBranchOut = runPythonFunction(riskFailBranchCode, ["0101234567"]);
    assert.equal(failBranchOut.decision, "HOLD");
    assert.equal(failBranchOut.block_payment, true);

    const badMst = runPythonFunction(riskValCode, ["INVALID", "2025-07-01", 5000000, "", "false"]);
    assert.equal(badMst.valid_input, false);
    assert.equal(badMst.decision, "HOLD");
    assert.equal(badMst.block_payment, true);

    const badSdtDify = runPythonFunction(riskValCode, ["0101234567", "2026-07-15", 4000000, "3000000", "false"]);
    assert.equal(badSdtDify.valid_input, false);
    assert.equal(badSdtDify.decision, "HOLD");
    assert.equal(badSdtDify.reason, "invalid_same_day_total_vnd");

    const splitVal = runPythonFunction(riskValCode, ["0101234567", "2026-07-15", 4000000, "8000000", "false"]);
    assert.equal(splitVal.valid_input, true);
    assert.equal(splitVal.same_day_total_known, true);
    assert.equal(splitVal.same_day_total_vnd, 8000000);
    assert.equal(splitVal.cashless_proof_mandatory, true);

    const omittedSdtVal = runPythonFunction(riskValCode, ["0101234567", "2026-07-15", 4000000, "", "false"]);
    assert.equal(omittedSdtVal.valid_input, true);
    assert.equal(omittedSdtVal.same_day_total_known, false);

    const warnDecision = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "no_notice_recorded_verify_directly",
        triggering_notices: [],
        applicable_regime: { gate4_approved: true, cashless_proof_required: "mandatory" },
        business_risk_summary: {
          overall_status: "no_adverse_record",
          entity_profile: { degraded: false },
          confirmed_signals: [],
        },
      }),
      "",
      JSON.stringify({
        overall_status: "no_adverse_record",
        entity_profile: { degraded: false },
        confirmed_signals: [],
      }),
      5000000,
      true,
      true,
      false,
    ]);
    assert.equal(warnDecision.decision, "WARN");

    const omittedSdtWarnDify = runPythonFunction(riskEvalCode, [
      "",
      JSON.stringify({
        temporal_verdict: "no_notice_recorded_verify_directly",
        triggering_notices: [],
        applicable_regime: { gate4_approved: true, cashless_proof_required: "conditional_on_same_day_total" },
        business_risk_summary: {
          overall_status: "no_adverse_record",
          entity_profile: { degraded: false },
          confirmed_signals: [],
        },
      }),
      JSON.stringify({
        overall_status: "no_adverse_record",
        entity_profile: { degraded: false },
        confirmed_signals: [],
      }),
      5000000,
      false,
      false,
      false,
    ]);
    assert.equal(omittedSdtWarnDify.decision, "WARN");

    const confirmedSmallAllowDify = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "no_notice_recorded_verify_directly",
        triggering_notices: [],
        applicable_regime: { gate4_approved: true, cashless_proof_required: "recommended" },
        business_risk_summary: {
          overall_status: "no_adverse_record",
          entity_profile: { degraded: false },
          confirmed_signals: [],
        },
      }),
      "",
      JSON.stringify({
        overall_status: "no_adverse_record",
        entity_profile: { degraded: false },
        confirmed_signals: [],
      }),
      5000000,
      false,
      true,
      false,
    ]);
    assert.equal(confirmedSmallAllowDify.decision, "ALLOW");

    // Missing entity_profile.degraded fails closed to HOLD in Dify
    const missingDegradedDifyHold = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "no_notice_recorded_verify_directly",
        triggering_notices: [],
        applicable_regime: { gate4_approved: true, cashless_proof_required: "recommended" },
        business_risk_summary: { overall_status: "no_adverse_record", confirmed_signals: [] },
      }),
      "",
      JSON.stringify({ overall_status: "no_adverse_record", confirmed_signals: [] }),
      5000000,
      false,
      true,
      true,
    ]);
    assert.equal(missingDegradedDifyHold.decision, "HOLD");
    assert.ok(missingDegradedDifyHold.reason.includes("degraded=True"));

    const nullRegimeHold = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "no_notice_recorded_verify_directly",
        triggering_notices: [],
        applicable_regime: null,
        business_risk_summary: {
          overall_status: "no_adverse_record",
          entity_profile: { degraded: false },
          confirmed_signals: [],
        },
      }),
      "",
      JSON.stringify({
        overall_status: "no_adverse_record",
        entity_profile: { degraded: false },
        confirmed_signals: [],
      }),
      5000000,
      true,
      true,
      true,
    ]);
    assert.equal(nullRegimeHold.decision, "HOLD");

    const unverifiedBizHold = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "no_notice_recorded_verify_directly",
        triggering_notices: [],
        applicable_regime: { gate4_approved: true },
        business_risk_summary: {
          overall_status: "no_adverse_record",
          entity_profile: { degraded: false },
          confirmed_signals: [],
        },
      }),
      "",
      JSON.stringify({
        overall_status: "status_unverified",
        entity_profile: { degraded: false },
        confirmed_signals: [],
      }),
      5000000,
      true,
      true,
      true,
    ]);
    assert.equal(unverifiedBizHold.decision, "HOLD");

    const allowDecision = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "no_notice_recorded_verify_directly",
        triggering_notices: [],
        applicable_regime: { gate4_approved: true, cashless_proof_required: "mandatory" },
        business_risk_summary: {
          overall_status: "no_adverse_record",
          entity_profile: { degraded: false },
          confirmed_signals: [],
        },
      }),
      "",
      JSON.stringify({
        overall_status: "no_adverse_record",
        entity_profile: { degraded: false },
        confirmed_signals: [],
      }),
      5000000,
      true,
      true,
      true,
    ]);
    assert.equal(allowDecision.decision, "ALLOW");
    assert.equal(allowDecision.block_payment, false);

    // Pre-2025-07-01 Dify invoice uses pre_2025_07_01_vat_regime suffix (not law_48_2024_qh15)
    const pre2025DifyWarn = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "no_notice_recorded_verify_directly",
        triggering_notices: [],
        applicable_regime: { gate4_approved: true, cashless_proof_required: "mandatory" },
        business_risk_summary: {
          overall_status: "no_adverse_record",
          entity_profile: { degraded: false },
          confirmed_signals: [],
        },
      }),
      "",
      JSON.stringify({
        overall_status: "no_adverse_record",
        entity_profile: { degraded: false },
        confirmed_signals: [],
      }),
      20000000,
      true,
      true,
      false,
      "2025-06-15",
    ]);
    assert.equal(pre2025DifyWarn.decision, "WARN");
    assert.equal(pre2025DifyWarn.reason, "cashless_proof_required_gte_20000000_vnd_pre_2025_07_01_vat_regime");

    // Dify invoice_type validation + fail-closed HOLD on degraded, triggering_notices, active confirmed_signals (exempting lifted)
    const posVal = runPythonFunction(riskValCode, ["0101234567", "2026-07-15", 4000000, "4000000", "false", "pos_cash_register"]);
    assert.equal(posVal.valid_input, true);
    assert.equal(posVal.invoice_type, "pos_cash_register");
    const badInvType = runPythonFunction(riskValCode, ["0101234567", "2026-07-15", 4000000, "4000000", "false", "bogus_type"]);
    assert.equal(badInvType.valid_input, false);
    assert.equal(badInvType.decision, "HOLD");

    const difyDegradedHold = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "no_notice_recorded_verify_directly",
        triggering_notices: [],
        applicable_regime: { gate4_approved: true },
        business_risk_summary: {
          overall_status: "no_adverse_record",
          entity_profile: { degraded: true },
          confirmed_signals: [],
        },
      }),
      "",
      JSON.stringify({
        overall_status: "no_adverse_record",
        entity_profile: { degraded: false },
        confirmed_signals: [],
      }),
      5000000,
      true,
      true,
      true,
      "2026-07-15",
    ]);
    assert.equal(difyDegradedHold.decision, "HOLD");
    assert.ok(difyDegradedHold.reason.includes("degraded=True:collections_invalid=False"));

    const difyNestedSignalHold = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "no_notice_recorded_verify_directly",
        triggering_notices: [],
        applicable_regime: { gate4_approved: true },
        business_risk_summary: {
          overall_status: "no_adverse_record",
          entity_profile: { degraded: false },
          confirmed_signals: [{ notice_type: "tax_abandoned_address", is_active: true }],
        },
      }),
      "",
      JSON.stringify({
        overall_status: "no_adverse_record",
        entity_profile: { degraded: false },
        confirmed_signals: [],
      }),
      5000000,
      true,
      true,
      true,
      "2026-07-15",
    ]);
    assert.equal(difyNestedSignalHold.decision, "HOLD");
    assert.ok(difyNestedSignalHold.reason.includes("degraded=False:collections_invalid=False:notices=False:signals=True"));

    // Dify issued_before_notice returns WARN with dossier checklist + combines both vendor risk and cashless reasons
    const difyPreNoticeWarn = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "issued_before_notice",
        earliest_subsequent_adverse_notice_date: "2026-08-01",
        explanatory_dossier_checklist: [{ code: "CONTRACT", label: "Hợp đồng kinh tế" }],
        triggering_notices: [],
        applicable_regime: { gate4_approved: true, cashless_proof_required: "mandatory" },
        business_risk_summary: {
          overall_status: "tax_status_abnormal",
          entity_profile: { degraded: false },
          confirmed_signals: [{ notice_type: "tax_abandoned_address", is_active: true }],
        },
      }),
      "",
      JSON.stringify({
        overall_status: "tax_status_abnormal",
        entity_profile: { degraded: false },
        confirmed_signals: [{ notice_type: "tax_abandoned_address", is_active: true }],
      }),
      5000000,
      true,
      true,
      false,
      "2026-07-15",
    ]);
    assert.equal(difyPreNoticeWarn.decision, "WARN");
    assert.equal(difyPreNoticeWarn.block_payment, false);
    assert.equal(difyPreNoticeWarn.earliest_subsequent_adverse_notice_date, "2026-08-01");
    assert.ok(difyPreNoticeWarn.explanatory_dossier_checklist_json.includes("CONTRACT"));
    assert.ok(difyPreNoticeWarn.reason.includes("issued_before_notice"));
    assert.ok(difyPreNoticeWarn.reason.includes("cashless_proof_required"));

    // Dify issued_before_notice STILL returns HOLD when /risk/lookup returns status_unverified or not_found
    const difyPreNoticeUnverifiedHold = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "issued_before_notice",
        triggering_notices: [],
        applicable_regime: { gate4_approved: true },
        business_risk_summary: { overall_status: "tax_status_abnormal" },
      }),
      "",
      JSON.stringify({ overall_status: "status_unverified" }),
      5000000,
      false,
      true,
      true,
      "2026-07-15",
    ]);
    assert.equal(difyPreNoticeUnverifiedHold.decision, "HOLD");
    assert.equal(difyPreNoticeUnverifiedHold.block_payment, true);

    // Dify upcoming_notices returns WARN (never clean ALLOW)
    const difyUpcomingWarn = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "no_notice_recorded_verify_directly",
        triggering_notices: [],
        applicable_regime: { gate4_approved: true },
        business_risk_summary: {
          overall_status: "no_adverse_record",
          entity_profile: { degraded: false },
          confirmed_signals: [],
          upcoming_notices: [{ notice_type: "tax_invoice_suspension" }],
        },
      }),
      "",
      JSON.stringify({
        overall_status: "no_adverse_record",
        entity_profile: { degraded: false },
        confirmed_signals: [],
      }),
      5000000,
      false,
      true,
      true,
      "2026-07-15",
    ]);
    assert.equal(difyUpcomingWarn.decision, "WARN");
    assert.ok(difyUpcomingWarn.reason.includes("upcoming_notices_present"));

    // Dify isolated triggering_notices & confirmed_signals HOLD vs ALLOW control (#628)
    const difyTriggeringControlAllow = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: { gate4_approved: true },
        business_risk_summary: {
          overall_status: "no_adverse_record",
          entity_profile: { degraded: false },
          confirmed_signals: [],
        },
        triggering_notices: [],
      }),
      "",
      JSON.stringify({
        overall_status: "no_adverse_record",
        entity_profile: { degraded: false },
        confirmed_signals: [],
      }),
      5000000,
      true,
      true,
      true,
      "2026-07-15",
    ]);
    assert.equal(difyTriggeringControlAllow.decision, "ALLOW");

    const difyTriggeringHold = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: { gate4_approved: true },
        business_risk_summary: {
          overall_status: "no_adverse_record",
          entity_profile: { degraded: false },
          confirmed_signals: [],
        },
        triggering_notices: [{ notice_type: "tax_high_risk_invoice" }],
      }),
      "",
      JSON.stringify({
        overall_status: "no_adverse_record",
        entity_profile: { degraded: false },
        confirmed_signals: [],
      }),
      5000000,
      true,
      true,
      true,
      "2026-07-15",
    ]);
    assert.equal(difyTriggeringHold.decision, "HOLD");
    assert.ok(difyTriggeringHold.reason.includes("degraded=False:collections_invalid=False:notices=True:signals=False"));

    const difyActiveSignalHold = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: { gate4_approved: true },
        triggering_notices: [],
        business_risk_summary: {
          overall_status: "no_adverse_record",
          entity_profile: { degraded: false },
          confirmed_signals: [],
        },
      }),
      "",
      JSON.stringify({
        overall_status: "no_adverse_record",
        entity_profile: { degraded: false },
        confirmed_signals: [{ notice_type: "tax_abandoned_address", is_active: true }],
      }),
      5000000,
      true,
      true,
      true,
      "2026-07-15",
    ]);
    assert.equal(difyActiveSignalHold.decision, "HOLD");
    assert.ok(difyActiveSignalHold.reason.includes("degraded=False:collections_invalid=False:notices=False:signals=True"));

    // Regression (#628): missing or non-array triggering_notices / confirmed_signals fail closed to HOLD in Dify
    for (const badCase of [
      { label: "missing triggering_notices", invExtra: {}, invSignals: [], bizSignals: [] },
      { label: "non-array triggering_notices", invExtra: { triggering_notices: "none" }, invSignals: [], bizSignals: [] },
      { label: "missing invoice confirmed_signals", invExtra: { triggering_notices: [] }, invSignals: undefined, bizSignals: [] },
      { label: "non-array lookup confirmed_signals", invExtra: { triggering_notices: [] }, invSignals: [], bizSignals: { broken: true } },
    ]) {
      const invSummaryObj = {
        overall_status: "no_adverse_record",
        entity_profile: { degraded: false },
        ...(badCase.invSignals !== undefined ? { confirmed_signals: badCase.invSignals } : {}),
      };
      const bizObj = {
        overall_status: "no_adverse_record",
        entity_profile: { degraded: false },
        ...(badCase.bizSignals !== undefined ? { confirmed_signals: badCase.bizSignals } : {}),
      };
      const difyBadCollHold = runPythonFunction(riskEvalCode, [
        JSON.stringify({
          temporal_verdict: "no_notice_recorded_verify_directly",
          applicable_regime: { gate4_approved: true },
          business_risk_summary: invSummaryObj,
          ...badCase.invExtra,
        }),
        "",
        JSON.stringify(bizObj),
        5000000,
        true,
        true,
        true,
        "2026-07-15",
      ]);
      assert.equal(difyBadCollHold.decision, "HOLD", `Expected Dify HOLD for ${badCase.label}`);
      assert.equal(difyBadCollHold.block_payment, true);
      assert.ok(
        difyBadCollHold.reason.includes("degraded=False:collections_invalid=True"),
        `Expected collections_invalid=True for ${badCase.label}, got ${difyBadCollHold.reason}`
      );
    }

    const difyLiftedAllow = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: { gate4_approved: true },
        business_risk_summary: {
          overall_status: "no_adverse_record",
          entity_profile: { degraded: false },
          confirmed_signals: [],
        },
        triggering_notices: [{ notice_type: "tax_invoice_suspension_lifted" }],
      }),
      "",
      JSON.stringify({
        overall_status: "no_adverse_record",
        entity_profile: { degraded: false },
        confirmed_signals: [{ notice_type: "tax_invoice_suspension_lifted", is_active: true }],
      }),
      5000000,
      true,
      true,
      true,
      "2026-07-15",
    ]);
    assert.equal(difyLiftedAllow.decision, "ALLOW");

    // 4. Regulatory Impact: sys.query parsing, required doc_uri/dates (no silent default), entity_profile, VBHN separation, source_errors
    const impRaw = readFileSync(join(DIFY_DIR, "regulatory-impact-precedents-templates.dsl.yml"), "utf8");
    const impNormCode = extractDifyPythonCodeByNodeId(impRaw, "1739000001002");
    const impSepCode = extractDifyPythonCodeByNodeId(impRaw, "1739000001008");

    // Shipped suggested question verbatim parses doc_uri & dates from sys.query when Start fields are blank
    const suggestedImp = runPythonFunction(impNormCode, [
      "Đánh giá tác động vn/nd/2020/123-2020-nd-cp từ 2025-05-01 đến 2025-07-01 cho doanh nghiệp SME kèm Án lệ và biểu mẫu liên quan",
      "",
      "",
      "",
      "sme",
      "an-le-so-08-2016-al",
      "curated:hdld-xac-dinh-thoi-han",
    ]);
    assert.equal(suggestedImp.valid_input, true);
    assert.equal(suggestedImp.doc_uri, "vn/nd/2020/123-2020-nd-cp");
    assert.equal(suggestedImp.date_a, "2025-05-01");
    assert.equal(suggestedImp.date_b, "2025-07-01");

    // Missing doc_uri or dates in both query and Start must fail closed (never fall back to Decree 123/2020)
    const missingImp = runPythonFunction(impNormCode, [
      "Đánh giá tác động Luật Thuế GTGT mới",
      "",
      "",
      "",
      "sme",
      "",
      "",
    ]);
    assert.equal(missingImp.valid_input, false);

    // Conflicting doc_uri between Start field and query is refused
    const conflictImp = runPythonFunction(impNormCode, [
      "Đánh giá vn/luat/2024/48-2024-qh15 từ 2025-05-01 đến 2025-07-01",
      "vn/nd/2020/123-2020-nd-cp",
      "2025-05-01",
      "2025-07-01",
      "sme",
      "",
      "",
    ]);
    assert.equal(conflictImp.valid_input, false);

    // Single conflicting date or >2 dates in query are refused
    const singleConflictDateImp = runPythonFunction(impNormCode, [
      "Tác động tại 2025-09-01",
      "vn/nd/2020/123-2020-nd-cp",
      "2025-05-01",
      "2025-07-01",
      "sme",
      "",
      "",
    ]);
    assert.equal(singleConflictDateImp.valid_input, false);
    const threeDatesImp = runPythonFunction(impNormCode, [
      "vn/nd/2020/123-2020-nd-cp từ 2025-01-01 đến 2025-05-01 và 2025-07-01",
      "",
      "",
      "",
      "sme",
      "",
      "",
    ]);
    assert.equal(threeDatesImp.valid_input, false);

    // Mixed date formats (dd/mm/yyyy before YYYY-MM-DD) preserve text order when assigning date_a and date_b
    const mixedOrderImp = runPythonFunction(impNormCode, [
      "Đánh giá vn/nd/2020/123-2020-nd-cp từ 01/05/2025 đến 2025-07-01",
      "",
      "",
      "",
      "sme",
      "",
      "",
    ]);
    assert.equal(mixedOrderImp.valid_input, true);
    assert.equal(mixedOrderImp.date_a, "2025-05-01");
    assert.equal(mixedOrderImp.date_b, "2025-07-01");
    assert.equal(mixedOrderImp.has_precedent_slug, false);
    assert.equal(mixedOrderImp.has_template_id, false);

    // Singular amending_doc_uri fallback + consolidated_source_doc_uri-only VBHN + skipped detail calls
    const singularDifyImp = runPythonFunction(impSepCode, [
      JSON.stringify({
        impact_level: "medium",
        impact_basis: "diff_only",
        diff_summary: {
          amending_doc_uri: "vn/nd/2025/70-2025-nd-cp",
          amending_doc_number: "70/2025/NĐ-CP",
          consolidated_source_doc_uri: "vn/vbhn/2025/01-vbhn-btc",
        },
      }),
      JSON.stringify({ items: [] }),
      "",
      JSON.stringify({ items: [] }),
      "",
      false,
      false,
    ]);
    assert.equal(singularDifyImp.operative_acts_text, "70/2025/NĐ-CP");
    assert.equal(singularDifyImp.vbhn_refs_text, "vn/vbhn/2025/01-vbhn-btc");
    assert.equal(singularDifyImp.verified_precedent_detail_text, "None (not requested)");
    assert.equal(singularDifyImp.template_detail_text, "None (not requested)");
    assert.equal(singularDifyImp.source_errors_text, "None");

    const validImp = runPythonFunction(impNormCode, [
      "",
      "vn/nd/2020/123-2020-nd-cp",
      "2025-05-01",
      "2025-07-01",
      "sme",
      "an-le-so-08-2016-al",
      "curated:hdld-xac-dinh-thoi-han",
    ]);
    assert.equal(validImp.valid_input, true);
    assert.deepEqual(JSON.parse(validImp.entity_profile_json), { entity_type: "sme" });

    // P2 regression: date_a after 2025-07-01 with date_b < date_a must fail closed (never reset to 2025-07-01)
    const badRange = runPythonFunction(impNormCode, [
      "",
      "vn/nd/2020/123-2020-nd-cp",
      "2026-01-01",
      "2025-08-01",
      "sme",
      "an-le-so-08-2016-al",
      "curated:hdld-xac-dinh-thoi-han",
    ]);
    assert.equal(badRange.valid_input, false);

    const badDifySlug = runPythonFunction(impNormCode, [
      "",
      "vn/nd/2020/123-2020-nd-cp",
      "2025-05-01",
      "2025-07-01",
      "sme",
      "../invalid_slug",
      "curated:hdld-xac-dinh-thoi-han",
    ]);
    assert.equal(badDifySlug.valid_input, false);

    const badDifyTpl = runPythonFunction(impNormCode, [
      "",
      "vn/nd/2020/123-2020-nd-cp",
      "2025-05-01",
      "2025-07-01",
      "sme",
      "an-le-so-08-2016-al",
      "evil:bad-template",
    ]);
    assert.equal(badDifyTpl.valid_input, false);

    const impOut = runPythonFunction(impSepCode, [
      JSON.stringify({
        impact_level: "high",
        impact_basis: "mapped_obligations",
        added_obligations: [{ rule_code: "EINVOICE_POS_2025", title: "Hóa đơn máy tính tiền", due_date: "2025-06-01" }],
        modified_obligations: [{ rule_code: "VAT_CASHLESS", title: "Ngưỡng chuyển khoản", change_summary: "20M -> 5M VND" }],
        removed_obligations: [],
        action_items: ["Cập nhật mẫu hóa đơn theo Nghị định 70/2025/NĐ-CP"],
        transition_notes: ["Áp dụng quy định chuyển tiếp từ 2025-06-01"],
        warnings: ["Rà soát thời điểm chuyển tiếp"],
        diff_summary: {
          operative_amending_acts: [
            { doc_uri: "vn/nd/2025/70-2025-nd-cp", doc_number: "70/2025/NĐ-CP" },
            { doc_uri: "vn/vbhn/2025/01-vbhn-btc", doc_number: "01/VBHN-BTC" },
          ],
        },
      }),
      JSON.stringify({
        items: [
          { precedent_number: "Án lệ số 08/2016/AL", source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/08" },
          { precedent_number: "Spoof", source_url: "https://evil.example.com/spoof" },
        ],
      }),
      JSON.stringify({
        slug: "an-le-so-08-2016-al",
        precedent_number: "Án lệ số 08/2016/AL",
        title: "Về xác định lãi suất",
        decision_number: "12/2013/KDTM-GĐT",
        effective_date: "2016-12-01",
        status: "active",
        legal_issue: "Xác định lãi suất quá hạn trong hợp đồng tín dụng",
        situation_summary: "Khách hàng vay không trả nợ đúng hạn",
        legal_solution: "Tiếp tục tính lãi theo mức thỏa thuận trong hợp đồng tín dụng",
        source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/08",
      }),
      JSON.stringify({
        items: [{ id: "curated:hdld-xac-dinh-thoi-han", title: "Hợp đồng lao động xác định thời hạn" }],
      }),
      JSON.stringify({ id: "curated:hdld-xac-dinh-thoi-han", title: "Hợp đồng lao động xác định thời hạn" }),
    ]);
    assert.equal(impOut.impact_ok, true);
    assert.equal(impOut.source_errors_text, "None");
    assert.equal(impOut.impact_level, "high");
    assert.equal(impOut.impact_basis, "mapped_obligations");
    assert.ok(impOut.added_obligations_text.includes("EINVOICE_POS_2025"));
    assert.ok(impOut.modified_obligations_text.includes("VAT_CASHLESS"));
    assert.ok(impOut.action_items_text.includes("70/2025/NĐ-CP"));
    assert.ok(impOut.transition_notes_text.includes("2025-06-01"));
    assert.ok(impOut.matched_templates_text.includes("curated:hdld-xac-dinh-thoi-han"));
    assert.ok(impOut.warnings_text.includes("Rà soát"));
    assert.equal(impOut.operative_acts_text, "70/2025/NĐ-CP");
    assert.equal(impOut.vbhn_refs_text, "01/VBHN-BTC");
    assert.equal(impOut.verified_precedents_text, "Án lệ số 08/2016/AL");
    const parsedDetail = JSON.parse(impOut.verified_precedent_detail_text);
    assert.equal(parsedDetail.source_url, "https://anle.toaan.gov.vn/webcenter/portal/anle/08");
    assert.equal(parsedDetail.legal_issue, "Xác định lãi suất quá hạn trong hợp đồng tín dụng");
    assert.equal(parsedDetail.situation_summary, "Khách hàng vay không trả nợ đúng hạn");
    assert.ok(parsedDetail.legal_solution.includes("hợp đồng tín dụng"));
    assert.equal(impOut.human_review_required, true);

    // Failed optional enrichment calls are surfaced in source_errors_text, and >10 obligations are not silently truncated
    const twelveObs = Array.from({ length: 12 }, (_, i) => ({ rule_code: `RULE_${i + 1}`, title: `Nghĩa vụ ${i + 1}` }));
    const partialFailImpOut = runPythonFunction(impSepCode, [
      JSON.stringify({ impact_level: "low", impact_basis: "diff_only", added_obligations: twelveObs, diff_summary: {} }),
      "",
      JSON.stringify({ slug: "spoof", source_url: "https://evil.example.com/spoof" }),
      "",
      "",
    ]);
    assert.ok(partialFailImpOut.verified_precedent_detail_text.startsWith("None"));
    assert.ok(partialFailImpOut.added_obligations_text.includes("RULE_12"), "Obligations must not be silently capped at 10");
    assert.ok(partialFailImpOut.source_errors_text.includes("search_precedents"));
    assert.ok(partialFailImpOut.source_errors_text.includes("search_templates"));
    assert.ok(partialFailImpOut.source_errors_text.includes("get_template"));

    for (const marker of [
      "impact_level",
      "impact_basis",
      "added_obligations_text",
      "modified_obligations_text",
      "removed_obligations_text",
      "action_items_text",
      "transition_notes_text",
      "warnings_text",
      "source_errors_text",
      "verified_precedent_detail_text",
      "matched_templates_text",
      "template_detail_text",
    ]) {
      assert.ok(impRaw.includes(`1739000001008.${marker}`), `Impact LLM prompt missing ${marker}`);
    }
    assert.ok(impRaw.includes("{{#sys.query#}}"), "Impact LLM prompt must include sys.query");
    assert.ok(impRaw.includes("{{#1739000001002.doc_uri#}}"), "Impact LLM prompt must include doc_uri");
    assert.ok(impRaw.includes("{{#1739000001002.date_a#}}"), "Impact LLM prompt must include date_a");
    assert.ok(impRaw.includes("{{#1739000001002.date_b#}}"), "Impact LLM prompt must include date_b");
    assert.equal(impRaw.includes("{{#1739000001005.text#}}"), false, "Impact LLM prompt must not pass unverified raw get_precedent output");
    assert.equal(impRaw.includes("{{#1739000001007.text#}}"), false, "Impact LLM prompt must not reference skipped branch node 1739000001007.text directly");
  });
});

describe("Bilingual READMEs for n8n & Dify 22-Tool Parity", () => {
  it("verifies EN/VI READMEs document 22-tool MCP 2025-03-26 parity, statutory rules, VBHN warnings, and disclaimers", () => {
    const readmes = [
      "workflows/n8n/README.md",
      "workflows/n8n/README.vi.md",
      "workflows/dify/README.md",
      "workflows/dify/README.vi.md",
    ];
    for (const rel of readmes) {
      const raw = readFileSync(join(REPO_ROOT, rel), "utf8");
      assertCommonHygiene(raw, rel);
      assert.ok(raw.includes("https://api.dos.ai/mcp/law"), `${rel} missing MCP endpoint`);
      assert.ok(raw.includes("2025-03-26"), `${rel} missing MCP-Protocol-Version 2025-03-26`);
      assert.ok(raw.includes("1.001193") && raw.includes("1.004602") && raw.includes("2.002043"), `${rel} missing canonical DVCQG codes`);
      assert.ok(raw.includes("01/2021/NĐ-CP") && raw.includes("168/2025/NĐ-CP"), `${rel} missing #545 Decree replacement rule`);
      assert.ok(raw.includes("48/2024/QH15"), `${rel} missing Law 48/2024/QH15 5M VND rule`);
      if (rel.startsWith("workflows/dify/")) {
        assert.ok(raw.includes("dos-law-api-22tools"), `${rel} must document dos-law-api-22tools placeholder`);
        assert.ok(raw.includes("ApiToolProvider.id"), `${rel} must document persisted ApiToolProvider.id rebinding requirement`);
        assert.ok(/rebind/i.test(raw), `${rel} must instruct users to rebind Tool nodes in Dify Studio after import`);
      }
      if (rel.startsWith("workflows/n8n/")) {
        assert.ok(raw.includes("`DOS_API_KEY`"), `${rel} must document DOS_API_KEY placeholder for mcp-22tools/`);
        assert.ok(raw.includes("httpHeaderAuth"), `${rel} must recommend scoped httpHeaderAuth credential for production/n8n 2.x`);
        assert.ok(raw.includes("N8N_BLOCK_ENV_ACCESS_IN_NODE"), `${rel} must explain keeping N8N_BLOCK_ENV_ACCESS_IN_NODE enabled`);
        assert.ok(
          raw.includes("Header Parameters") && /(Delete|Xóa)[^.\n]*`Authorization`/.test(raw),
          `${rel} must instruct deleting the Authorization Header Parameters row when switching to httpHeaderAuth on n8n 2.x`
        );
        assert.ok(
          raw.includes("ERP_WEBHOOK_HEADER_AUTH"),
          `${rel} must document replacing ERP_WEBHOOK_HEADER_AUTH placeholder on inbound mcp-22tools/ webhooks`
        );
        assert.equal(
          raw.includes("N8N_BLOCK_ENV_ACCESS_IN_NODE=false"),
          false,
          `${rel} must NOT instruct disabling N8N_BLOCK_ENV_ACCESS_IN_NODE on shared/multi-user n8n 2.x instances`
        );
      }
    }
  });
});
