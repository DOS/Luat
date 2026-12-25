import assert from "node:assert/strict";
import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { parseSimpleYaml } from "../scripts/build-docs-site.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const N8N_DIR = join(REPO_ROOT, "workflows/n8n");
const MAKE_DIR = join(REPO_ROOT, "workflows/make");
const ZAPIER_DIR = join(REPO_ROOT, "workflows/zapier");
const GHA_DIR = join(REPO_ROOT, "workflows/github-actions");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const REAL_KEY_RE = /dos_sk_[A-Za-z0-9]{16,}/;
const TENANT_ORG_RE = /\btenant_org_id\b/;

function flattenMakeModules(flow) {
  const out = [];
  for (const mod of flow ?? []) {
    out.push(mod);
    if (Array.isArray(mod.routes)) {
      for (const route of mod.routes) {
        out.push(...flattenMakeModules(route.flow));
      }
    }
  }
  return out;
}

function collectStrings(value, out = []) {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value)) collectStrings(v, out);
  }
  return out;
}

function extractMakeExpressions(text) {
  const exprs = [];
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf("{{", i);
    if (start === -1) break;
    const end = text.indexOf("}}", start + 2);
    if (end === -1) break;
    exprs.push(text.slice(start + 2, end));
    i = end + 2;
  }
  return exprs;
}

function signWebhook(secret, timestamp, rawBody) {
  const hex = crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");
  return `v1=${hex}`;
}

async function withLoopbackServer(handler, fn) {
  const sockets = new Set();
  const server = createServer((req, res) => {
    void Promise.resolve(handler(req, res)).catch((err) => {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: {
            code: "INTERNAL_ERROR",
            message: err instanceof Error ? err.message : String(err),
          },
        })
      );
    });
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;
  try {
    return await fn(origin);
  } finally {
    for (const s of sockets) s.destroy();
    await new Promise((resolvePromise) => server.close(resolvePromise));
  }
}

function readRequestBody(req) {
  return new Promise((resolvePromise, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolvePromise(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function runN8nCodeNode(jsCode, { inputItem = {}, env = {}, nodes = {}, staticData = {}, binaryBuf = null } = {}) {
  const sandbox = {
    require: (mod) => {
      if (mod === "crypto" || mod === "node:crypto") return crypto;
      throw new Error(`Unexpected require('${mod}') in n8n code node`);
    },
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
    $getWorkflowStaticData: () => staticData,
  };

  const thisArg = {
    helpers: {
      getBinaryDataBuffer: async () => binaryBuf,
    },
  };

  const context = vm.createContext(sandbox);
  const runner = vm.runInContext(`(async function() {\n${jsCode}\n})`, context);
  return runner.call(thisArg);
}

async function runZapierCodeStep(code, inputData) {
  const sandbox = {
    require: (mod) => {
      if (mod === "crypto" || mod === "node:crypto") return crypto;
      throw new Error(`Unexpected require('${mod}') in Zapier code step`);
    },
    Buffer,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    fetch: globalThis.fetch,
    console,
    inputData: { ...inputData },
    output: undefined,
  };

  const context = vm.createContext(sandbox);
  vm.runInContext(code, context);
  return await sandbox.output;
}

describe("n8n legal automation workflows (workflows/n8n/)", () => {
  const impactWfPath = join(N8N_DIR, "regulatory-impact-and-precedents-watch.workflow.json");
  const riskWfPath = join(N8N_DIR, "invoice-vendor-risk-webhook.workflow.json");

  it("validates JSON structure, canonical endpoints, and hygiene for both new n8n workflows", () => {
    for (const file of [
      "regulatory-impact-and-precedents-watch.workflow.json",
      "invoice-vendor-risk-webhook.workflow.json",
      "README.md",
      "README.vi.md",
    ]) {
      const full = join(N8N_DIR, file);
      assert.ok(existsSync(full), `Missing workflows/n8n/${file}`);
      const raw = readFileSync(full, "utf8");
      assert.equal(RETIRED_HOST_RE.test(raw), false, `${file} must not reference law.dos.ai`);
      assert.equal(REAL_KEY_RE.test(raw), false, `${file} must not contain real dos_sk_ keys`);
      assert.equal(TENANT_ORG_RE.test(raw), false, `${file} must not expose tenant_org_id`);
    }

    const impactWf = JSON.parse(readFileSync(impactWfPath, "utf8"));
    const impactHttpUrls = impactWf.nodes
      .filter((n) => n.type === "n8n-nodes-base.httpRequest" && typeof n.parameters?.url === "string")
      .map((n) => `${n.parameters.method} ${n.parameters.url}`);
    assert.ok(
      impactHttpUrls.includes("POST https://api.dos.ai/v1/law/compliance/impact"),
      "n8n regulatory impact workflow must call POST https://api.dos.ai/v1/law/compliance/impact"
    );
    assert.ok(
      impactHttpUrls.includes("GET https://api.dos.ai/v1/law/case-law"),
      "n8n regulatory impact workflow must call GET https://api.dos.ai/v1/law/case-law"
    );

    const riskWf = JSON.parse(readFileSync(riskWfPath, "utf8"));
    const riskHttpUrls = riskWf.nodes
      .filter((n) => n.type === "n8n-nodes-base.httpRequest" && typeof n.parameters?.url === "string")
      .map((n) => `${n.parameters.method} ${n.parameters.url}`);
    assert.ok(
      riskHttpUrls.includes("POST https://api.dos.ai/v1/law/risk/invoice-check"),
      "n8n invoice risk workflow must call POST https://api.dos.ai/v1/law/risk/invoice-check"
    );
    assert.ok(
      riskHttpUrls.includes("POST https://api.dos.ai/v1/law/risk/lookup"),
      "n8n invoice risk workflow must call POST https://api.dos.ai/v1/law/risk/lookup"
    );
  });

  it("executes embedded JS Code nodes in regulatory-impact-and-precedents-watch.workflow.json via Node vm", async () => {
    const wf = JSON.parse(readFileSync(impactWfPath, "utf8"));
    const verifyNode = wf.nodes.find((n) => n.name === "Verify HMAC-SHA256 Signature");
    const prepareNode = wf.nodes.find((n) => n.name === "Prepare Impact & Precedents Queries");
    const formatNode = wf.nodes.find((n) => n.name === "Format Compliance & Precedents Alert");
    assert.ok(verifyNode?.parameters?.jsCode);
    assert.ok(prepareNode?.parameters?.jsCode);
    assert.ok(formatNode?.parameters?.jsCode);

    const secret = "whsec_live_test_secret_1234567890";
    const nowSec = Math.floor(Date.now() / 1000);
    const deliveryId = "11111111-2222-4333-8444-555555555555";
    const eventPayload = {
      event_type: "legal.document.amended",
      doc_uri: "vn/nd/2020/123-2020-nd-cp",
      doc_number: "123/2020/NĐ-CP",
      effective_from: "2025-06-01",
      domains: ["tax", "einvoice"],
    };
    const rawBody = JSON.stringify(eventPayload);
    const validSig = signWebhook(secret, nowSec, rawBody);
    const staticData = {};

    // 1. Valid HMAC
    const [okRes] = await runN8nCodeNode(verifyNode.parameters.jsCode, {
      env: { DOS_WEBHOOK_SECRET: secret },
      staticData,
      inputItem: {
        json: {
          rawBody,
          headers: {
            "x-dos-legal-timestamp": String(nowSec),
            "x-dos-legal-delivery-id": deliveryId,
            "x-dos-legal-signature": validSig,
          },
        },
      },
    });
    assert.equal(okRes.json.valid, true);
    assert.equal(okRes.json.is_duplicate, false);
    assert.equal(okRes.json.delivery_id, deliveryId);

    // 2. Duplicate delivery dedup
    const [dupRes] = await runN8nCodeNode(verifyNode.parameters.jsCode, {
      env: { DOS_WEBHOOK_SECRET: secret },
      staticData,
      inputItem: {
        json: {
          rawBody,
          headers: {
            "x-dos-legal-timestamp": String(nowSec),
            "x-dos-legal-delivery-id": deliveryId,
            "x-dos-legal-signature": validSig,
          },
        },
      },
    });
    assert.equal(dupRes.json.valid, true);
    assert.equal(dupRes.json.is_duplicate, true);

    // 3. Invalid HMAC signature
    const [badSigRes] = await runN8nCodeNode(verifyNode.parameters.jsCode, {
      env: { DOS_WEBHOOK_SECRET: secret },
      inputItem: {
        json: {
          rawBody,
          headers: {
            "x-dos-legal-timestamp": String(nowSec),
            "x-dos-legal-delivery-id": "22222222-2222-4333-8444-555555555555",
            "x-dos-legal-signature": `v1=${"0".repeat(64)}`,
          },
        },
      },
    });
    assert.equal(badSigRes.json.valid, false);
    assert.equal(badSigRes.json.code, "WEBHOOK_SIGNATURE_INVALID");

    // 4. Replay expired (>300s)
    const staleTs = nowSec - 600;
    const [replayRes] = await runN8nCodeNode(verifyNode.parameters.jsCode, {
      env: { DOS_WEBHOOK_SECRET: secret },
      inputItem: {
        json: {
          rawBody,
          headers: {
            "x-dos-legal-timestamp": String(staleTs),
            "x-dos-legal-delivery-id": "33333333-2222-4333-8444-555555555555",
            "x-dos-legal-signature": signWebhook(secret, staleTs, rawBody),
          },
        },
      },
    });
    assert.equal(replayRes.json.valid, false);
    assert.equal(replayRes.json.code, "WEBHOOK_REPLAY_EXPIRED");

    // 5. Prepare Impact & Precedents Queries
    const [prepRes] = await runN8nCodeNode(prepareNode.parameters.jsCode, {
      env: { DOS_ENTITY_TYPE: "sme" },
      nodes: {
        "Verify HMAC-SHA256 Signature": okRes.json,
      },
    });
    assert.equal(prepRes.json.has_target_uri, true);
    assert.equal(prepRes.json.case_law_doc_uri, "vn/nd/2020/123-2020-nd-cp");
    assert.equal(prepRes.json.impact_request.date_b, "2025-06-01");

    // 6. Format Compliance & Precedents Alert (VBHN separation + Án lệ canonical URL filter + unmapped_text_change)
    const [fmtRes] = await runN8nCodeNode(formatNode.parameters.jsCode, {
      nodes: {
        "Verify HMAC-SHA256 Signature": okRes.json,
        "Prepare Impact & Precedents Queries": prepRes.json,
        "Assess Regulatory Impact (POST /compliance/impact)": {
          statusCode: 200,
          body: {
            target_uri: "vn/nd/2020/123-2020-nd-cp",
            date_a: "2025-05-02",
            date_b: "2025-06-01",
            impact_level: "high",
            impact_basis: "unmapped_text_change",
            added_obligations: [],
            modified_obligations: [],
            removed_obligations: [],
            action_items: ["Rà soát mẫu hóa đơn điện tử theo Nghị định 70/2025/NĐ-CP"],
            diff_summary: {
              operative_amending_acts: [
                { doc_uri: "vn/nd/2025/70-2025-nd-cp", doc_number: "70/2025/NĐ-CP", effective_date: "2025-06-01" },
                { doc_uri: "vn/vbhn/2025/01-vbhn-btc", doc_number: "01/VBHN-BTC", effective_date: "2025-06-15" },
              ],
            },
          },
        },
        "Search Linked Precedents (GET /case-law)": {
          statusCode: 200,
          body: {
            items: [
              {
                precedent_number: "Án lệ số 08/2016/AL",
                title: "Về xác định lãi suất quá hạn",
                status: "active",
                source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND008",
              },
              {
                precedent_number: "Fake Precedent",
                title: "Spoofed",
                status: "active",
                source_url: "https://evil.example.com/fake",
              },
            ],
          },
        },
      },
    });
    assert.equal(fmtRes.json.human_review_required, true);
    assert.equal(fmtRes.json.operative_amending_acts.length, 1);
    assert.equal(fmtRes.json.operative_amending_acts[0].doc_uri, "vn/nd/2025/70-2025-nd-cp");
    assert.equal(fmtRes.json.consolidated_references.length, 1);
    assert.equal(fmtRes.json.consolidated_references[0].doc_uri, "vn/vbhn/2025/01-vbhn-btc");
    assert.equal(fmtRes.json.precedents.length, 1);
    assert.equal(fmtRes.json.rejected_non_canonical_precedents, 1);
    assert.ok(fmtRes.json.warnings.some((w) => w.includes("unmapped_text_change")));
    assert.ok(fmtRes.json.alert_text.includes("70/2025/NĐ-CP"));
    assert.ok(fmtRes.json.alert_text.includes("VBHN"));
    assert.ok(fmtRes.json.alert_text.includes("Án lệ số 08/2016/AL"));
  });

  it("executes embedded JS Code nodes in invoice-vendor-risk-webhook.workflow.json via Node vm", async () => {
    const wf = JSON.parse(readFileSync(riskWfPath, "utf8"));
    const validateNode = wf.nodes.find((n) => n.name === "Validate MST & Route Check Mode");
    const evalNode = wf.nodes.find((n) => n.name === "Evaluate Risk & Fail-Closed Payment Gate");
    assert.ok(validateNode?.parameters?.jsCode);
    assert.ok(evalNode?.parameters?.jsCode);

    // 1. Valid 10-digit MST + invoice_date -> invoice mode
    const [validInv] = await runN8nCodeNode(validateNode.parameters.jsCode, {
      inputItem: {
        json: {
          body: {
            tax_code: "0101234567",
            invoice_date: "2026-07-15",
            invoice_amount_vnd: 12000000,
            invoice_type: "vat_einvoice",
          },
        },
      },
    });
    assert.equal(validInv.json.valid_input, true);
    assert.equal(validInv.json.check_mode, "invoice");

    // 2. Valid 12-digit CCCD HKD -> business mode when no invoice fields
    const [validCccd] = await runN8nCodeNode(validateNode.parameters.jsCode, {
      inputItem: { json: { body: { tax_code: "001090012345" } } },
    });
    assert.equal(validCccd.json.valid_input, true);
    assert.equal(validCccd.json.check_mode, "business");

    // 3. Invalid MST -> fail-closed HOLD
    const [badMst] = await runN8nCodeNode(validateNode.parameters.jsCode, {
      inputItem: { json: { body: { tax_code: "ABC-123" } } },
    });
    assert.equal(badMst.json.valid_input, false);
    assert.equal(badMst.json.block_payment, true);
    assert.equal(badMst.json.decision, "HOLD");

    // 4. Evaluate CRITICAL adverse notice window -> HOLD
    const [critRes] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: { "Validate MST & Route Check Mode": validInv.json },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            temporal_verdict: "issued_during_adverse_notice_window",
            business_risk_summary: { overall_status: "adverse_bulletin_recorded" },
            triggering_notices: [{ notice_type: "tax_high_risk_invoice", notice_number: "TB-01" }],
          },
        },
      },
    });
    assert.equal(critRes.json.risk_level, "CRITICAL");
    assert.equal(critRes.json.decision, "HOLD");
    assert.equal(critRes.json.block_payment, true);

    // 5. Evaluate non-2xx HTTP 503 -> fail-closed CRITICAL/HOLD
    const [errRes] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: { "Validate MST & Route Check Mode": validInv.json },
      inputItem: {
        json: {
          statusCode: 503,
          body: { error: { code: "SERVICE_UNAVAILABLE" } },
        },
      },
    });
    assert.equal(errRes.json.risk_level, "CRITICAL");
    assert.equal(errRes.json.decision, "HOLD");
    assert.equal(errRes.json.block_payment, true);
    assert.equal(errRes.json.fail_closed_reason, "upstream_http_503");

    // 6. Evaluate clean ALLOW
    const [allowRes] = await runN8nCodeNode(evalNode.parameters.jsCode, {
      nodes: { "Validate MST & Route Check Mode": validInv.json },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            temporal_verdict: "no_notice_recorded_verify_directly",
            business_risk_summary: { overall_status: "no_adverse_record" },
            applicable_regime: { gate4_approved: true, cashless_threshold_vnd: 5000000 },
          },
        },
      },
    });
    assert.equal(allowRes.json.risk_level, "LOW");
    assert.equal(allowRes.json.decision, "ALLOW");
    assert.equal(allowRes.json.block_payment, false);
  });
});

describe("Make.com new legal automation blueprints (workflows/make/)", () => {
  const newBlueprints = [
    "regulatory-impact-and-precedents-watch.blueprint.json",
    "invoice-vendor-risk-check.blueprint.json",
  ];

  for (const file of newBlueprints) {
    it(`validates ${file} structure, unique IDs, IML syntax, escapeJSON, handleErrors: false, and fail-closed branches`, () => {
      const full = join(MAKE_DIR, file);
      assert.ok(existsSync(full), `Missing workflows/make/${file}`);
      const raw = readFileSync(full, "utf8");
      assert.equal(RETIRED_HOST_RE.test(raw), false, `${file} must not reference law.dos.ai`);
      assert.equal(REAL_KEY_RE.test(raw), false, `${file} must not contain real dos_sk_ keys`);
      assert.equal(TENANT_ORG_RE.test(raw), false, `${file} must not expose tenant_org_id`);

      const bp = JSON.parse(raw);
      assert.equal(bp.metadata?.version, 1, `${file} must declare metadata.version === 1`);
      const modules = flattenMakeModules(bp.flow);
      assert.ok(modules.length >= 8, `${file} must have >= 8 modules`);

      const ids = modules.map((m) => m.id);
      assert.equal(new Set(ids).size, ids.length, `${file} module IDs must be unique`);
      for (const id of ids) {
        assert.equal(Number.isInteger(id) && id > 0, true, `${file} module ID must be positive integer`);
      }

      // Zero '+' string concatenation inside Make IML {{...}}
      for (const s of collectStrings(bp.flow)) {
        for (const expr of extractMakeExpressions(s)) {
          assert.equal(
            /["']\s*\+|\+\s*["']/.test(expr),
            false,
            `${file} Make IML must not use '+' string concat: {{${expr}}}`
          );
        }
      }

      // All HTTP modules must set handleErrors: false
      const httpMods = modules.filter((m) => m.module === "http:ActionSendData");
      assert.ok(httpMods.length >= 1, `${file} must contain HTTP modules`);
      for (const hm of httpMods) {
        assert.equal(
          hm.parameters?.handleErrors,
          false,
          `${file} HTTP module ${hm.id} must set handleErrors: false`
        );
      }

      // Must use escapeJSON(...) for JSON payload interpolation
      assert.ok(raw.includes("escapeJSON("), `${file} must use escapeJSON(...)`);

      // Must contain fallback fail-closed route(s)
      const fallbacks = modules.filter((m) => m.filter?.fallback === true);
      assert.ok(fallbacks.length >= 1, `${file} must define at least one fail-closed fallback route`);
    });
  }

  it("verifies canonical DOS Legal Core REST endpoints in both new Make blueprints", () => {
    const impactBp = JSON.parse(
      readFileSync(join(MAKE_DIR, "regulatory-impact-and-precedents-watch.blueprint.json"), "utf8")
    );
    const impactUrls = flattenMakeModules(impactBp.flow)
      .filter((m) => m.module === "http:ActionSendData")
      .map((m) => `${String(m.mapper?.method).toUpperCase()} ${m.mapper?.url}`);
    assert.ok(impactUrls.includes("POST https://api.dos.ai/v1/law/compliance/impact"));
    assert.ok(impactUrls.includes("GET https://api.dos.ai/v1/law/case-law"));

    const riskBp = JSON.parse(
      readFileSync(join(MAKE_DIR, "invoice-vendor-risk-check.blueprint.json"), "utf8")
    );
    const riskUrls = flattenMakeModules(riskBp.flow)
      .filter((m) => m.module === "http:ActionSendData")
      .map((m) => `${String(m.mapper?.method).toUpperCase()} ${m.mapper?.url}`);
    assert.ok(riskUrls.includes("POST https://api.dos.ai/v1/law/risk/invoice-check"));
  });
});

describe("Zapier legal automation templates & Code steps (workflows/zapier/)", () => {
  it("validates Zapier JSON manifests, CLI schema, and hygiene", () => {
    const files = [
      "legal-watch-precedents-zap.json",
      "invoice-vendor-risk-zap.json",
      "dos-law-zapier-cli-schema.json",
      "README.md",
      "README.vi.md",
      "code-steps/verify-webhook-and-enrich.js",
      "code-steps/check-invoice-vendor-risk.js",
    ];
    for (const rel of files) {
      const full = join(ZAPIER_DIR, rel);
      assert.ok(existsSync(full), `Missing workflows/zapier/${rel}`);
      const raw = readFileSync(full, "utf8");
      assert.equal(RETIRED_HOST_RE.test(raw), false, `${rel} must not reference law.dos.ai`);
      assert.equal(REAL_KEY_RE.test(raw), false, `${rel} must not contain real dos_sk_ keys`);
      assert.equal(TENANT_ORG_RE.test(raw), false, `${rel} must not expose tenant_org_id`);
      if (rel.endsWith(".json")) {
        assert.doesNotThrow(() => JSON.parse(raw), `${rel} must be valid JSON`);
      }
    }

    const cliSchema = JSON.parse(readFileSync(join(ZAPIER_DIR, "dos-law-zapier-cli-schema.json"), "utf8"));
    assert.equal(cliSchema.base_url, "https://api.dos.ai/v1/law");
    assert.equal(cliSchema.creates?.assess_regulatory_impact?.operation?.method, "POST");
    assert.equal(cliSchema.creates?.search_case_law_precedents?.operation?.method, "GET");
    assert.equal(cliSchema.creates?.check_invoice_vendor_risk?.operation?.method, "POST");
    assert.equal(cliSchema.creates?.check_business_risk?.operation?.method, "POST");
  });

  it("executes code-steps/verify-webhook-and-enrich.js via Node vm against a loopback mock server", async () => {
    const code = readFileSync(join(ZAPIER_DIR, "code-steps/verify-webhook-and-enrich.js"), "utf8");
    const secret = "whsec_zapier_test_secret_987654321";
    const apiKey = "dos_sk_test_mock_key_0001";
    const nowSec = 1766200000;
    const deliveryId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const eventBody = JSON.stringify({
      event_type: "legal.obligation.impacted",
      doc_uri: "vn/nd/2020/123-2020-nd-cp",
      doc_number: "123/2020/NĐ-CP",
      effective_from: "2025-06-01",
      domains: ["tax", "einvoice"],
    });
    const validSig = signWebhook(secret, nowSec, eventBody);

    await withLoopbackServer(
      async (req, res) => {
        const url = new URL(req.url, "http://127.0.0.1");
        assert.equal(req.headers.authorization, `Bearer ${apiKey}`);
        if (req.method === "POST" && url.pathname === "/v1/law/compliance/impact") {
          const body = JSON.parse(await readRequestBody(req));
          assert.equal(body.doc_uri, "vn/nd/2020/123-2020-nd-cp");
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              target_uri: "vn/nd/2020/123-2020-nd-cp",
              impact_level: "high",
              impact_basis: "mapped_obligations",
              human_review_required: true,
              action_items: ["Cập nhật quy trình phát hành hóa đơn điện tử"],
              diff_summary: {
                operative_amending_acts: [
                  { doc_uri: "vn/nd/2025/70-2025-nd-cp", doc_number: "70/2025/NĐ-CP" },
                ],
                consolidated_source_doc_uri: "vn/vbhn/2025/02-vbhn-btc",
                consolidated_source_doc_number: "02/VBHN-BTC",
              },
            })
          );
          return;
        }
        if (req.method === "GET" && url.pathname === "/v1/law/case-law") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              total: 2,
              items: [
                {
                  precedent_number: "Án lệ số 56/2022/AL",
                  title: "Về giải quyết tranh chấp hợp đồng",
                  status: "active",
                  source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND056",
                },
                {
                  precedent_number: "Spoofed",
                  title: "Untrusted URL",
                  status: "active",
                  source_url: "https://untrusted.example.com/anle",
                },
              ],
            })
          );
          return;
        }
        res.writeHead(404);
        res.end();
      },
      async (origin) => {
        // 1. Happy path: valid HMAC + VBHN separation + Án lệ filtering
        const res = await runZapierCodeStep(code, {
          raw_body: eventBody,
          x_dos_legal_timestamp: String(nowSec),
          x_dos_legal_delivery_id: deliveryId,
          x_dos_legal_signature: validSig,
          webhook_secret: secret,
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
          now_epoch_seconds: String(nowSec),
        });
        assert.equal(res.valid, true);
        assert.equal(res.should_notify, true);
        assert.equal(res.impact_level, "high");
        assert.ok(res.operative_amending_docs.includes("70/2025/NĐ-CP"));
        assert.equal(res.operative_amending_docs.includes("VBHN"), false);
        assert.ok(res.consolidated_vbhn_source.includes("02/VBHN-BTC"));
        assert.equal(res.precedent_count, 1);
        assert.equal(res.active_precedent_count, 1);
        assert.ok(res.anle_urls.startsWith("https://anle.toaan.gov.vn/"));
        assert.ok(res.enrichment_warnings.includes("rejected_unverified_precedents:1"));

        // 2. Replay rejection (>300s)
        const replayTs = nowSec - 450;
        const replayRes = await runZapierCodeStep(code, {
          raw_body: eventBody,
          x_dos_legal_timestamp: String(replayTs),
          x_dos_legal_delivery_id: deliveryId,
          x_dos_legal_signature: signWebhook(secret, replayTs, eventBody),
          webhook_secret: secret,
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
          now_epoch_seconds: String(nowSec),
        });
        assert.equal(replayRes.valid, false);
        assert.equal(replayRes.code, "WEBHOOK_REPLAY_EXPIRED");

        // 3. Bad signature rejection
        const badSigRes = await runZapierCodeStep(code, {
          raw_body: eventBody,
          x_dos_legal_timestamp: String(nowSec),
          x_dos_legal_delivery_id: deliveryId,
          x_dos_legal_signature: `v1=${"f".repeat(64)}`,
          webhook_secret: secret,
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
          now_epoch_seconds: String(nowSec),
        });
        assert.equal(badSigRes.valid, false);
        assert.equal(badSigRes.code, "WEBHOOK_SIGNATURE_INVALID");

        // 4. Short secret rejection
        const shortSecretRes = await runZapierCodeStep(code, {
          raw_body: eventBody,
          x_dos_legal_timestamp: String(nowSec),
          x_dos_legal_delivery_id: deliveryId,
          x_dos_legal_signature: validSig,
          webhook_secret: "short",
          api_key: apiKey,
          now_epoch_seconds: String(nowSec),
        });
        assert.equal(shortSecretRes.valid, false);
        assert.equal(shortSecretRes.code, "WEBHOOK_SIGNATURE_INVALID");
      }
    );
  });

  it("executes code-steps/check-invoice-vendor-risk.js via Node vm against a loopback mock server", async () => {
    const code = readFileSync(join(ZAPIER_DIR, "code-steps/check-invoice-vendor-risk.js"), "utf8");
    const apiKey = "dos_sk_test_mock_key_0002";

    await withLoopbackServer(
      async (req, res) => {
        const url = new URL(req.url, "http://127.0.0.1");
        assert.equal(req.method, "POST", "Zapier risk checker must strictly use POST JSON");
        const body = JSON.parse(await readRequestBody(req));

        if (url.pathname === "/v1/law/risk/invoice-check") {
          if (body.tax_code === "0101234567") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                tax_code: body.tax_code,
                temporal_verdict: "issued_before_notice",
                applicable_regime: { cashless_proof_required: "mandatory", cashless_threshold_vnd: 5000000 },
                business_risk_summary: {
                  overall_status: "adverse_bulletin_recorded",
                  entity_profile: { official_name: "Cong ty ABC", tax_status_code: "00" },
                },
              })
            );
            return;
          }
          if (body.tax_code === "0109999999") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                tax_code: body.tax_code,
                temporal_verdict: "issued_during_adverse_notice_window",
                triggering_notices: [{ notice_type: "tax_high_risk_invoice" }],
                business_risk_summary: {
                  overall_status: "adverse_bulletin_recorded",
                  entity_profile: { official_name: "Cong ty Risk", tax_status_code: "06" },
                },
              })
            );
            return;
          }
          if (body.tax_code === "0105030000") {
            res.writeHead(503, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: { code: "SERVICE_UNAVAILABLE" } }));
            return;
          }
        }

        if (url.pathname === "/v1/law/risk/lookup") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              tax_code: body.tax_code,
              overall_status: "no_adverse_record",
              entity_profile: { official_name: "Cong ty Sach", tax_status_code: "00" },
              confirmed_signals: [],
            })
          );
          return;
        }

        res.writeHead(404);
        res.end();
      },
      async (origin) => {
        // 1. Invalid MST -> fail-closed HOLD
        const badMst = await runZapierCodeStep(code, {
          tax_code: "INVALID",
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
        });
        assert.equal(badMst.valid, false);
        assert.equal(badMst.decision, "HOLD");
        assert.equal(badMst.block_payment, true);

        // 2. issued_before_notice -> MEDIUM / REVIEW (not overridden by later vendor signal)
        const preNotice = await runZapierCodeStep(code, {
          tax_code: "0101234567",
          invoice_date: "2025-01-10",
          invoice_amount_vnd: "12.000.000",
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
        });
        assert.equal(preNotice.valid, true);
        assert.equal(preNotice.risk_level, "MEDIUM");
        assert.equal(preNotice.decision, "REVIEW");
        assert.equal(preNotice.block_payment, false);
        assert.equal(preNotice.endpoint_used, "/risk/invoice-check");

        // 3. issued_during_adverse_notice_window -> CRITICAL / HOLD
        const crit = await runZapierCodeStep(code, {
          tax_code: "0109999999",
          invoice_date: "2026-07-15",
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
        });
        assert.equal(crit.valid, true);
        assert.equal(crit.risk_level, "CRITICAL");
        assert.equal(crit.decision, "HOLD");
        assert.equal(crit.block_payment, true);

        // 4. Non-2xx (503) -> fail-closed HOLD
        const err503 = await runZapierCodeStep(code, {
          tax_code: "0105030000",
          invoice_date: "2026-07-15",
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
        });
        assert.equal(err503.valid, false);
        assert.equal(err503.decision, "HOLD");
        assert.equal(err503.block_payment, true);

        // 5. Business lookup without invoice_date -> POST /risk/lookup ALLOW
        const cleanLookup = await runZapierCodeStep(code, {
          tax_code: "0101234567-001",
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
        });
        assert.equal(cleanLookup.valid, true);
        assert.equal(cleanLookup.risk_level, "LOW");
        assert.equal(cleanLookup.decision, "ALLOW");
        assert.equal(cleanLookup.block_payment, false);
        assert.equal(cleanLookup.endpoint_used, "/risk/lookup");
      }
    );
  });
});

describe("GitHub Actions reusable workflow templates (workflows/github-actions/)", () => {
  it("validates YAML structure, least-privilege permissions, and hygiene for both workflow templates", () => {
    const expectedFiles = [
      "weekly-legal-watch-digest.yml",
      "pr-vendor-risk-and-citation-gate.yml",
      "README.md",
      "README.vi.md",
    ];
    for (const file of expectedFiles) {
      const full = join(GHA_DIR, file);
      assert.ok(existsSync(full), `Missing workflows/github-actions/${file}`);
      const raw = readFileSync(full, "utf8");
      assert.equal(RETIRED_HOST_RE.test(raw), false, `${file} must not reference law.dos.ai`);
      assert.equal(REAL_KEY_RE.test(raw), false, `${file} must not contain real dos_sk_ keys`);
      assert.equal(TENANT_ORG_RE.test(raw), false, `${file} must not expose tenant_org_id`);
    }

    const digestRaw = readFileSync(join(GHA_DIR, "weekly-legal-watch-digest.yml"), "utf8");
    const digestYaml = parseSimpleYaml(digestRaw);
    assert.equal(digestYaml?.permissions?.contents, "read");
    assert.equal(digestYaml?.permissions?.issues, "write");
    assert.ok(digestRaw.includes("DOS/Luat/actions/legal-watch-digest@v0.47.0"));
    assert.ok(digestRaw.includes("https://api.dos.ai/v1/law"));

    const gateRaw = readFileSync(join(GHA_DIR, "pr-vendor-risk-and-citation-gate.yml"), "utf8");
    const gateYaml = parseSimpleYaml(gateRaw);
    assert.equal(gateYaml?.permissions?.contents, "read");
    assert.equal(gateYaml?.permissions?.issues, undefined);
    assert.ok(gateRaw.includes("DOS/Luat/actions/audit-citations@v0.47.0"));
    assert.ok(gateRaw.includes("DOS/Luat/actions/vendor-risk-gate@v0.47.0"));
    assert.ok(gateRaw.includes("https://api.dos.ai/v1/law"));
  });
});

describe("HS Code & FTA customs duty workflow templates (n8n, Make, Zapier)", () => {
  it("validates and executes n8n hs-code-fta-tariff-lookup.workflow.json via Node vm", async () => {
    const hsWfPath = join(N8N_DIR, "hs-code-fta-tariff-lookup.workflow.json");
    assert.ok(existsSync(hsWfPath), "Missing workflows/n8n/hs-code-fta-tariff-lookup.workflow.json");
    const raw = readFileSync(hsWfPath, "utf8");
    assert.equal(RETIRED_HOST_RE.test(raw), false);
    assert.equal(REAL_KEY_RE.test(raw), false);
    assert.equal(TENANT_ORG_RE.test(raw), false);

    const wf = JSON.parse(raw);
    const valNode = wf.nodes.find((n) => n.name === "Validate HS Input & Route Mode");
    const fmtNode = wf.nodes.find((n) => n.name === "Format HS & FTA Customs Summary");
    const respNode = wf.nodes.find((n) => n.name === "Respond HS & FTA Result");
    assert.ok(valNode?.parameters?.jsCode);
    assert.ok(fmtNode?.parameters?.jsCode);
    assert.ok(String(respNode?.parameters?.options?.responseCode).includes("$json.ok"));

    // 1. Valid calculate mode
    const [calcRes] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: {
        json: {
          body: {
            hs_code: "0901.21.10",
            cif_value: 10000,
            currency: "USD",
            exchange_rate_vnd: 25400,
            regime: "evfta",
            as_of: "2026-12-20",
          },
        },
      },
    });
    assert.equal(calcRes.json.valid_input, true);
    assert.equal(calcRes.json.mode, "calculate");
    assert.equal(calcRes.json.hs_code, "09012110");

    // 2. Reject ambiguous Vietnamese thousands dot-grouping ("150.000", "25.400") & USD missing FX
    const [badCif] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { hs_code: "09012110", cif_value: "150.000" } } },
    });
    assert.equal(badCif.json.valid_input, false);
    assert.equal(badCif.json.error_code, "INVALID_CIF_VALUE");

    const [badFx] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { hs_code: "09012110", cif_value: 1000, currency: "USD", exchange_rate_vnd: "25.400" } } },
    });
    assert.equal(badFx.json.valid_input, false);
    assert.equal(badFx.json.error_code, "INVALID_EXCHANGE_RATE");

    const [missingFx] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { hs_code: "09012110", cif_value: 1000, currency: "USD" } } },
    });
    assert.equal(missingFx.json.valid_input, false);
    assert.equal(missingFx.json.error_code, "MISSING_EXCHANGE_RATE");

    const [badDate] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { hs_code: "09012110", as_of: "2026-02-31" } } },
    });
    assert.equal(badDate.json.valid_input, false);
    assert.equal(badDate.json.error_code, "INVALID_AS_OF_DATE");

    // 3. Detail & search modes
    const [detRes] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { hs_code: "0901.21.10", regime: "MFN" } } },
    });
    assert.equal(detRes.json.valid_input, true);
    assert.equal(detRes.json.mode, "detail");

    const [searchRes] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { q: "cà phê rang", chapter: "09" } } },
    });
    assert.equal(searchRes.json.valid_input, true);
    assert.equal(searchRes.json.mode, "search");

    // 4. Format summary handles null sct_rate_pct as N/A and includes bilingual disclaimers
    const [fmtOk] = await runN8nCodeNode(fmtNode.parameters.jsCode, {
      nodes: { "Validate HS Input & Route Mode": calcRes.json },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            hs_code: "09012110",
            code_formatted: "0901.21.10",
            regime: "EVFTA",
            cif_value_vnd: 254000000,
            import_duty_vnd: 0,
            sct_rate_pct: null,
            sct_vnd: 0,
            vat_vnd: 25400000,
            total_tax_vnd: 25400000,
            landed_cost_vnd: 279400000,
          },
        },
      },
    });
    assert.equal(fmtOk.json.ok, true);
    assert.ok(fmtOk.json.summary_vi.includes("Thuế TTĐB (N/A)"));
    assert.ok(fmtOk.json.disclaimer.en.includes("Not legal advice"));
    assert.ok(fmtOk.json.disclaimer.vi.includes("Không phải tư vấn pháp lý"));

    // 5. Upstream 503 fails closed
    const [fmtErr] = await runN8nCodeNode(fmtNode.parameters.jsCode, {
      nodes: { "Validate HS Input & Route Mode": calcRes.json },
      inputItem: { json: { statusCode: 503, body: { error: { code: "SERVICE_UNAVAILABLE" } } } },
    });
    assert.equal(fmtErr.json.ok, false);
    assert.equal(fmtErr.json.upstream_status, 503);
  });

  it("validates Make hs-code-fta-tariff-lookup.blueprint.json structure, filters, qs, body, and hygiene", () => {
    const bpPath = join(MAKE_DIR, "hs-code-fta-tariff-lookup.blueprint.json");
    assert.ok(existsSync(bpPath), "Missing workflows/make/hs-code-fta-tariff-lookup.blueprint.json");
    const raw = readFileSync(bpPath, "utf8");
    assert.equal(RETIRED_HOST_RE.test(raw), false);
    assert.equal(REAL_KEY_RE.test(raw), false);
    assert.equal(TENANT_ORG_RE.test(raw), false);

    const bp = JSON.parse(raw);
    assert.equal(bp.metadata?.version, 1);
    const modules = flattenMakeModules(bp.flow);
    assert.ok(modules.length >= 10);
    const ids = modules.map((m) => m.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const s of collectStrings(bp.flow)) {
      for (const expr of extractMakeExpressions(s)) {
        assert.equal(/["']\s*\+|\+\s*["']/.test(expr), false, `IML must not use '+' concat: {{${expr}}}`);
      }
    }
    const httpMods = modules.filter((m) => m.module === "http:ActionSendData");
    assert.equal(httpMods.length, 2);
    for (const hm of httpMods) assert.equal(hm.parameters?.handleErrors, false);
    assert.ok(raw.includes("escapeJSON("));
    assert.ok(modules.some((m) => m.module === "json:TransformToJSON"));
    assert.ok(modules.filter((m) => m.filter?.fallback === true).length >= 2);

    const calcMod = httpMods.find((m) => m.mapper?.url === "https://api.dos.ai/v1/law/hs-codes/calculate");
    const searchMod = httpMods.find((m) => typeof m.mapper?.url === "string" && m.mapper.url.startsWith("https://api.dos.ai/v1/law/hs-codes?"));
    assert.ok(calcMod && searchMod);
    assert.ok(calcMod.mapper.data.includes("vat_clause"));
    assert.ok(calcMod.mapper.data.includes("sct_clause"));
    assert.ok(calcMod.mapper.data.includes("as_of_clause"));
    assert.equal(searchMod.mapper.qs.length, 0, "Make search must not send blank regime/as_of in qs");
    assert.ok(searchMod.mapper.url.includes("2.search_regime_qs") && searchMod.mapper.url.includes("2.search_as_of_qs"));
    assert.equal(raw.includes("; null)"), false, "Make IML must quote null as \"null\" inside JSON text templates");
    assert.ok(raw.includes("; \\\"null\\\")"), "Make calculate response must emit string \"null\" for nullable rate");
    const searchCondLefts = searchMod.filter.conditions[0].map((c) => c.a);
    assert.ok(searchCondLefts.includes("{{2.hs_code_present}}"));
    assert.ok(searchCondLefts.includes("{{2.cif_present}}"));
  });

  it("validates Zapier hs-code-fta-tariff-zap.json, CLI schema, and executes lookup-hs-code-fta-tariff.js via Node vm", async () => {
    const zapPath = join(ZAPIER_DIR, "hs-code-fta-tariff-zap.json");
    const codePath = join(ZAPIER_DIR, "code-steps/lookup-hs-code-fta-tariff.js");
    const schemaPath = join(ZAPIER_DIR, "dos-law-zapier-cli-schema.json");
    for (const p of [zapPath, codePath, schemaPath]) {
      assert.ok(existsSync(p));
      const raw = readFileSync(p, "utf8");
      assert.equal(RETIRED_HOST_RE.test(raw), false);
      assert.equal(REAL_KEY_RE.test(raw), false);
      assert.equal(TENANT_ORG_RE.test(raw), false);
    }

    const zap = JSON.parse(readFileSync(zapPath, "utf8"));
    const pathAConditions = zap.steps[2].branches[0].filter.conditions[0];
    assert.ok(pathAConditions.some((c) => c.field === "{{2__mode}}" && c.value === "calculate"));

    const cliSchema = JSON.parse(readFileSync(schemaPath, "utf8"));
    assert.equal(cliSchema.creates?.search_hs_codes?.operation?.method, "GET");
    assert.equal(cliSchema.creates?.get_hs_code_detail?.operation?.method, "GET");
    assert.equal(cliSchema.creates?.calculate_hs_tariff?.operation?.method, "POST");

    const code = readFileSync(codePath, "utf8");
    const apiKey = "dos_sk_test_mock_hs_0003";

    await withLoopbackServer(
      async (req, res) => {
        const url = new URL(req.url, "http://127.0.0.1");
        assert.equal(req.headers.authorization, `Bearer ${apiKey}`);
        if (req.method === "POST" && url.pathname === "/v1/law/hs-codes/calculate") {
          const body = JSON.parse(await readRequestBody(req));
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              hs_code: body.hs_code,
              code_formatted: "0901.21.10",
              description_vi: "Cà phê rang",
              regime: body.regime ?? "MFN",
              co_form: body.regime === "EVFTA" ? "EUR.1 / REX" : null,
              cif_value_vnd: 254000000,
              import_duty_vnd: 0,
              sct_vnd: 0,
              vat_vnd: 25400000,
              total_tax_vnd: 25400000,
              landed_cost_vnd: 279400000,
            })
          );
          return;
        }
        if (req.method === "GET" && url.pathname === "/v1/law/hs-codes/09012110") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              code: "09012110",
              code_formatted: "0901.21.10",
              description_vi: "Cà phê rang",
              rates: [
                { regime: "MFN", co_form: null },
                { regime: "EVFTA", co_form: "EUR.1 / REX" },
              ],
              best_preferential_rate: { regime: "EVFTA", co_form: "EUR.1 / REX" },
            })
          );
          return;
        }
        if (req.method === "GET" && url.pathname === "/v1/law/hs-codes") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              total: 1,
              items: [
                {
                  code: "09012110",
                  code_formatted: "0901.21.10",
                  description_vi: "Cà phê rang",
                  best_fta_regime: "EVFTA",
                  best_fta_co_form: "EUR.1 / REX",
                },
              ],
            })
          );
          return;
        }
        res.writeHead(404);
        res.end();
      },
      async (origin) => {
        // 1. Calculate mode (USD + EVFTA)
        const calc = await runZapierCodeStep(code, {
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
          hs_code: "0901.21.10",
          cif_value: 10000,
          currency: "USD",
          exchange_rate_vnd: 25400,
          regime: "EVFTA",
        });
        assert.equal(calc.ok, true);
        assert.equal(calc.mode, "calculate");
        assert.equal(calc.landed_cost_vnd, 279400000);
        assert.equal(calc.co_form, "EUR.1 / REX");
        assert.ok(calc.disclaimer_en.includes("Not legal advice"));

        // 2. Detail mode (MFN -> empty co_form)
        const det = await runZapierCodeStep(code, {
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
          hs_code: "0901.21.10",
          regime: "MFN",
        });
        assert.equal(det.ok, true);
        assert.equal(det.mode, "detail");
        assert.equal(det.regime, "MFN");
        assert.equal(det.co_form, "");

        // 3. Search mode (MFN -> empty co_form)
        const srch = await runZapierCodeStep(code, {
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
          q: "cà phê",
          regime: "MFN",
        });
        assert.equal(srch.ok, true);
        assert.equal(srch.mode, "search");
        assert.equal(srch.co_form, "");

        // 4. Rejects SSRF, missing USD FX, and Vietnamese thousands dot-grouping ("150.000", "25.400")
        const ssrf = await runZapierCodeStep(code, {
          api_key: apiKey,
          api_base_url: "https://evil.example.com/v1/law",
          hs_code: "09012110",
        });
        assert.equal(ssrf.ok, false);
        assert.equal(ssrf.code, "SSRF_GUARD_BLOCKED");

        const badDot = await runZapierCodeStep(code, {
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
          hs_code: "09012110",
          cif_value: "150.000",
        });
        assert.equal(badDot.ok, false);
        assert.equal(badDot.code, "INVALID_CIF_VALUE");

        const badFx = await runZapierCodeStep(code, {
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
          hs_code: "09012110",
          cif_value: 1000,
          currency: "USD",
          exchange_rate_vnd: "25.400",
        });
        assert.equal(badFx.ok, false);
        assert.equal(badFx.code, "INVALID_EXCHANGE_RATE");

        const badDate = await runZapierCodeStep(code, {
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
          hs_code: "09012110",
          as_of: "2026-02-31",
        });
        assert.equal(badDate.ok, false);
        assert.equal(badDate.code, "INVALID_AS_OF_DATE");
      }
    );
  });
});

describe("Administrative Procedures (TTHC) lookup & legal-basis drift alert workflow templates (n8n, Make, Zapier)", () => {
  it("validates and executes n8n tthc-procedure-drift-alert.workflow.json via Node vm", async () => {
    const tthcWfPath = join(N8N_DIR, "tthc-procedure-drift-alert.workflow.json");
    assert.ok(existsSync(tthcWfPath), "Missing workflows/n8n/tthc-procedure-drift-alert.workflow.json");
    const raw = readFileSync(tthcWfPath, "utf8");
    assert.equal(RETIRED_HOST_RE.test(raw), false);
    assert.equal(REAL_KEY_RE.test(raw), false);
    assert.equal(TENANT_ORG_RE.test(raw), false);

    const wf = JSON.parse(raw);
    const valNode = wf.nodes.find((n) => n.name === "Validate TTHC Input & Route Mode");
    const auditNode = wf.nodes.find((n) => n.name === "Audit TTHC Legal-Basis Drift & Format Alert");
    const respNode = wf.nodes.find((n) => n.name === "Respond TTHC Drift Audit Result");
    assert.ok(valNode?.parameters?.jsCode);
    assert.ok(auditNode?.parameters?.jsCode);
    assert.ok(String(respNode?.parameters?.options?.responseCode).includes("$json.ok"));

    // 1. Valid detail mode (string and numeric 1.00012 -> 1.000120)
    const [detRes] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { code_or_slug: "1.000123", as_of_date: "2026-01-01" } } },
    });
    assert.equal(detRes.json.valid_input, true);
    assert.equal(detRes.json.mode, "detail");
    assert.equal(detRes.json.code_or_slug, "1.000123");

    const [numDetRes] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { code_or_slug: 1.00012 } } },
    });
    assert.equal(numDetRes.json.valid_input, true);
    assert.equal(numDetRes.json.code_or_slug, "1.000120");

    // 2. Reject path traversal & invalid calendar date & invalid level
    const [badCode] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { code_or_slug: "../etc/passwd" } } },
    });
    assert.equal(badCode.json.valid_input, false);
    assert.equal(badCode.json.error_code, "INVALID_PROCEDURE_CODE");

    const [badDate] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { code_or_slug: "1.000123", as_of_date: "2026-02-31" } } },
    });
    assert.equal(badDate.json.valid_input, false);
    assert.equal(badDate.json.error_code, "INVALID_AS_OF_DATE");

    const [badLevel] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { q: "đăng ký", level: "district" } } },
    });
    assert.equal(badLevel.json.valid_input, false);
    assert.equal(badLevel.json.error_code, "INVALID_TTHC_LEVEL");

    // 3. Valid search mode
    const [srchRes] = await runN8nCodeNode(valNode.parameters.jsCode, {
      inputItem: { json: { body: { q: "đăng ký doanh nghiệp", level: "province", full_process: true } } },
    });
    assert.equal(srchRes.json.valid_input, true);
    assert.equal(srchRes.json.mode, "search");

    // 4. Audit node detects drift, enforces https://dichvucong.gov.vn/ allowlist, and includes disclaimers
    const [auditOk] = await runN8nCodeNode(auditNode.parameters.jsCode, {
      nodes: { "Validate TTHC Input & Route Mode": detRes.json },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            procedure_code: "1.000123",
            name: "Đăng ký thành lập doanh nghiệp",
            as_of_date: "2026-01-01",
            has_drift_alert: true,
            source_url: "https://evil.example.com/spoofed",
            legal_basis_count: 1,
            linked_legal_basis_count: 1,
            legal_bases: [
              {
                doc_number: "01/2021/NĐ-CP",
                doc_uri: "vn/nd/2021/01-2021-nd-cp",
                drift_alert: true,
                drift_severity: "expired",
                drift_message: "Hết hiệu lực",
              },
            ],
          },
        },
      },
    });
    assert.equal(auditOk.json.ok, true);
    assert.equal(auditOk.json.has_drift_alert, true);
    assert.equal(auditOk.json.drift_count, 1);
    assert.equal(auditOk.json.source_url, "");
    assert.equal(auditOk.json.rejected_non_dvcqg_urls, 1);
    assert.equal(auditOk.json.human_review_required, true);
    assert.ok(auditOk.json.disclaimer.en.includes("Not legal advice"));
    assert.ok(auditOk.json.disclaimer.vi.includes("Không phải tư vấn pháp lý"));

    // 4b. Valid DVCQG URL is preserved without relying on global URL constructor
    const [auditValidUrl] = await runN8nCodeNode(auditNode.parameters.jsCode, {
      nodes: { "Validate TTHC Input & Route Mode": detRes.json },
      inputItem: {
        json: {
          statusCode: 200,
          body: {
            procedure_code: "1.000123",
            name: "Đăng ký doanh nghiệp",
            as_of_date: "2026-01-01",
            has_drift_alert: false,
            source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123",
            legal_bases: [],
          },
        },
      },
    });
    assert.equal(auditValidUrl.json.ok, true);
    assert.equal(
      auditValidUrl.json.source_url,
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123"
    );
    assert.equal(auditValidUrl.json.rejected_non_dvcqg_urls, 0);

    // 5. Non-2xx & malformed HTTP 200 fail closed
    const [auditErr] = await runN8nCodeNode(auditNode.parameters.jsCode, {
      nodes: { "Validate TTHC Input & Route Mode": detRes.json },
      inputItem: { json: { statusCode: 503, body: { error: { code: "SERVICE_UNAVAILABLE" } } } },
    });
    assert.equal(auditErr.json.ok, false);
    assert.equal(auditErr.json.upstream_status, 503);

    const [malformedDet] = await runN8nCodeNode(auditNode.parameters.jsCode, {
      nodes: { "Validate TTHC Input & Route Mode": detRes.json },
      inputItem: { json: { statusCode: 200, body: {} } },
    });
    assert.equal(malformedDet.json.ok, false);
    assert.equal(malformedDet.json.error_code, "UPSTREAM_MALFORMED_RESPONSE");

    const [malformedSrch] = await runN8nCodeNode(auditNode.parameters.jsCode, {
      nodes: { "Validate TTHC Input & Route Mode": srchRes.json },
      inputItem: { json: { statusCode: 200, body: {} } },
    });
    assert.equal(malformedSrch.json.ok, false);
    assert.equal(malformedSrch.json.error_code, "UPSTREAM_MALFORMED_RESPONSE");
  });

  it("validates Make tthc-procedure-drift-alert.blueprint.json structure, metadata.version: 1, DVCQG allowlist, and hygiene", () => {
    const bpPath = join(MAKE_DIR, "tthc-procedure-drift-alert.blueprint.json");
    assert.ok(existsSync(bpPath), "Missing workflows/make/tthc-procedure-drift-alert.blueprint.json");
    const raw = readFileSync(bpPath, "utf8");
    assert.equal(RETIRED_HOST_RE.test(raw), false);
    assert.equal(REAL_KEY_RE.test(raw), false);
    assert.equal(TENANT_ORG_RE.test(raw), false);

    const bp = JSON.parse(raw);
    assert.equal(bp.metadata?.version, 1);
    const modules = flattenMakeModules(bp.flow);
    assert.ok(modules.length >= 10);
    const ids = modules.map((m) => m.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const s of collectStrings(bp.flow)) {
      for (const expr of extractMakeExpressions(s)) {
        assert.equal(/["']\s*\+|\+\s*["']/.test(expr), false, `IML must not use '+' concat: {{${expr}}}`);
      }
    }
    const httpMods = modules.filter((m) => m.module === "http:ActionSendData");
    assert.equal(httpMods.length, 2);
    for (const hm of httpMods) assert.equal(hm.parameters?.handleErrors, false);
    assert.ok(raw.includes("escapeJSON("));
    assert.ok(raw.includes("https://dichvucong.gov.vn/"));
    assert.ok(raw.includes("Not legal advice"));
    assert.ok(raw.includes("Không phải tư vấn pháp lý"));
    assert.ok(modules.some((m) => m.module === "json:TransformToJSON"));
    assert.ok(modules.filter((m) => m.filter?.fallback === true).length >= 2);

    const detailMod = httpMods.find(
      (m) => typeof m.mapper?.url === "string" && m.mapper.url.startsWith("https://api.dos.ai/v1/law/procedures/{{")
    );
    const searchMod = httpMods.find(
      (m) => typeof m.mapper?.url === "string" && m.mapper.url.startsWith("https://api.dos.ai/v1/law/procedures?")
    );
    assert.ok(detailMod && searchMod);
    assert.equal(searchMod.mapper.qs.length, 0);
    assert.ok(searchMod.mapper.url.includes("2.search_category_qs"), "Make search URL must forward category");
    const searchCondLefts = searchMod.filter.conditions[0].map((c) => c.a);
    assert.ok(searchCondLefts.includes("{{2.agency_ok}}"), "Make search filter must validate agency_code length");
    assert.ok(searchCondLefts.includes("{{2.category_ok}}"), "Make search filter must validate category length");

    // Verify malformed 200 guards in both detail and search routes
    const detailOkResp = modules.find((m) => m.id === 7);
    assert.ok(
      detailOkResp.filter.conditions[0].some((c) => c.a.includes("4.data.procedure_code")),
      "Make detail 200 filter must require non-empty procedure_code"
    );
    const searchOkResp = modules.find((m) => m.id === 13);
    assert.ok(
      searchOkResp.filter.conditions[0].some((c) => c.a === "{{9.data.items}}" && c.o === "exist"),
      "Make search 200 filter must require 9.data.items to exist"
    );
    assert.ok(modules.filter((m) => m.filter?.fallback === true).length >= 3);
  });

  it("validates Zapier tthc-procedure-drift-alert-zap.json, CLI schema, and executes audit-tthc-procedure-drift.js via Node vm", async () => {
    const zapPath = join(ZAPIER_DIR, "tthc-procedure-drift-alert-zap.json");
    const codePath = join(ZAPIER_DIR, "code-steps/audit-tthc-procedure-drift.js");
    const schemaPath = join(ZAPIER_DIR, "dos-law-zapier-cli-schema.json");
    for (const p of [zapPath, codePath, schemaPath]) {
      assert.ok(existsSync(p));
      const raw = readFileSync(p, "utf8");
      assert.equal(RETIRED_HOST_RE.test(raw), false);
      assert.equal(REAL_KEY_RE.test(raw), false);
      assert.equal(TENANT_ORG_RE.test(raw), false);
    }

    const zap = JSON.parse(readFileSync(zapPath, "utf8"));
    const pathAConditions = zap.steps[2].branches[0].filter.conditions[0];
    assert.ok(pathAConditions.some((c) => c.field === "{{2__has_drift_alert}}"));

    const cliSchema = JSON.parse(readFileSync(schemaPath, "utf8"));
    assert.equal(cliSchema.creates?.search_procedures?.operation?.method, "GET");
    assert.equal(cliSchema.creates?.get_procedure?.operation?.method, "GET");

    const code = readFileSync(codePath, "utf8");
    const apiKey = "dos_sk_test_mock_tthc_0004";

    await withLoopbackServer(
      async (req, res) => {
        const url = new URL(req.url, "http://127.0.0.1");
        assert.equal(req.headers.authorization, `Bearer ${apiKey}`);
        if (req.method === "GET" && (url.pathname === "/v1/law/procedures/1.000123" || url.pathname === "/v1/law/procedures/1.000120")) {
          const matchedCode = url.pathname.split("/").pop();
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              procedure_code: matchedCode,
              name: "Đăng ký doanh nghiệp",
              as_of_date: "2026-01-01",
              has_drift_alert: true,
              source_url: `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${matchedCode}`,
              legal_bases: [
                {
                  doc_number: "01/2021/NĐ-CP",
                  doc_uri: "vn/nd/2021/01-2021-nd-cp",
                  drift_alert: true,
                  drift_severity: "amended",
                },
              ],
            })
          );
          return;
        }
        if (req.method === "GET" && url.pathname === "/v1/law/procedures") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              items: [
                {
                  procedure_code: "1.000123",
                  name: "Đăng ký doanh nghiệp",
                  has_drift_alert: false,
                  source_url: "https://evil.example.com/spoof",
                },
              ],
              pagination: { page: 1, page_size: 10, total_items: 1, total_pages: 1 },
            })
          );
          return;
        }
        if (req.method === "GET" && url.pathname === "/v1/law/procedures/1.000999") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({}));
          return;
        }
        res.writeHead(404);
        res.end();
      },
      async (origin) => {
        // 1. Detail mode with drift alert & verified DVCQG URL
        const det = await runZapierCodeStep(code, {
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
          code_or_slug: "1.000123",
          as_of_date: "2026-01-01",
        });
        assert.equal(det.ok, true);
        assert.equal(det.mode, "detail");
        assert.equal(det.has_drift_alert, true);
        assert.equal(det.drift_count, 1);
        assert.equal(det.drift_severities, "amended");
        assert.ok(det.source_url.startsWith("https://dichvucong.gov.vn/"));
        assert.equal(det.rejected_non_dvcqg_urls, 0);
        assert.ok(det.disclaimer_en.includes("Not legal advice"));
        assert.ok(det.disclaimer_vi.includes("Không phải tư vấn pháp lý"));

        // 2. Search mode rejects spoofed non-DVCQG source_url
        const srch = await runZapierCodeStep(code, {
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
          q: "đăng ký doanh nghiệp",
          level: "province",
        });
        assert.equal(srch.ok, true);
        assert.equal(srch.mode, "search");
        assert.equal(srch.source_url, "");
        assert.equal(srch.rejected_non_dvcqg_urls, 1);

        // 3. Rejects SSRF, traversal code_or_slug, and invalid calendar date
        const ssrf = await runZapierCodeStep(code, {
          api_key: apiKey,
          api_base_url: "https://evil.example.com/v1/law",
          code_or_slug: "1.000123",
        });
        assert.equal(ssrf.ok, false);
        assert.equal(ssrf.code, "SSRF_GUARD_BLOCKED");

        const badCode = await runZapierCodeStep(code, {
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
          code_or_slug: "../etc/passwd",
        });
        assert.equal(badCode.ok, false);
        assert.equal(badCode.code, "INVALID_PROCEDURE_CODE");

        const badDate = await runZapierCodeStep(code, {
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
          code_or_slug: "1.000123",
          as_of_date: "2026-02-31",
        });
        assert.equal(badDate.ok, false);
        assert.equal(badDate.code, "INVALID_AS_OF_DATE");

        // 4. Rejects malformed HTTP 200 {} fail-closed & pads numeric 1.00012 -> 1.000120
        const malformed = await runZapierCodeStep(code, {
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
          code_or_slug: "1.000999",
        });
        assert.equal(malformed.ok, false);
        assert.equal(malformed.code, "UPSTREAM_MALFORMED_RESPONSE");

        const numDet = await runZapierCodeStep(code, {
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
          code_or_slug: 1.00012,
        });
        assert.equal(numDet.ok, true);
        assert.equal(numDet.procedure_code, "1.000120");

        const strTruncDet = await runZapierCodeStep(code, {
          api_key: apiKey,
          api_base_url: `${origin}/v1/law`,
          allow_loopback_base_url: "true",
          code_or_slug: "1.00012",
        });
        assert.equal(strTruncDet.ok, true);
        assert.equal(strTruncDet.procedure_code, "1.000120");
      }
    );
  });
});
