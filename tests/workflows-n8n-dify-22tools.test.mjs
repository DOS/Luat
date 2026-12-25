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

const mcpManifest = JSON.parse(readFileSync(join(REPO_ROOT, "mcp/tools.json"), "utf8"));
const CANONICAL_22_TOOLS = mcpManifest.tools.map((t) => t.name);

const openApiSpec = parseSimpleYaml(readFileSync(join(REPO_ROOT, "docs/openapi-v1.yaml"), "utf8"));
const CANONICAL_OPENAPI_PATHS = new Set(Object.keys(openApiSpec.paths ?? {}));

async function runN8nCodeNode(jsCode, { inputItem = {}, env = {}, nodes = {} } = {}) {
  const sandbox = {
    Buffer,
    URL,
    console,
    $env: { ...env },
    $input: {
      first: () => inputItem,
      all: () => [inputItem],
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
    const resNode = wf.nodes.find((n) => n.name === "Resolve HS Code From Search Result");
    const cmpNode = wf.nodes.find((n) => n.name === "Compare MFN vs EVFTA/ATIGA/CPTPP/RCEP & C/O");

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

    // 3b. Query-only with text/event-stream (SSE) data: frame resolves 84713020
    const ssePayload =
      'event: message\ndata: {"jsonrpc":"2.0","id":"hs-search-1","result":{"structuredContent":{"items":[{"code":"84713020","description_vi":"Máy tính xách tay"}]}}}\n\n';
    const [resolvedSse] = await runN8nCodeNode(resNode.parameters.jsCode, {
      nodes: { "Validate HS Input & Build MCP/REST Payloads": qOnly.json },
      inputItem: { json: { statusCode: 200, body: ssePayload } },
    });
    assert.equal(resolvedSse.json.resolved, true);
    assert.equal(resolvedSse.json.hs_code, "84713020");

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
            applicable_regime: { gate4_approved: true, cashless_threshold_vnd: 5000000 },
            business_risk_summary: { overall_status: "no_adverse_record" },
          },
        },
      },
      inputItem: { json: { statusCode: 200, body: { overall_status: "no_adverse_record" } } },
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
            applicable_regime: { gate4_approved: true },
            business_risk_summary: { overall_status: "no_adverse_record" },
          },
        },
      },
      inputItem: { json: { statusCode: 200, body: { overall_status: "adverse_bulletin_recorded" } } },
    });
    assert.equal(lookupAdverseWarn.json.decision, "WARN");

    // 7. Clean verified ALLOW
    const [allowRes] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxClean.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "no_notice_recorded_verify_directly",
            applicable_regime: { gate4_approved: true, cashless_threshold_vnd: 5000000 },
            business_risk_summary: { overall_status: "no_adverse_record" },
          },
        },
      },
      inputItem: { json: { statusCode: 200, body: { overall_status: "no_adverse_record" } } },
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
            applicable_regime: {
              gate4_approved: true,
              cashless_threshold_vnd: 5000000,
              cashless_proof_required: "conditional_on_same_day_total",
            },
            business_risk_summary: { overall_status: "no_adverse_record" },
          },
        },
      },
      inputItem: { json: { statusCode: 200, body: { overall_status: "no_adverse_record" } } },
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
            applicable_regime: {
              gate4_approved: true,
              cashless_threshold_vnd: 5000000,
              cashless_proof_required: "recommended",
            },
            business_risk_summary: { overall_status: "no_adverse_record" },
          },
        },
      },
      inputItem: { json: { statusCode: 200, body: { overall_status: "no_adverse_record" } } },
    });
    assert.equal(confirmedSmallAllow.json.decision, "ALLOW");
  });

  it("executes Regulatory Impact, Precedents & Templates Code nodes (22-tool parity, VBHN separation, upstream failure handling)", async () => {
    const wf = JSON.parse(readFileSync(join(N8N_22_DIR, "regulatory-impact-precedents-templates.workflow.json"), "utf8"));
    const prepNode = wf.nodes.find((n) => n.name === "Prepare Allowlisted Impact, Precedent & Template Payloads");
    const aggNode = wf.nodes.find((n) => n.name === "Aggregate Impact, Verified Precedents & Templates (VBHN Separated)");
    const respNode = wf.nodes.find((n) => n.name === "Respond Impact & Research Bundle");
    assert.ok(String(respNode?.parameters?.options?.responseCode).includes("$json.ok"));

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

    const [prep] = await runN8nCodeNode(prepNode.parameters.jsCode, {
      inputItem: {
        json: {
          body: {
            doc_uri: "vn/nd/2020/123-2020-nd-cp",
            date_a: "2025-05-01",
            date_b: "2025-07-01",
            entity_type: "sme",
            extra_untrusted_field: "should-be-dropped",
          },
        },
      },
    });
    assert.equal(prep.json.valid_input, true);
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
        "Search Legal Templates (GET /v1/law/templates)": { statusCode: 200, body: { items: [{ id: "curated:hdld-xac-dinh-thoi-han" }] } },
      },
      inputItem: { json: { statusCode: 200, body: { id: "curated:hdld-xac-dinh-thoi-han" } } },
    });
    assert.equal(agg.json.ok, true);
    assert.equal(agg.json.added_obligations.length, 1);
    assert.equal(agg.json.modified_obligations.length, 1);
    assert.equal(agg.json.removed_obligations.length, 1);
    assert.equal(agg.json.action_items.length, 1);
    assert.equal(agg.json.warnings.length, 1);
    assert.equal(agg.json.operative_amending_acts.length, 1);
    assert.equal(agg.json.vbhn_reference_only_docs.length, 1);
    assert.equal(agg.json.verified_precedents.length, 1);
    assert.equal(agg.json.rejected_non_canonical_precedents, 1);
    assert.equal(agg.json.source_errors.get_precedent.status, 503);
    assert.equal(agg.json.human_review_required, true);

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

    // Verify hs-fta-customs-co-workflow Start hs_code has no hardcoded default 09012110
    const hsDsl = parseSimpleYaml(readFileSync(join(DIFY_DIR, "hs-fta-customs-co-workflow.dsl.yml"), "utf8"));
    const hsStartVar = hsDsl.workflow.graph.nodes
      .find((n) => String(n.id) === "1736000001001")
      .data.variables.find((v) => v.variable === "hs_code");
    assert.equal(hsStartVar.default, undefined, "hs_code Start field must not default to 09012110");

    // Verify tthc-dvcqg-drift-monitor Start as_of_date has no stale hardcoded default
    const tthcDsl = parseSimpleYaml(readFileSync(join(DIFY_DIR, "tthc-dvcqg-drift-monitor.dsl.yml"), "utf8"));
    const tthcDateVar = tthcDsl.workflow.graph.nodes
      .find((n) => String(n.id) === "1737000001001")
      .data.variables.find((v) => v.variable === "as_of_date");
    assert.equal(tthcDateVar.default, undefined, "TTHC as_of_date Start field must default dynamically to today in Asia/Ho_Chi_Minh");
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

    const badHsNorm = runPythonFunction(hsNormCode, ["", "ABC-999", "2026-07-01", "1000000000"]);
    assert.equal(badHsNorm.valid_input, false);

    const unresolvedSearch = runPythonFunction(hsResolveCode, ["", JSON.stringify({ items: [] })]);
    assert.equal(unresolvedSearch.resolved, false);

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

    // 3. E-Invoice 5M VND & strict fail-closed HOLD/WARN/ALLOW gate (including same_day_total_vnd split-invoice rules)
    const riskRaw = readFileSync(join(DIFY_DIR, "einvoice-mst-risk-gate.dsl.yml"), "utf8");
    const riskValCode = extractDifyPythonCodeByNodeId(riskRaw, "1738000001002");
    const riskEvalCode = extractDifyPythonCodeByNodeId(riskRaw, "1738000001006");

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
        applicable_regime: { gate4_approved: true, cashless_proof_required: "mandatory" },
        business_risk_summary: { overall_status: "no_adverse_record" },
      }),
      "",
      JSON.stringify({ overall_status: "no_adverse_record" }),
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
        applicable_regime: { gate4_approved: true, cashless_proof_required: "conditional_on_same_day_total" },
        business_risk_summary: { overall_status: "no_adverse_record" },
      }),
      JSON.stringify({ overall_status: "no_adverse_record" }),
      5000000,
      false,
      false,
      false,
    ]);
    assert.equal(omittedSdtWarnDify.decision, "WARN");

    const confirmedSmallAllowDify = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: { gate4_approved: true, cashless_proof_required: "recommended" },
        business_risk_summary: { overall_status: "no_adverse_record" },
      }),
      "",
      JSON.stringify({ overall_status: "no_adverse_record" }),
      5000000,
      false,
      true,
      false,
    ]);
    assert.equal(confirmedSmallAllowDify.decision, "ALLOW");

    const nullRegimeHold = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: null,
        business_risk_summary: { overall_status: "no_adverse_record" },
      }),
      "",
      JSON.stringify({ overall_status: "no_adverse_record" }),
      5000000,
      true,
      true,
      true,
    ]);
    assert.equal(nullRegimeHold.decision, "HOLD");

    const unverifiedBizHold = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: { gate4_approved: true },
        business_risk_summary: { overall_status: "no_adverse_record" },
      }),
      "",
      JSON.stringify({ overall_status: "status_unverified" }),
      5000000,
      true,
      true,
      true,
    ]);
    assert.equal(unverifiedBizHold.decision, "HOLD");

    const allowDecision = runPythonFunction(riskEvalCode, [
      JSON.stringify({
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: { gate4_approved: true, cashless_proof_required: "mandatory" },
        business_risk_summary: { overall_status: "no_adverse_record" },
      }),
      "",
      JSON.stringify({ overall_status: "no_adverse_record" }),
      5000000,
      true,
      true,
      true,
    ]);
    assert.equal(allowDecision.decision, "ALLOW");
    assert.equal(allowDecision.block_payment, false);

    // 4. Regulatory Impact: entity_profile + strict date range validation + VBHN separation
    const impRaw = readFileSync(join(DIFY_DIR, "regulatory-impact-precedents-templates.dsl.yml"), "utf8");
    const impNormCode = extractDifyPythonCodeByNodeId(impRaw, "1739000001002");
    const impSepCode = extractDifyPythonCodeByNodeId(impRaw, "1739000001008");

    const validImp = runPythonFunction(impNormCode, [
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
      "vn/nd/2020/123-2020-nd-cp",
      "2026-01-01",
      "2025-08-01",
      "sme",
      "an-le-so-08-2016-al",
      "curated:hdld-xac-dinh-thoi-han",
    ]);
    assert.equal(badRange.valid_input, false);

    const badDifySlug = runPythonFunction(impNormCode, [
      "vn/nd/2020/123-2020-nd-cp",
      "2025-05-01",
      "2025-07-01",
      "sme",
      "../invalid_slug",
      "curated:hdld-xac-dinh-thoi-han",
    ]);
    assert.equal(badDifySlug.valid_input, false);

    const badDifyTpl = runPythonFunction(impNormCode, [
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
        source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/08",
        summary: "Lãi suất quá hạn",
      }),
    ]);
    assert.equal(impOut.impact_ok, true);
    assert.equal(impOut.impact_level, "high");
    assert.equal(impOut.impact_basis, "mapped_obligations");
    assert.ok(impOut.added_obligations_text.includes("EINVOICE_POS_2025"));
    assert.ok(impOut.modified_obligations_text.includes("VAT_CASHLESS"));
    assert.ok(impOut.action_items_text.includes("70/2025/NĐ-CP"));
    assert.ok(impOut.warnings_text.includes("Rà soát"));
    assert.equal(impOut.operative_acts_text, "70/2025/NĐ-CP");
    assert.equal(impOut.vbhn_refs_text, "01/VBHN-BTC");
    assert.equal(impOut.verified_precedents_text, "Án lệ số 08/2016/AL");
    assert.ok(impOut.verified_precedent_detail_text.includes("https://anle.toaan.gov.vn/"));
    assert.equal(impOut.human_review_required, true);

    const spoofDetailOut = runPythonFunction(impSepCode, [
      JSON.stringify({ impact_level: "low", impact_basis: "diff_only", diff_summary: {} }),
      JSON.stringify({ items: [] }),
      JSON.stringify({ slug: "spoof", source_url: "https://evil.example.com/spoof" }),
    ]);
    assert.ok(spoofDetailOut.verified_precedent_detail_text.startsWith("None"));

    for (const marker of [
      "impact_level",
      "impact_basis",
      "added_obligations_text",
      "modified_obligations_text",
      "removed_obligations_text",
      "action_items_text",
      "warnings_text",
      "verified_precedent_detail_text",
    ]) {
      assert.ok(impRaw.includes(`1739000001008.${marker}`), `Impact LLM prompt missing ${marker}`);
    }
    assert.equal(impRaw.includes("{{#1739000001005.text#}}"), false, "Impact LLM prompt must not pass unverified raw get_precedent output");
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
    }
  });
});
