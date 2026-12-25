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

function assertCommonHygiene(raw, label) {
  assert.equal(RETIRED_HOST_RE.test(raw), false, `${label} must not reference retired law.dos.ai`);
  assert.equal(REAL_KEY_RE.test(raw), false, `${label} must not contain hardcoded dos_sk_ secrets`);
  assert.equal(TENANT_ORG_RE.test(raw), false, `${label} must never expose client-side tenant_org_id`);
  assert.equal(OBSOLETE_DVCQG_RE.test(raw), false, `${label} must not contain obsolete DVCQG codes`);
  assert.match(raw, /Not legal or tax advice/i, `${label} missing EN non-legal/non-tax disclaimer`);
  assert.match(raw, /Không phải tư vấn pháp lý hoặc thuế/i, `${label} missing VI non-legal/non-tax disclaimer`);
  assert.match(raw, /\bVBHN\b/, `${label} missing VBHN primary-source warning`);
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

  it("verifies Dify MCP connector YAML and OpenAPI 22-tool schema achieve 100% 22-tool parity against mcp/tools.json & openapi-v1.yaml", () => {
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

    const opIds = new Set();
    for (const [pathKey, methods] of Object.entries(oa.paths ?? {})) {
      assert.ok(
        CANONICAL_OPENAPI_PATHS.has(pathKey),
        `Dify OpenAPI 22-tool path ${pathKey} not found in docs/openapi-v1.yaml`
      );
      for (const op of Object.values(methods ?? {})) {
        if (op?.operationId) opIds.add(op.operationId);
      }
    }
    for (const toolName of CANONICAL_22_TOOLS) {
      assert.ok(opIds.has(toolName), `Dify OpenAPI 22-tool schema missing operationId for MCP tool ${toolName}`);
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

  it("executes HS/FTA customs duty & C/O comparison Code nodes (MFN vs EVFTA/ATIGA/CPTPP/RCEP)", async () => {
    const wf = JSON.parse(readFileSync(join(N8N_22_DIR, "hs-fta-customs-co-comparison.workflow.json"), "utf8"));
    const valNode = wf.nodes.find((n) => n.name === "Validate HS Input & Build MCP/REST Payloads");
    const cmpNode = wf.nodes.find((n) => n.name === "Compare MFN vs EVFTA/ATIGA/CPTPP/RCEP & C/O");

    const [valid] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { hs_code: "0901.21.10", as_of: "2026-07-01", cif_value_vnd: 1000000000 } } },
    });
    assert.equal(valid.json.valid_input, true);
    assert.equal(valid.json.hs_code, "09012110");
    assert.deepEqual(Array.from(valid.json.compare_regimes), ["MFN", "EVFTA", "ATIGA", "CPTPP", "RCEP"]);

    const [compared] = await runN8nCodeNode(cmpNode.parameters.jsCode, {
      nodes: { "Validate HS Input & Build MCP/REST Payloads": valid.json },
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
  });

  it("executes DVCQG TTHC & #545 Drift Monitor Code nodes (1.001193/1.004602/2.002043 & 01/2021 -> 168/2025)", async () => {
    const wf = JSON.parse(readFileSync(join(N8N_22_DIR, "tthc-dvcqg-drift-monitor.workflow.json"), "utf8"));
    const valNode = wf.nodes.find((n) => n.name === "Validate DVCQG Code & Build TTHC Drift Payloads");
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

    const [ctx2002043] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { code_or_slug: "2.002043", as_of_date: "2025-07-01" } } },
    });
    const [audited] = await runN8nCodeNode(auditNode.parameters.jsCode, {
      nodes: {
        "Validate DVCQG Code & Build TTHC Drift Payloads": ctx2002043.json,
        "Get DVCQG Procedure (GET /v1/law/procedures/{codeOrSlug})": {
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
        },
      },
      inputItem: { json: { statusCode: 200, body: { uri: "vn/nd/2021/01-2021-nd-cp", effectiveness_status: "expired" } } },
    });
    assert.equal(audited.json.ok, true);
    assert.equal(audited.json.has_drift_alert, true);
    assert.equal(audited.json.drifted_legal_bases[0].effectiveness_status, "expired");
    assert.equal(audited.json.drifted_legal_bases[0].replacement_doc_number, "168/2025/NĐ-CP");
    assert.equal(audited.json.drifted_legal_bases[0].replacement_effective_date, "2025-07-01");
  });

  it("executes E-Invoice & Supplier MST Pre-Posting Risk Gate Code nodes (Law 48/2024/QH15 5M VND & HOLD/WARN/ALLOW)", async () => {
    const wf = JSON.parse(readFileSync(join(N8N_22_DIR, "einvoice-mst-preposting-risk-gate.workflow.json"), "utf8"));
    const valNode = wf.nodes.find((n) => n.name === "Validate MST & Law 48/2024 5M VND Threshold");
    const evalNode = wf.nodes.find((n) => n.name === "Evaluate HOLD / WARN / ALLOW Pre-Posting Gate");

    // Post 2025-07-01 -> 5,000,000 VND threshold, missing cashless proof -> WARN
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
    assert.equal(warnRes.json.block_payment, false);

    // Adverse notice window -> HOLD
    const [holdRes] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxWarn.json,
        "Check Invoice Vendor Risk (POST /v1/law/risk/invoice-check)": {
          statusCode: 200,
          body: {
            temporal_verdict: "issued_during_adverse_notice_window",
            business_risk_summary: { overall_status: "adverse_bulletin_recorded" },
          },
        },
      },
      inputItem: { json: { statusCode: 200, body: { overall_status: "adverse_bulletin_recorded" } } },
    });
    assert.equal(holdRes.json.decision, "HOLD");
    assert.equal(holdRes.json.block_payment, true);

    // Clean vendor + cashless proof provided -> ALLOW
    const [ctxAllow] = await runN8nCodeNode(valNode.parameters.jsCode, {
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
    const [allowRes] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: {
        "Validate MST & Law 48/2024 5M VND Threshold": ctxAllow.json,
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
  });

  it("executes Regulatory Impact, Precedents & Templates Code nodes (22-tool parity, allowlist, VBHN separation)", async () => {
    const wf = JSON.parse(readFileSync(join(N8N_22_DIR, "regulatory-impact-precedents-templates.workflow.json"), "utf8"));
    const prepNode = wf.nodes.find((n) => n.name === "Prepare Allowlisted Impact, Precedent & Template Payloads");
    const aggNode = wf.nodes.find((n) => n.name === "Aggregate Impact, Verified Precedents & Templates (VBHN Separated)");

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

    const [agg] = await runN8nCodeNode(aggNode.parameters.jsCode, {
      nodes: {
        "Prepare Allowlisted Impact, Precedent & Template Payloads": prep.json,
        "Assess Regulatory Impact (POST /v1/law/compliance/impact)": {
          statusCode: 200,
          body: {
            impact_level: "high",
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
        "Get Precedent Detail (GET /v1/law/case-law/{slug})": { statusCode: 200, body: { slug: "an-le-so-08-2016-al" } },
        "Search Legal Templates (GET /v1/law/templates)": { statusCode: 200, body: { items: [{ id: "curated:hdld-xac-dinh-thoi-han" }] } },
      },
      inputItem: { json: { statusCode: 200, body: { id: "curated:hdld-xac-dinh-thoi-han" } } },
    });
    assert.equal(agg.json.operative_amending_acts.length, 1);
    assert.equal(agg.json.vbhn_reference_only_docs.length, 1);
    assert.equal(agg.json.verified_precedents.length, 1);
    assert.equal(agg.json.rejected_non_canonical_precedents, 1);
    assert.equal(agg.json.human_review_required, true);
  });
});

describe("Dify 22-Tool MCP DSL Workflows (workflows/dify/*.dsl.yml)", () => {
  it("parses all 4 new Dify DSL YAML workflows cleanly, checks graph integrity, secret env vars, and hygiene", () => {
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
  });

  it("executes embedded Python3 Code nodes across all 4 Dify DSL templates", () => {
    // 1. HS/FTA comparison
    const hsRaw = readFileSync(join(DIFY_DIR, "hs-fta-customs-co-workflow.dsl.yml"), "utf8");
    const hsCompareCode = extractDifyPythonCodeByNodeId(hsRaw, "1736000001005");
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
    assert.ok(hsOut.comparison_markdown.includes("ATIGA"));
    assert.ok(hsOut.comparison_markdown.includes("CPTPP"));
    assert.ok(hsOut.comparison_markdown.includes("RCEP"));

    // 2. TTHC #545 drift monitor
    const tthcRaw = readFileSync(join(DIFY_DIR, "tthc-dvcqg-drift-monitor.dsl.yml"), "utf8");
    const tthcAuditCode = extractDifyPythonCodeByNodeId(tthcRaw, "1737000001006");
    const tthcOut = runPythonFunction(tthcAuditCode, [
      JSON.stringify({
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
        legal_bases: [{ doc_number: "01/2021/NĐ-CP", effectiveness_status: "effective", drift_alert: false }],
      }),
      "2025-07-01",
    ]);
    assert.equal(tthcOut.has_drift_alert, true);
    assert.ok(tthcOut.drift_summary.includes("168/2025/NĐ-CP"));
    assert.ok(tthcOut.source_url.startsWith("https://dichvucong.gov.vn/"));

    // 3. E-Invoice 5M VND & HOLD/WARN/ALLOW gate
    const riskRaw = readFileSync(join(DIFY_DIR, "einvoice-mst-risk-gate.dsl.yml"), "utf8");
    const riskValCode = extractDifyPythonCodeByNodeId(riskRaw, "1738000001002");
    const riskEvalCode = extractDifyPythonCodeByNodeId(riskRaw, "1738000001006");
    const val5m = runPythonFunction(riskValCode, ["0101234567", "2025-07-01", 5000000, "false"]);
    assert.equal(val5m.valid_input, true);
    assert.equal(val5m.statutory_threshold_vnd, 5000000);
    assert.equal(val5m.cashless_proof_mandatory, true);

    const warnDecision = runPythonFunction(riskEvalCode, [
      JSON.stringify({ temporal_verdict: "no_notice_recorded_verify_directly", business_risk_summary: { overall_status: "no_adverse_record" } }),
      JSON.stringify({ overall_status: "no_adverse_record" }),
      5000000,
      true,
      false,
    ]);
    assert.equal(warnDecision.decision, "WARN");

    const holdDecision = runPythonFunction(riskEvalCode, [
      JSON.stringify({ temporal_verdict: "issued_during_adverse_notice_window", business_risk_summary: { overall_status: "adverse_bulletin_recorded" } }),
      JSON.stringify({ overall_status: "adverse_bulletin_recorded" }),
      5000000,
      true,
      true,
    ]);
    assert.equal(holdDecision.decision, "HOLD");
    assert.equal(holdDecision.block_payment, true);

    const allowDecision = runPythonFunction(riskEvalCode, [
      JSON.stringify({ temporal_verdict: "no_notice_recorded_verify_directly", business_risk_summary: { overall_status: "no_adverse_record" } }),
      JSON.stringify({ overall_status: "no_adverse_record" }),
      5000000,
      true,
      true,
    ]);
    assert.equal(allowDecision.decision, "ALLOW");
    assert.equal(allowDecision.block_payment, false);

    // 4. Regulatory Impact + VBHN separation + Precedents filter
    const impRaw = readFileSync(join(DIFY_DIR, "regulatory-impact-precedents-templates.dsl.yml"), "utf8");
    const impSepCode = extractDifyPythonCodeByNodeId(impRaw, "1739000001008");
    const impOut = runPythonFunction(impSepCode, [
      JSON.stringify({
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
    ]);
    assert.equal(impOut.operative_acts_text, "70/2025/NĐ-CP");
    assert.equal(impOut.vbhn_refs_text, "01/VBHN-BTC");
    assert.equal(impOut.verified_precedents_text, "Án lệ số 08/2016/AL");
    assert.equal(impOut.human_review_required, true);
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
