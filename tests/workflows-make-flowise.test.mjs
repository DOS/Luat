import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { parseSimpleYaml } from "../scripts/build-docs-site.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const DIFY_DIR = join(REPO_ROOT, "workflows/dify");
const MAKE_DIR = join(REPO_ROOT, "workflows/make");
const FLOWISE_DIR = join(REPO_ROOT, "workflows/flowise");

const DIFY_FILES = [
  "dos-law-openapi-tool.yaml",
  "vn-legal-assistant.dsl.yml",
  "README.md",
  "README.vi.md",
];

const MAKE_FILES = [
  "law-search-and-verify.blueprint.json",
  "legal-watch-webhook-alert.blueprint.json",
  "README.md",
  "README.vi.md",
];

const FLOWISE_FILES = [
  "vn-legal-agentflow.json",
  "dos-law-custom-tools.json",
  "README.md",
  "README.vi.md",
];

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const REAL_KEY_RE = /dos_sk_[A-Za-z0-9]{16,}/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

function hasKeyRecursive(obj, targetKey) {
  if (!obj || typeof obj !== "object") return false;
  if (Array.isArray(obj)) return obj.some((item) => hasKeyRecursive(item, targetKey));
  if (Object.prototype.hasOwnProperty.call(obj, targetKey)) return true;
  return Object.values(obj).some((v) => hasKeyRecursive(v, targetKey));
}

async function withMockServer(handler, fn) {
  const sockets = new Set();
  const server = createServer(handler);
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

async function executeFlowiseJs({ code, env, vars, flow, params = {}, mockOrigin }) {
  const paramNames = Object.keys(params).map((k) => `$${k}`);
  const paramValues = Object.values(params);

  const rewrittenFetch = (url, init) => {
    const parsed = new URL(String(url));
    assert.equal(parsed.origin, "https://api.dos.ai", `Unexpected origin: ${parsed.origin}`);
    const localUrl = `${mockOrigin}${parsed.pathname}${parsed.search}`;
    return globalThis.fetch(localUrl, init);
  };

  const sandbox = {
    process: env === undefined ? undefined : { env: { ...env } },
    $vars: vars,
    $flow: flow,
    fetch: rewrittenFetch,
    AbortSignal,
    console,
    require: (mod) => {
      throw new Error(`Unexpected require('${mod}') when global fetch is provided`);
    },
  };

  const context = vm.createContext(sandbox);
  const runner = vm.runInContext(
    `(async function(${paramNames.join(", ")}) {\n${code}\n})`,
    context
  );
  const rawResult = await runner(...paramValues);
  assert.equal(typeof rawResult, "string", "Flowise JS function must return a string");
  return JSON.parse(rawResult);
}

describe("Make.com scenario blueprints (workflows/make/)", () => {
  it("contains all expected files and parses blueprint JSON cleanly", () => {
    for (const file of MAKE_FILES) {
      const full = join(MAKE_DIR, file);
      assert.ok(existsSync(full), `Missing workflows/make/${file}`);
      if (file.endsWith(".json")) {
        assert.doesNotThrow(() => JSON.parse(readFileSync(full, "utf8")), `${file} must be valid JSON`);
      }
    }
  });

  it("validates law-search-and-verify.blueprint.json structure, escaping, fail-closed handleErrors, and verdict gate", () => {
    const blueprint = JSON.parse(
      readFileSync(join(MAKE_DIR, "law-search-and-verify.blueprint.json"), "utf8")
    );
    assert.equal(typeof blueprint.name, "string");
    assert.ok(blueprint.name.length > 0);
    assert.ok(Array.isArray(blueprint.flow) && blueprint.flow.length >= 3);
    assert.equal(blueprint.metadata?.version, 1);
    assert.ok(blueprint.metadata?.scenario && blueprint.metadata?.designer);

    const modules = flattenMakeModules(blueprint.flow);
    const ids = modules.map((m) => m.id);
    assert.equal(new Set(ids).size, ids.length, "Make module IDs must be unique");
    for (const mod of modules) {
      assert.equal(Number.isInteger(mod.id) && mod.id > 0, true);
      assert.equal(typeof mod.module, "string");
      assert.equal(Number.isInteger(mod.version), true);
      assert.equal(typeof mod.metadata?.designer?.x, "number");
      assert.equal(typeof mod.metadata?.designer?.y, "number");
    }

    // Ensure no string '+' concatenation inside Make IML expressions
    for (const s of collectStrings(blueprint.flow)) {
      for (const expr of extractMakeExpressions(s)) {
        assert.equal(
          /["']\s*\+|\+\s*["']/.test(expr),
          false,
          `Make IML must not use '+' for string concatenation: {{${expr}}}`
        );
      }
    }

    const httpModules = modules.filter((m) => m.module === "http:ActionSendData");
    assert.equal(httpModules.length, 2, "Expected /search and /citations/verify HTTP modules");
    for (const httpMod of httpModules) {
      assert.equal(
        httpMod.parameters?.handleErrors,
        false,
        `HTTP module ${httpMod.id} must set handleErrors: false so non-2xx responses flow to fail-closed handlers`
      );
    }

    const searchMod = httpModules.find((m) => m.mapper?.url === "https://api.dos.ai/v1/law/search");
    const verifyMod = httpModules.find(
      (m) => m.mapper?.url === "https://api.dos.ai/v1/law/citations/verify"
    );
    assert.ok(searchMod && verifyMod);
    assert.equal(searchMod.mapper.method, "post");
    assert.equal(verifyMod.mapper.method, "post");
    assert.ok(searchMod.mapper.data.includes("escapeJSON(2.query)"));
    assert.ok(searchMod.mapper.data.includes("escapeJSON(2.as_of_date)"));
    assert.ok(verifyMod.mapper.data.includes("escapeJSON("));
    assert.ok(verifyMod.mapper.data.includes("0; 128"), "Must truncate cited_doc_number/cited_article to 128 chars");

    const setVars = modules.find((m) => m.module === "util:SetVariables");
    const limitVar = setVars?.mapper?.variables?.find((v) => v.name === "limit")?.value ?? "";
    const dateVar = setVars?.mapper?.variables?.find((v) => v.name === "as_of_date")?.value ?? "";
    const queryVar = setVars?.mapper?.variables?.find((v) => v.name === "query")?.value ?? "";
    const domainsVar = setVars?.mapper?.variables?.find((v) => v.name === "domains_clause")?.value ?? "";
    assert.ok(queryVar.includes("0; 1000"), "Must clamp query to 1000 chars");
    assert.equal(
      queryVar.includes("ifempty("),
      false,
      "Missing/empty query must not silently fall back to a hardcoded legal question"
    );
    assert.ok(domainsVar.includes("split("), "domains normalization must support both array and comma-separated strings");
    assert.ok(limitVar.includes("min(max(parseNumber"), "Must sanitize and clamp limit 1..50");
    assert.ok(dateVar.includes("[0-9]{4}-[0-9]{2}-[0-9]{2}"), "Must validate YYYY-MM-DD format");

    assert.equal(
      verifyMod.mapper.data.includes("excerpt"),
      false,
      "Verify claim_text must not tautologically fall back to evidence[1].excerpt"
    );
    assert.ok(
      verifyMod.mapper.data.includes("ifempty(2.claim_text; 2.query)"),
      "Verify claim_text should fall back to caller's 2.query when omitted"
    );

    const confidenceConditions = verifyMod.filter?.conditions?.flat() ?? [];
    assert.ok(
      confidenceConditions.some(
        (c) =>
          String(c.a).includes("confidence") &&
          c.o === "text:notequal" &&
          c.b === "insufficient_evidence"
      ),
      "Verify branch must filter confidence != insufficient_evidence"
    );
    assert.ok(
      confidenceConditions.some((c) => String(c.a).includes("statusCode") && c.b === "200"),
      "Verify branch must require HTTP 200"
    );

    const responseModules = modules.filter((m) => m.module === "gateway:WebhookRespond");
    assert.equal(
      responseModules.length,
      4,
      "Expected missing-query 400 + grounded 200 + unverified refusal + insufficient_evidence refusal"
    );

    const missingQueryResp = responseModules.find(
      (m) => m.filter?.fallback === true && Number(m.mapper?.status) === 400
    );
    assert.ok(missingQueryResp, "Missing HTTP 400 fail-closed branch for empty/missing query");

    const groundedResp = responseModules.find(
      (m) => !m.filter?.fallback && m.mapper?.body?.includes('"status": "ok"')
    );
    assert.ok(groundedResp, "Missing verdict-gated grounded response");
    const verdictOrGroups = groundedResp.filter?.conditions ?? [];
    assert.equal(verdictOrGroups.length, 2, "Must allow only supported or partially_supported verdicts");
    assert.ok(
      verdictOrGroups.every((group) =>
        group.some((c) => String(c.a).includes("6.statusCode") && c.b === "200")
      )
    );
    const allowedVerdicts = verdictOrGroups
      .flatMap((g) => g)
      .filter((c) => String(c.a).includes("6.data.verdict") && c.o === "text:equal")
      .map((c) => c.b)
      .sort();
    assert.deepEqual(allowedVerdicts, ["partially_supported", "supported"]);
    assert.ok(groundedResp.mapper.body.includes("node_uri"));
    assert.ok(groundedResp.mapper.body.includes("official_url"));

    const unverifiedFallback = responseModules.find(
      (m) => m.filter?.fallback === true && m.mapper?.body?.includes('"status": "unverified"')
    );
    const insufficientFallback = responseModules.find(
      (m) => m.filter?.fallback === true && m.mapper?.body?.includes("insufficient_evidence")
    );
    assert.ok(unverifiedFallback && insufficientFallback);
    assert.ok(unverifiedFallback.mapper.body.includes("https://luat.app"));
    assert.ok(insufficientFallback.mapper.body.includes("https://luat.app"));
  });

  it("validates legal-watch-webhook-alert.blueprint.json HMAC-SHA256 verification, placeholder rejection, replay check, and channel routing", () => {
    const blueprint = JSON.parse(
      readFileSync(join(MAKE_DIR, "legal-watch-webhook-alert.blueprint.json"), "utf8")
    );
    assert.equal(typeof blueprint.name, "string");
    assert.ok(Array.isArray(blueprint.flow) && blueprint.flow.length >= 4);
    assert.equal(blueprint.metadata?.version, 1);

    const modules = flattenMakeModules(blueprint.flow);
    const ids = modules.map((m) => m.id);
    assert.equal(new Set(ids).size, ids.length, "Make module IDs must be unique");

    // Ensure no string '+' concatenation inside Make IML expressions (numeric '+' between length() calls is permitted)
    for (const s of collectStrings(blueprint.flow)) {
      for (const expr of extractMakeExpressions(s)) {
        assert.equal(
          /["']\s*\+|\+\s*["']/.test(expr),
          false,
          `Make IML must not use '+' for string concatenation: {{${expr}}}`
        );
      }
    }

    const webhook = modules.find((m) => m.module === "gateway:CustomWebHook");
    assert.ok(webhook, "Missing gateway:CustomWebHook trigger");
    assert.equal(webhook.parameters?.getHeaders, true);
    assert.equal(webhook.parameters?.jsonPassThrough, true);

    const rawJson = JSON.stringify(blueprint);
    for (const headerName of [
      "x-dos-legal-timestamp",
      "X-DOS-Legal-Timestamp",
      "x-dos-legal-delivery-id",
      "X-DOS-Legal-Delivery-Id",
      "x-dos-legal-signature",
      "X-DOS-Legal-Signature",
    ]) {
      assert.ok(rawJson.includes(headerName), `Missing header lookup for ${headerName}`);
    }
    assert.ok(
      rawJson.includes("{{2.timestamp_header}}.{{2.raw_body}}") &&
        rawJson.includes('sha256(3.signed_payload; \\"hex\\"; 2.webhook_secret)'),
      "Must compute HMAC-SHA256 over timestamp + '.' + rawBody without '+' string concatenation"
    );

    // Cross-check HMAC algorithm against repo's canonical golden vector
    const vectors = JSON.parse(
      readFileSync(join(REPO_ROOT, "tests/conformance/fixtures/hmac-vectors.json"), "utf8")
    );
    for (const vec of vectors) {
      const actual =
        "v1=" +
        crypto
          .createHmac("sha256", vec.secret)
          .update(`${vec.timestampSec}.${vec.rawBody}`, "utf8")
          .digest("hex");
      assert.equal(actual, vec.expectedSignature, `Golden vector mismatch for ${vec.name}`);
    }

    const parseJsonMod = modules.find((m) => m.module === "json:ParseJSON");
    assert.ok(parseJsonMod, "Missing json:ParseJSON step after signature verification");
    const sigConditions = parseJsonMod.filter?.conditions?.flat() ?? [];
    assert.ok(
      sigConditions.some(
        (c) => String(c.a).includes("webhook_secret") && c.o === "text:notequal" && c.b === "<DOS_WEBHOOK_SECRET>"
      ),
      "Must reject default <DOS_WEBHOOK_SECRET> placeholder"
    );
    assert.ok(
      sigConditions.some(
        (c) => String(c.a).includes("signature_header") && String(c.b).includes("expected_signature")
      ),
      "ParseJSON filter must verify signature_header == expected_signature"
    );
    assert.ok(
      sigConditions.some((c) => String(c.a).includes("timestamp_age_seconds") && c.o === "number:less"),
      "ParseJSON filter must check timestamp_age_seconds replay window"
    );

    // Timestamp parsing must guard parseNumber before running
    const prepMod = modules.find((m) => m.id === 3);
    const ageVar = prepMod?.mapper?.variables?.find((v) => v.name === "timestamp_age_seconds")?.value ?? "";
    assert.ok(ageVar.includes("^[1-9][0-9]*$"), "Must guard parseNumber(timestamp_header) with regex check");

    const unauthorizedResp = modules.find(
      (m) => m.module === "gateway:WebhookRespond" && Number(m.mapper?.status) === 401
    );
    assert.ok(unauthorizedResp && unauthorizedResp.filter?.fallback === true);
    assert.ok(unauthorizedResp.mapper.body.includes("WEBHOOK_REPLAY_EXPIRED"));
    assert.ok(unauthorizedResp.mapper.body.includes("WEBHOOK_SIGNATURE_INVALID"));
    assert.equal(
      unauthorizedResp.mapper.body.includes("2.delivery_id"),
      false,
      "401 response must not interpolate untrusted unvalidated delivery_id"
    );

    const telegramMod = modules.find((m) => m.module === "telegram:sendAMessage");
    const slackMod = modules.find((m) => m.module === "slack:createMessage");
    const emailMod = modules.find((m) => m.module === "email:sendAnEmail");
    assert.ok(telegramMod && slackMod && emailMod);
    assert.equal(
      telegramMod.mapper?.parse_mode,
      undefined,
      "Telegram plain-text alert must not set parse_mode: HTML (unescaped '<' or '&' would fail)"
    );
    assert.equal(telegramMod.filter?.conditions?.[0]?.[0]?.a, "{{2.enable_telegram}}");
    assert.equal(slackMod.filter?.conditions?.[0]?.[0]?.a, "{{2.enable_slack}}");
    assert.equal(emailMod.filter?.conditions?.[0]?.[0]?.a, "{{2.enable_email}}");

    const configVars = modules.find((m) => m.id === 2)?.mapper?.variables ?? [];
    for (const flagName of ["enable_telegram", "enable_slack", "enable_email"]) {
      assert.equal(
        configVars.find((v) => v.name === flagName)?.value,
        "false",
        `${flagName} must default to "false" so unconfigured channels do not fail`
      );
    }
  });
});

describe("Flowise Agentflow & Custom Tool templates (workflows/flowise/)", () => {
  it("contains all expected files and parses Flowise JSON cleanly", () => {
    for (const file of FLOWISE_FILES) {
      const full = join(FLOWISE_DIR, file);
      assert.ok(existsSync(full), `Missing workflows/flowise/${file}`);
      if (file.endsWith(".json")) {
        assert.doesNotThrow(() => JSON.parse(readFileSync(full, "utf8")), `${file} must be valid JSON`);
      }
    }
  });

  it("validates vn-legal-agentflow.json graph structure, binary condition gate, MCP wiring, and offline search precheck", async () => {
    const flow = JSON.parse(readFileSync(join(FLOWISE_DIR, "vn-legal-agentflow.json"), "utf8"));
    assert.ok(Array.isArray(flow.nodes) && flow.nodes.length === 5);
    assert.ok(Array.isArray(flow.edges) && flow.edges.length === 4);

    const nodeIds = new Set(flow.nodes.map((n) => n.id));
    assert.equal(nodeIds.size, flow.nodes.length, "Flowise node IDs must be unique");

    for (const node of flow.nodes) {
      assert.equal(node.type, "agentFlow");
      assert.equal(typeof node.position?.x, "number");
      assert.equal(typeof node.position?.y, "number");
      assert.equal(typeof node.data?.name, "string");
      assert.equal(typeof node.data?.type, "string");
      assert.ok(Array.isArray(node.data?.inputParams), `Node ${node.id} must declare inputParams`);
    }

    for (const edge of flow.edges) {
      assert.ok(nodeIds.has(edge.source), `Edge source missing: ${edge.source}`);
      assert.ok(nodeIds.has(edge.target), `Edge target missing: ${edge.target}`);
      assert.ok(edge.sourceHandle && edge.targetHandle, "Edge handles must be defined");
    }

    const startNode = flow.nodes.find((n) => n.data.name === "startAgentflow");
    const precheckNode = flow.nodes.find((n) => n.data.name === "customFunctionAgentflow");
    const condNode = flow.nodes.find((n) => n.data.name === "conditionAgentflow");
    const agentNode = flow.nodes.find((n) => n.data.name === "agentAgentflow");
    const replyNode = flow.nodes.find((n) => n.data.name === "directReplyAgentflow");
    assert.ok(startNode && precheckNode && condNode && agentNode && replyNode);

    // Condition node must have 1 rule and 2 outputAnchors (0 = true, 1 = Else)
    const condRules = condNode.data.inputs?.conditions ?? [];
    assert.equal(condRules.length, 1, "Binary Condition gate must use 1 rule + Else branch");
    assert.equal(
      condNode.data.outputAnchors?.length,
      condRules.length + 1,
      "Condition outputAnchors must equal conditions.length + 1"
    );
    assert.equal(condRules[0].operation, "contains");
    assert.equal(condRules[0].value2, '"status":"GROUNDED"');

    const agentEdge = flow.edges.find((e) => e.sourceHandle === "conditionAgentflow_0-output-0");
    const failClosedEdge = flow.edges.find((e) => e.sourceHandle === "conditionAgentflow_0-output-1");
    assert.equal(agentEdge?.target, "agentAgentflow_0");
    assert.equal(failClosedEdge?.target, "directReplyAgentflow_0");

    const agentTools = agentNode.data.inputs?.agentTools ?? [];
    const mcpTool = agentTools.find((t) => t.agentSelectedTool === "customMCP");
    assert.ok(mcpTool, "Agent must attach customMCP tool");
    const mcpConfig = JSON.parse(mcpTool.agentSelectedToolConfig.mcpServerConfig);
    assert.equal(mcpConfig.url, "https://api.dos.ai/mcp/law");
    assert.ok(mcpConfig.headers?.Authorization?.includes("$vars.DOS_API_KEY"));

    const sysPrompt =
      agentNode.data.inputs?.agentMessages?.find((m) => m.role === "system")?.content ?? "";
    for (const requiredMarker of [
      "https://api.dos.ai/v1/law",
      "https://api.dos.ai/mcp/law",
      "37 REST",
      "22",
      "verify_citation",
      "search_hs_codes",
      "get_hs_tariff",
      "search_procedures",
      "get_procedure",
      "node_uri",
      "version_id",
      "official_url",
      "https://dichvucong.gov.vn/",
      "has_drift_alert",
      "drift_alert",
      "drift_severity",
      "drift_message",
      "insufficient_evidence",
      "https://luat.app",
      "không phải tư vấn pháp lý",
      "does not constitute professional legal",
    ]) {
      assert.ok(sysPrompt.includes(requiredMarker), `System prompt missing ${requiredMarker}`);
    }
    assert.ok(
      agentNode.data.inputs?.agentModelConfig?.temperature <= 0.2,
      "Agent temperature should stay low to prevent citation drift"
    );
    assert.ok(replyNode.data.inputs?.directReplyMessage?.includes("https://luat.app"));

    // Execute customFunctionAgentflow precheck offline against mock gateway
    const precheckCode = precheckNode.data.inputs.customFunctionJavascriptFunction;
    const precheckUrls = [];
    await withMockServer(
      async (req, res) => {
        precheckUrls.push(`${req.method} ${req.url}`);
        const parsedUrl = new URL(req.url, "http://127.0.0.1");
        res.setHeader("content-type", "application/json");
        if (parsedUrl.pathname === "/v1/law/hs-codes") {
          if (parsedUrl.searchParams.get("q") === "fallback-to-law") {
            res.end(JSON.stringify({ items: [], total: 0, as_of: "2026-07-01" }));
            return;
          }
          res.end(
            JSON.stringify({
              items: [{ code: "09012110", description_vi: "Cà phê rang", mfn_rate_pct: 30 }],
              total: 1,
              as_of: parsedUrl.searchParams.get("as_of") ?? "2026-07-01",
            })
          );
          return;
        }
        if (parsedUrl.pathname === "/v1/law/procedures") {
          res.end(
            JSON.stringify({
              items: [
                {
                  procedure_code: "2.002043.H26",
                  name: "Đăng ký thành lập doanh nghiệp",
                  source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
                  has_drift_alert: true,
                },
              ],
              pagination: { page: 1, page_size: 5, total_items: 1, total_pages: 1 },
            })
          );
          return;
        }
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (body.query.includes("insufficient")) {
          res.end(
            JSON.stringify({
              query_as_of_date: "2026-01-01",
              answer_mode: "knowledge",
              confidence: "insufficient_evidence",
              evidence: [],
              wiki_context: [],
              warnings: [],
            })
          );
          return;
        }
        if (body.query === "unauthorized") {
          res.statusCode = 401;
          res.end(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Invalid key" } }));
          return;
        }
        res.end(
          JSON.stringify({
            query_as_of_date: "2026-01-01",
            answer_mode: "knowledge",
            confidence: "high",
            evidence: [{ doc_number: "123/2020/NĐ-CP", node_uri: "vn/nd/2020/123-nd-cp/art-10" }],
            wiki_context: [],
            warnings: [],
          })
        );
      },
      async (mockOrigin) => {
        // Handles quote/newline injection safely + $vars fallback with process === undefined
        const grounded = await executeFlowiseJs({
          code: precheckCode,
          env: undefined,
          vars: { DOS_API_KEY: "dos_sk_test_example" },
          params: { query: 'Hóa đơn "điện tử"\nNghị định 123' },
          mockOrigin,
        });
        assert.equal(grounded.status, "GROUNDED");
        assert.equal(grounded.intent, "law");
        assert.equal(JSON.stringify(grounded).includes('"status":"GROUNDED"'), true);

        // HS/FTA query bypasses law-only gate and grounds via GET /v1/law/hs-codes with extracted code & date
        const hsGrounded = await executeFlowiseJs({
          code: precheckCode,
          env: { DOS_API_KEY: "dos_sk_test_example" },
          params: { query: "Tra cứu mã HS 09012110 và thuế suất ưu đãi MFN/EVFTA tại ngày 2026-07-01" },
          mockOrigin,
        });
        assert.equal(hsGrounded.status, "GROUNDED");
        assert.equal(hsGrounded.intent, "hs_tariff");
        assert.equal(precheckUrls.at(-1), "GET /v1/law/hs-codes?q=09012110&limit=5&as_of=2026-07-01");

        // TTHC query bypasses law-only gate and grounds via GET /v1/law/procedures
        const tthcGrounded = await executeFlowiseJs({
          code: precheckCode,
          env: { DOS_API_KEY: "dos_sk_test_example" },
          params: { query: "Thủ tục hành chính đăng ký thành lập doanh nghiệp (TTHC DVCQG) có căn cứ nào bị trôi hiệu lực không?" },
          mockOrigin,
        });
        assert.equal(tthcGrounded.status, "GROUNDED");
        assert.equal(tthcGrounded.intent, "tthc");
        assert.ok(precheckUrls.at(-1).startsWith("GET /v1/law/procedures?q="));

        // Regression: Unicode word boundary preserves 'vàng trang sức' (does not strip 'và' inside 'vàng')
        const hsGold = await executeFlowiseJs({
          code: precheckCode,
          env: { DOS_API_KEY: "dos_sk_test_example" },
          params: { query: "Tra cứu mã HS vàng trang sức" },
          mockOrigin,
        });
        assert.equal(hsGold.status, "GROUNDED");
        assert.equal(hsGold.intent, "hs_tariff");
        assert.equal(
          decodeURIComponent(new URL(precheckUrls.at(-1).slice(4), "http://127.0.0.1").searchParams.get("q")),
          "vàng trang sức"
        );

        // Regression: Ordinary legal, tax, and decree questions stay on law search
        for (const lawQuery of [
          "Quy định về quy tắc xuất xứ trong CPTPP",
          "Nghị định 116/2022/NĐ-CP về biểu thuế EVFTA còn hiệu lực không?",
          "Lương 15000000 đồng/tháng đóng thuế TNCN thế nào?",
          "Thuế suất thuế TNDN ưu đãi cho doanh nghiệp công nghệ cao?",
          "Nghị định 61/2018/NĐ-CP về cơ chế một cửa trong giải quyết thủ tục hành chính còn hiệu lực không?",
        ]) {
          const resLaw = await executeFlowiseJs({
            code: precheckCode,
            env: { DOS_API_KEY: "dos_sk_test_example" },
            params: { query: lawQuery },
            mockOrigin,
          });
          assert.equal(resLaw.status, "GROUNDED");
          assert.equal(resLaw.intent, "law");
          assert.equal(precheckUrls.at(-1), "POST /v1/law/search");
        }

        // Regression: HS query strips regime token and passes single regime param; TTHC strips 'tại ngày'
        const hsRegimeExtract = await executeFlowiseJs({
          code: precheckCode,
          env: { DOS_API_KEY: "dos_sk_test_example" },
          params: { query: "Tra cứu mã HS cà phê và thuế suất EVFTA" },
          mockOrigin,
        });
        assert.equal(hsRegimeExtract.status, "GROUNDED");
        assert.equal(hsRegimeExtract.intent, "hs_tariff");
        const hsParsed = new URL(precheckUrls.at(-1).slice(4), "http://127.0.0.1");
        assert.equal(hsParsed.searchParams.get("q"), "cà phê");
        assert.equal(hsParsed.searchParams.get("regime"), "EVFTA");

        const tthcDateStrip = await executeFlowiseJs({
          code: precheckCode,
          env: { DOS_API_KEY: "dos_sk_test_example" },
          params: { query: "Thủ tục hành chính đăng ký kết hôn tại ngày 2026-07-01" },
          mockOrigin,
        });
        assert.equal(tthcDateStrip.status, "GROUNDED");
        assert.equal(tthcDateStrip.intent, "tthc");
        const tthcParsed = new URL(precheckUrls.at(-1).slice(4), "http://127.0.0.1");
        assert.equal(tthcParsed.searchParams.get("q"), "đăng ký kết hôn");

        // Regression: Explicit TTHC procedure code takes precedence over EVFTA/HS keywords
        const tthcWithFta = await executeFlowiseJs({
          code: precheckCode,
          env: { DOS_API_KEY: "dos_sk_test_example" },
          params: { query: "Thủ tục hành chính 2.002043.H26 cấp C/O EVFTA" },
          mockOrigin,
        });
        assert.equal(tthcWithFta.status, "GROUNDED");
        assert.equal(tthcWithFta.intent, "tthc");
        assert.equal(precheckUrls.at(-1), "GET /v1/law/procedures?q=2.002043.H26&page_size=5");

        // Regression: Empty HS lookup falls back to POST /v1/law/search
        const hsFallback = await executeFlowiseJs({
          code: precheckCode,
          env: { DOS_API_KEY: "dos_sk_test_example" },
          params: { query: "mã HS fallback-to-law" },
          mockOrigin,
        });
        assert.equal(hsFallback.status, "GROUNDED");
        assert.equal(hsFallback.intent, "law");
        assert.equal(precheckUrls.at(-1), "POST /v1/law/search");

        const insufficient = await executeFlowiseJs({
          code: precheckCode,
          env: { DOS_API_KEY: "dos_sk_test_example" },
          params: { query: "insufficient" },
          mockOrigin,
        });
        assert.equal(insufficient.status, "FAIL_CLOSED");
        assert.equal(JSON.stringify(insufficient).includes('"status":"GROUNDED"'), false);

        const unauth = await executeFlowiseJs({
          code: precheckCode,
          env: { DOS_API_KEY: "dos_sk_test_example" },
          params: { query: "unauthorized" },
          mockOrigin,
        });
        assert.equal(unauth.status, "FAIL_CLOSED");
        assert.equal(unauth.refusal_reason, "HTTP_401");

        const missingKey = await executeFlowiseJs({
          code: precheckCode,
          env: {},
          vars: {},
          params: { query: "thuế" },
          mockOrigin,
        });
        assert.equal(missingKey.status, "FAIL_CLOSED");
        assert.equal(missingKey.refusal_reason, "MISSING_API_KEY");
      }
    );
  });

  it("validates dos-law-custom-tools.json definitions and executes all 8 tools offline including $vars fallback, HS/FTA, TTHC drift, and error paths", async () => {
    const bundle = JSON.parse(readFileSync(join(FLOWISE_DIR, "dos-law-custom-tools.json"), "utf8"));
    assert.ok(Array.isArray(bundle.Tool), "dos-law-custom-tools.json must expose Tool array");

    const toolNames = bundle.Tool.map((t) => t.name);
    assert.deepEqual(toolNames, [
      "search_laws",
      "verify_citation",
      "check_effectiveness",
      "get_law_as_of",
      "search_hs_codes",
      "get_hs_code_detail",
      "search_procedures",
      "get_procedure",
    ]);

    for (const tool of bundle.Tool) {
      assert.ok(UUID_RE.test(tool.id), `Tool ${tool.name} id must be UUID`);
      assert.equal(typeof tool.description, "string");
      assert.ok(tool.description.includes("https://api.dos.ai/v1/law"));
      assert.ok(tool.func.includes("process.env.DOS_API_KEY"), `${tool.name} must read process.env.DOS_API_KEY`);
      const schema = JSON.parse(tool.schema);
      assert.ok(Array.isArray(schema) && schema.length >= 2);
      for (const item of schema) {
        assert.equal(typeof item.property, "string");
        assert.equal(typeof item.type, "string");
        assert.equal(typeof item.description, "string");
        assert.equal(typeof item.required, "boolean");
      }
    }

    const requests = [];
    await withMockServer(
      async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const bodyText = Buffer.concat(chunks).toString("utf8");
        requests.push({
          method: req.method,
          url: req.url,
          auth: req.headers.authorization,
          body: bodyText ? JSON.parse(bodyText) : null,
        });

        const parsedUrl = new URL(req.url, "http://127.0.0.1");
        res.setHeader("content-type", "application/json");
        res.setHeader("x-request-id", "req_test_148");

        if (parsedUrl.pathname === "/v1/law/search") {
          const reqBody = JSON.parse(bodyText);
          if (reqBody.query === "no-evidence") {
            res.end(
              JSON.stringify({
                query_as_of_date: "2026-01-01",
                answer_mode: "knowledge",
                confidence: "insufficient_evidence",
                evidence: [],
                wiki_context: [],
                warnings: [],
              })
            );
            return;
          }
          if (reqBody.query === "rate-limit") {
            res.statusCode = 429;
            res.end(
              JSON.stringify({
                error: { type: "rate_limit_error", code: "rate_limit_exceeded", message: "Slow down" },
              })
            );
            return;
          }
          res.end(
            JSON.stringify({
              query_as_of_date: reqBody.as_of_date ?? "2026-01-01",
              answer_mode: "knowledge",
              confidence: "high",
              evidence: [
                {
                  doc_number: "123/2020/NĐ-CP",
                  node_uri: "vn/nd/2020/123-nd-cp/art-10",
                  version_id: "01950000-0000-7000-8000-000000000010",
                  quality_tier: "gold",
                  effectiveness_at_date: "effective",
                  valid_range: ["2022-07-01", null],
                  excerpt: "Hóa đơn điện tử khởi tạo từ máy tính tiền...",
                  official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144406",
                  related_modifications: [],
                },
              ],
              wiki_context: [],
              warnings: [],
            })
          );
          return;
        }

        if (parsedUrl.pathname === "/v1/law/citations/verify") {
          const reqBody = JSON.parse(bodyText);
          if (reqBody.cited_doc_number === "payment-req") {
            res.statusCode = 402;
            res.end(
              JSON.stringify({
                error: { type: "insufficient_quota", code: "tier_entitlement_required", message: "Upgrade" },
              })
            );
            return;
          }
          res.end(
            JSON.stringify({
              verdict: "supported",
              citation_exists: true,
              effective_on_date: true,
              evidence_pack: {
                query_as_of_date: "2026-01-01",
                answer_mode: "knowledge",
                confidence: "high",
                evidence: [],
                wiki_context: [],
                warnings: [],
              },
            })
          );
          return;
        }

        if (parsedUrl.pathname === "/v1/law/effectiveness") {
          res.end(
            JSON.stringify({
              uri: "vn/nd/2020/123-nd-cp/art-10",
              as_of_date: "2026-01-01",
              effectiveness_status: "effective",
              valid_range: ["2022-07-01", null],
              modifying_edges: [],
              warnings: [],
            })
          );
          return;
        }

        if (parsedUrl.pathname === "/v1/law/as-of") {
          res.end(
            JSON.stringify({
              doc_uri: parsedUrl.searchParams.get("doc_uri"),
              as_of_date: parsedUrl.searchParams.get("as_of_date"),
              consolidation_type: "official_consolidated",
              official_source_disclaimer: "Official source",
              evidence_pack: {
                query_as_of_date: parsedUrl.searchParams.get("as_of_date"),
                answer_mode: "knowledge",
                confidence: "high",
                evidence: [],
                wiki_context: [],
                warnings: [],
              },
            })
          );
          return;
        }

        if (parsedUrl.pathname === "/v1/law/hs-codes") {
          if (parsedUrl.searchParams.get("q") === "no-hs-match") {
            res.end(JSON.stringify({ items: [], total: 0, as_of: "2026-07-01" }));
            return;
          }
          res.end(
            JSON.stringify({
              items: [
                {
                  code: "09012110",
                  code_formatted: "0901.21.10",
                  level: 8,
                  chapter: "09",
                  description_vi: "Cà phê rang chưa khử caffein, chưa xay",
                  mfn_rate_pct: 30,
                  best_fta_regime: "EVFTA",
                  best_fta_rate_pct: 0,
                  best_fta_co_form: "EUR.1 / REX",
                  source_doc_uri: "vn/nd/2023/26-nd-cp",
                  source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160000",
                },
              ],
              total: 1,
              as_of: parsedUrl.searchParams.get("as_of") ?? "2026-07-01",
            })
          );
          return;
        }

        if (parsedUrl.pathname.startsWith("/v1/law/hs-codes/")) {
          const code = parsedUrl.pathname.slice("/v1/law/hs-codes/".length);
          res.end(
            JSON.stringify({
              code,
              code_formatted: "0901.21.10",
              level: 8,
              chapter: "09",
              description_vi: "Cà phê rang chưa khử caffein, chưa xay",
              breadcrumb: [{ code: "09", description_vi: "Cà phê, chè" }],
              children: [],
              rates: [
                {
                  regime: parsedUrl.searchParams.get("regime") ?? "EVFTA",
                  rate_pct: 0,
                  rate_text: "0%",
                  co_form: "EUR.1 / REX",
                  source_doc_uri: "vn/nd/2022/116-nd-cp",
                },
              ],
              as_of: parsedUrl.searchParams.get("as_of") ?? "2026-07-01",
            })
          );
          return;
        }

        if (parsedUrl.pathname === "/v1/law/procedures") {
          if (parsedUrl.searchParams.get("q") === "no-tthc-match") {
            res.end(
              JSON.stringify({
                items: [],
                pagination: { page: 1, page_size: 20, total_items: 0, total_pages: 0 },
                filters: { q: "no-tthc-match", level: null, agency_code: null, category: null, full_process: null },
              })
            );
            return;
          }
          res.end(
            JSON.stringify({
              items: [
                {
                  id: "01950000-0000-7000-8000-000000000201",
                  dvcqg_id: "2002043",
                  procedure_code: "2.002043.H26",
                  slug: "dang-ky-thanh-lap-doanh-nghiep",
                  name: "Đăng ký thành lập doanh nghiệp",
                  source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
                  legal_basis_count: 3,
                  linked_legal_basis_count: 3,
                  has_drift_alert: true,
                },
              ],
              pagination: { page: 1, page_size: 5, total_items: 1, total_pages: 1 },
              filters: {
                q: parsedUrl.searchParams.get("q"),
                level: parsedUrl.searchParams.get("level"),
                agency_code: parsedUrl.searchParams.get("agency_code"),
                category: parsedUrl.searchParams.get("category"),
                full_process: parsedUrl.searchParams.get("full_process") === "true",
              },
            })
          );
          return;
        }

        if (parsedUrl.pathname.startsWith("/v1/law/procedures/")) {
          const codeOrSlug = parsedUrl.pathname.slice("/v1/law/procedures/".length);
          res.end(
            JSON.stringify({
              id: "01950000-0000-7000-8000-000000000201",
              dvcqg_id: "2002043",
              procedure_code: codeOrSlug,
              slug: "dang-ky-thanh-lap-doanh-nghiep",
              name: "Đăng ký thành lập doanh nghiệp",
              source_url: `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${codeOrSlug}`,
              has_drift_alert: true,
              as_of_date: parsedUrl.searchParams.get("as_of_date") ?? "2026-07-01",
              legal_bases: [
                {
                  doc_number: "01/2021/NĐ-CP",
                  doc_uri: "vn/nd/2021/01-nd-cp",
                  effectiveness_status: "amended",
                  is_partially_repealed: false,
                  drift_alert: true,
                  drift_severity: "amended",
                  drift_message: "Văn bản căn cứ đã bị sửa đổi một phần tại mốc ngày tra cứu.",
                },
              ],
            })
          );
          return;
        }

        res.statusCode = 404;
        res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }));
      },
      async (mockOrigin) => {
        const byName = Object.fromEntries(bundle.Tool.map((t) => [t.name, t]));
        const fakeKey = "dos_sk_test_example";

        // 1. Fails closed when DOS_API_KEY is missing
        const missingRes = await executeFlowiseJs({
          code: byName.search_laws.func,
          env: {},
          params: { query: "hóa đơn điện tử" },
          mockOrigin,
        });
        assert.equal(missingRes.error?.code, "MISSING_API_KEY");
        assert.equal(requests.length, 0);

        // 2. Supports $vars.DOS_API_KEY fallback even when process === undefined (Flowise NodeVM)
        const varsOk = await executeFlowiseJs({
          code: byName.search_laws.func,
          env: undefined,
          vars: { DOS_API_KEY: fakeKey },
          params: { query: "hóa đơn điện tử", domains: '["tax", "einvoice"]' },
          mockOrigin,
        });
        assert.equal(varsOk.confidence, "high");
        assert.deepEqual(requests.at(-1).body.domains, ["tax", "einvoice"]);

        // 3. Rejects malformed domains JSON and scope=central + province locally
        const badDomains = await executeFlowiseJs({
          code: byName.search_laws.func,
          env: { DOS_API_KEY: fakeKey },
          params: { query: "thuế", domains: "[not-json" },
          mockOrigin,
        });
        assert.equal(badDomains.error?.code, "INVALID_DOMAINS");

        const badScope = await executeFlowiseJs({
          code: byName.search_laws.func,
          env: { DOS_API_KEY: fakeKey },
          params: { query: "thuế", scope: "central", province: "ha-noi" },
          mockOrigin,
        });
        assert.equal(badScope.error?.code, "INVALID_INPUT");

        // 4. search_laws comma-separated domains & insufficient_evidence fail-closed
        const searchOk = await executeFlowiseJs({
          code: byName.search_laws.func,
          env: { DOS_API_KEY: fakeKey },
          params: {
            query: "hóa đơn điện tử",
            domains: "tax, einvoice",
            as_of_date: "2026-01-01",
            limit: 3,
          },
          mockOrigin,
        });
        assert.equal(searchOk.confidence, "high");
        assert.equal(requests.at(-1).auth, `Bearer ${fakeKey}`);

        const searchEmpty = await executeFlowiseJs({
          code: byName.search_laws.func,
          env: { DOS_API_KEY: fakeKey },
          params: { query: "no-evidence" },
          mockOrigin,
        });
        assert.equal(searchEmpty.fail_closed_refusal, true);

        const search429 = await executeFlowiseJs({
          code: byName.search_laws.func,
          env: { DOS_API_KEY: fakeKey },
          params: { query: "rate-limit" },
          mockOrigin,
        });
        assert.equal(search429.status, 429);
        assert.equal(search429.request_id, "req_test_148");
        assert.equal(JSON.stringify(search429).includes(fakeKey), false);

        // 5. verify_citation validation, 402 error, and happy path
        const verifyBadDate = await executeFlowiseJs({
          code: byName.verify_citation.func,
          env: { DOS_API_KEY: fakeKey },
          params: { claim_text: "test", cited_doc_number: "123/2020/NĐ-CP", as_of_date: "01-01-2026" },
          mockOrigin,
        });
        assert.equal(verifyBadDate.error?.code, "INVALID_DATE_RANGE");

        const verify402 = await executeFlowiseJs({
          code: byName.verify_citation.func,
          env: { DOS_API_KEY: fakeKey },
          params: { claim_text: "test", cited_doc_number: "payment-req" },
          mockOrigin,
        });
        assert.equal(verify402.status, 402);
        assert.equal(JSON.stringify(verify402).includes(fakeKey), false);

        const verifyOk = await executeFlowiseJs({
          code: byName.verify_citation.func,
          env: { DOS_API_KEY: fakeKey },
          params: {
            claim_text: "Hóa đơn điện tử khởi tạo từ máy tính tiền",
            cited_doc_number: "123/2020/NĐ-CP",
            cited_article: "Điều 10",
            as_of_date: "2026-01-01",
          },
          mockOrigin,
        });
        assert.equal(verifyOk.verdict, "supported");

        // 6. check_effectiveness URI length guard & happy path
        const effShortUri = await executeFlowiseJs({
          code: byName.check_effectiveness.func,
          env: { DOS_API_KEY: fakeKey },
          params: { doc_uri_or_node_uri: "vn/nd", as_of_date: "2026-01-01" },
          mockOrigin,
        });
        assert.equal(effShortUri.error?.code, "INVALID_URI");

        const effOk = await executeFlowiseJs({
          code: byName.check_effectiveness.func,
          env: { DOS_API_KEY: fakeKey },
          params: {
            doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10",
            as_of_date: "2026-01-01",
          },
          mockOrigin,
        });
        assert.equal(effOk.effectiveness_status, "effective");

        // 7. get_law_as_of invalid locale guard & happy path
        const asOfBadLocale = await executeFlowiseJs({
          code: byName.get_law_as_of.func,
          env: { DOS_API_KEY: fakeKey },
          params: { doc_uri: "vn/nd/2020/123-nd-cp", as_of_date: "2026-01-01", locale: "fr" },
          mockOrigin,
        });
        assert.equal(asOfBadLocale.error?.code, "INVALID_INPUT");

        const asOfOk = await executeFlowiseJs({
          code: byName.get_law_as_of.func,
          env: { DOS_API_KEY: fakeKey },
          params: {
            doc_uri: "vn/nd/2020/123-nd-cp",
            as_of_date: "2026-01-01",
            locale: "vi",
          },
          mockOrigin,
        });
        assert.equal(asOfOk.consolidation_type, "official_consolidated");
        assert.equal(
          requests.at(-1).url,
          "/v1/law/as-of?doc_uri=vn%2Fnd%2F2020%2F123-nd-cp&as_of_date=2026-01-01&locale=vi"
        );

        // 8. search_hs_codes validation, empty fail-closed, and happy path
        const hsBadChapter = await executeFlowiseJs({
          code: byName.search_hs_codes.func,
          env: { DOS_API_KEY: fakeKey },
          params: { q: "cà phê", chapter: "9" },
          mockOrigin,
        });
        assert.equal(hsBadChapter.error?.code, "INVALID_INPUT");

        const hsBadRegime = await executeFlowiseJs({
          code: byName.search_hs_codes.func,
          env: { DOS_API_KEY: fakeKey },
          params: { q: "cà phê", regime: "UNKNOWN_FTA" },
          mockOrigin,
        });
        assert.equal(hsBadRegime.error?.code, "INVALID_INPUT");

        const hsEmpty = await executeFlowiseJs({
          code: byName.search_hs_codes.func,
          env: { DOS_API_KEY: fakeKey },
          params: { q: "no-hs-match" },
          mockOrigin,
        });
        assert.equal(hsEmpty.fail_closed_refusal, true);

        const hsOk = await executeFlowiseJs({
          code: byName.search_hs_codes.func,
          env: { DOS_API_KEY: fakeKey },
          params: { q: "cà phê", chapter: "09", level: 8, regime: "EVFTA", as_of: "2026-07-01", limit: 5 },
          mockOrigin,
        });
        assert.equal(hsOk.items[0].code, "09012110");
        assert.equal(
          requests.at(-1).url,
          "/v1/law/hs-codes?q=c%C3%A0%20ph%C3%AA&chapter=09&level=8&regime=EVFTA&as_of=2026-07-01&limit=5"
        );

        // 9. get_hs_code_detail dotted-code normalization & invalid code guard
        const hsDetailBad = await executeFlowiseJs({
          code: byName.get_hs_code_detail.func,
          env: { DOS_API_KEY: fakeKey },
          params: { code: "../etc/passwd" },
          mockOrigin,
        });
        assert.equal(hsDetailBad.error?.code, "INVALID_HS_CODE");

        const hsDetailOk = await executeFlowiseJs({
          code: byName.get_hs_code_detail.func,
          env: { DOS_API_KEY: fakeKey },
          params: { code: "0901.21.10", regime: "EVFTA", as_of: "2026-07-01" },
          mockOrigin,
        });
        assert.equal(hsDetailOk.code, "09012110");
        assert.equal(
          requests.at(-1).url,
          "/v1/law/hs-codes/09012110?regime=EVFTA&as_of=2026-07-01"
        );

        // 10. search_procedures validation, empty fail-closed, DVCQG provenance & drift warning
        const procBadLevel = await executeFlowiseJs({
          code: byName.search_procedures.func,
          env: { DOS_API_KEY: fakeKey },
          params: { q: "doanh nghiệp", level: "district" },
          mockOrigin,
        });
        assert.equal(procBadLevel.error?.code, "INVALID_INPUT");

        const procEmpty = await executeFlowiseJs({
          code: byName.search_procedures.func,
          env: { DOS_API_KEY: fakeKey },
          params: { q: "no-tthc-match" },
          mockOrigin,
        });
        assert.equal(procEmpty.fail_closed_refusal, true);

        const procOk = await executeFlowiseJs({
          code: byName.search_procedures.func,
          env: { DOS_API_KEY: fakeKey },
          params: { q: "doanh nghiệp", level: "province", full_process: true, page_size: 5 },
          mockOrigin,
        });
        assert.equal(procOk.provenance_portal, "https://dichvucong.gov.vn/");
        assert.ok(procOk.drift_warning_vi?.includes("has_drift_alert"));

        // 11. get_procedure path-traversal guard, DVCQG provenance verification & fail-closed drift warning
        const getProcBad = await executeFlowiseJs({
          code: byName.get_procedure.func,
          env: { DOS_API_KEY: fakeKey },
          params: { code_or_slug: "..secret" },
          mockOrigin,
        });
        assert.equal(getProcBad.error?.code, "INVALID_PROCEDURE_CODE");

        const getProcOk = await executeFlowiseJs({
          code: byName.get_procedure.func,
          env: { DOS_API_KEY: fakeKey },
          params: { code_or_slug: "2.002043.H26", as_of_date: "2026-07-01" },
          mockOrigin,
        });
        assert.equal(getProcOk.provenance_verified, true);
        assert.equal(getProcOk.fail_closed_drift_warning, true);
        assert.ok(getProcOk.source_url.startsWith("https://dichvucong.gov.vn/"));
        assert.equal(
          requests.at(-1).url,
          "/v1/law/procedures/2.002043.H26?as_of_date=2026-07-01"
        );
      }
    );
  });
});

describe("Dify OpenAPI tool & Chatflow DSL templates (workflows/dify/)", () => {
  it("contains all expected Dify files and parses YAML schemas cleanly", () => {
    for (const file of DIFY_FILES) {
      const full = join(DIFY_DIR, file);
      assert.ok(existsSync(full), `Missing workflows/dify/${file}`);
      if (file.endsWith(".yaml") || file.endsWith(".yml")) {
        assert.doesNotThrow(
          () => parseSimpleYaml(readFileSync(full, "utf8")),
          `${file} must parse cleanly as YAML`
        );
      }
    }
  });

  it("validates dos-law-openapi-tool.yaml has all 14 operations, HS/FTA & TTHC paths, and canonical schemas", () => {
    const spec = parseSimpleYaml(readFileSync(join(DIFY_DIR, "dos-law-openapi-tool.yaml"), "utf8"));
    assert.equal(spec.openapi, "3.0.3");
    assert.equal(spec.servers?.[0]?.url, "https://api.dos.ai/v1/law");

    const paths = spec.paths ?? {};
    const expectedPaths = [
      "/search",
      "/article",
      "/as-of",
      "/effectiveness",
      "/compare",
      "/related",
      "/recent-changes",
      "/catalog",
      "/wiki/topics",
      "/citations/verify",
      "/hs-codes",
      "/hs-codes/{code}",
      "/procedures",
      "/procedures/{codeOrSlug}",
    ];
    assert.deepEqual(Object.keys(paths), expectedPaths);

    assert.equal(paths["/hs-codes"]?.get?.operationId, "searchHsCodes");
    assert.equal(paths["/hs-codes/{code}"]?.get?.operationId, "getHsCodeDetail");
    assert.equal(paths["/procedures"]?.get?.operationId, "searchProcedures");
    assert.equal(paths["/procedures/{codeOrSlug}"]?.get?.operationId, "getProcedure");

    const hsParams = (paths["/hs-codes"].get.parameters ?? []).map((p) => p.name);
    assert.deepEqual(hsParams, ["q", "chapter", "level", "regime", "as_of", "as_of_date", "page", "limit"]);

    const hsDetailParams = (paths["/hs-codes/{code}"].get.parameters ?? []).map((p) => p.name);
    assert.deepEqual(hsDetailParams, ["code", "regime", "as_of", "as_of_date"]);

    const procParams = (paths["/procedures"].get.parameters ?? []).map((p) => p.name);
    assert.deepEqual(procParams, ["q", "level", "agency_code", "category", "full_process", "page", "page_size"]);

    const procDetailParams = (paths["/procedures/{codeOrSlug}"].get.parameters ?? []).map((p) => p.name);
    assert.deepEqual(procDetailParams, ["codeOrSlug", "as_of_date"]);

    const schemas = spec.components?.schemas ?? {};
    assert.deepEqual(schemas.HsCodeLevel?.enum, [2, 4, 6, 8]);
    assert.equal(schemas.HsTariffRegime?.enum?.length, 21);
    assert.deepEqual(schemas.ProcedureLevel?.enum, ["ministry", "province", "ward"]);
    assert.ok(String(paths["/procedures"].get.description).includes("https://dichvucong.gov.vn/"));
    assert.ok(String(paths["/procedures/{codeOrSlug}"].get.description).includes("https://dichvucong.gov.vn/"));
  });

  it("validates vn-legal-assistant.dsl.yml graph integrity, 6 wired tools, DVCQG provenance, drift handling, and bilingual disclaimers", () => {
    const raw = readFileSync(join(DIFY_DIR, "vn-legal-assistant.dsl.yml"), "utf8");
    const dsl = parseSimpleYaml(raw);

    assert.equal(dsl.kind, "app");
    assert.equal(dsl.app?.mode, "advanced-chat");

    const nodes = dsl.workflow?.graph?.nodes ?? [];
    const edges = dsl.workflow?.graph?.edges ?? [];
    assert.ok(nodes.length >= 20, "Expected multi-branch Law + HS/FTA + TTHC Chatflow nodes");
    assert.ok(edges.length >= 19, "Expected connected edges across all branches");

    const nodeIds = new Set(nodes.map((n) => String(n.id)));
    assert.equal(nodeIds.size, nodes.length, "Dify node IDs must be unique");
    for (const edge of edges) {
      assert.ok(nodeIds.has(String(edge.source)), `Dify edge source missing: ${edge.source}`);
      assert.ok(nodeIds.has(String(edge.target)), `Dify edge target missing: ${edge.target}`);
    }

    const toolNames = nodes
      .filter((n) => n.data?.type === "tool")
      .map((n) => n.data?.tool_name)
      .sort();
    assert.deepEqual(toolNames, [
      "getHsCodeDetail",
      "getProcedure",
      "searchHsCodes",
      "searchLaws",
      "searchProcedures",
      "verifyCitation",
    ]);

    const llmNodes = nodes.filter((n) => n.data?.type === "llm");
    assert.equal(llmNodes.length, 3, "Expected LLM nodes for Law, HS/FTA, and TTHC branches");
    for (const llmNode of llmNodes) {
      const sysPrompt = llmNode.data?.prompt_template?.find((p) => p.role === "system")?.text ?? "";
      assert.ok(sysPrompt.includes("https://dichvucong.gov.vn/"), `${llmNode.id} missing DVCQG URL provenance`);
      assert.ok(
        sysPrompt.includes("không phải tư vấn pháp lý") || sysPrompt.includes("không phải tư vấn"),
        `${llmNode.id} missing Vietnamese non-professional-advice disclaimer`
      );
      assert.ok(
        sysPrompt.includes("does not constitute professional legal"),
        `${llmNode.id} missing English non-professional-advice disclaimer`
      );
      assert.ok(llmNode.data?.model?.completion_params?.temperature <= 0.2);
    }

    const tthcSysPrompt =
      llmNodes
        .find((n) => String(n.id) === "1734000001025")
        ?.data?.prompt_template?.find((p) => p.role === "system")?.text ?? "";
    for (const marker of [
      "https://dichvucong.gov.vn/",
      "has_drift_alert",
      "drift_alert",
      "drift_severity",
      "drift_message",
      "expired",
      "partially_repealed",
    ]) {
      assert.ok(tthcSysPrompt.includes(marker), `TTHC system prompt missing ${marker}`);
    }

    // Execute embedded Python normalize node (1734000001002) against all built-in suggested questions
    const normalizeMatch = raw.match(/      - data:\n          code: \|\n([\s\S]*?)\n          code_language: python3/);
    assert.ok(normalizeMatch, "Missing normalize code node 1734000001002 block");
    const normalizeCode = normalizeMatch[1]
      .split("\n")
      .map((line) => (line.startsWith("            ") ? line.slice(12) : line))
      .join("\n");
    const suggested = dsl.workflow?.features?.suggested_questions ?? [];
    assert.equal(suggested.length, 5, "Expected 5 built-in suggested questions (3 law + 1 HS + 1 TTHC)");

    const pyRunner = `
import json, sys
ns = {}
exec(sys.argv[1], ns)
main = ns["main"]
cases = json.loads(sys.argv[2])
out = [main(q, "", "all", "auto") for q in cases]
print(json.dumps(out, ensure_ascii=False))
`;
    // Zero-result HS/TTHC branches fall back to searchLaws (1734000001003) instead of dead-ending
    const hsFalseEdge = edges.find(
      (e) => String(e.source) === "1734000001013" && String(e.sourceHandle) === "false"
    );
    const tthcFalseEdge = edges.find(
      (e) => String(e.source) === "1734000001023" && String(e.sourceHandle) === "false"
    );
    assert.equal(String(hsFalseEdge?.target), "1734000001003", "HS zero-result branch must fall back to searchLaws");
    assert.equal(String(tthcFalseEdge?.target), "1734000001003", "TTHC zero-result branch must fall back to searchLaws");

    const extraCases = [
      "Tra cứu mã HS vàng trang sức",
      "Quy định về quy tắc xuất xứ trong CPTPP",
      "Nghị định 116/2022/NĐ-CP về biểu thuế EVFTA còn hiệu lực không?",
      "Thủ tục hành chính 2.002043.H26 cấp C/O EVFTA",
      "Lương 15000000 đồng/tháng đóng thuế TNCN thế nào?",
      "Thuế suất thuế TNDN ưu đãi cho doanh nghiệp công nghệ cao?",
      "Nghị định 61/2018/NĐ-CP về cơ chế một cửa trong giải quyết thủ tục hành chính còn hiệu lực không?",
      "Thủ tục hành chính đăng ký kết hôn tại ngày 2026-07-01",
      "Tra cứu mã HS cà phê và thuế suất EVFTA",
    ];
    const pyRes = spawnSync(
      "python3",
      ["-c", pyRunner, normalizeCode, JSON.stringify([...suggested, ...extraCases])],
      { encoding: "utf8" }
    );
    assert.equal(pyRes.status, 0, `Python normalize execution failed: ${pyRes.stderr}`);
    const results = JSON.parse(pyRes.stdout);
    assert.equal(results[0].resolved_mode, "law");
    assert.equal(results[1].resolved_mode, "law");
    assert.equal(results[1].effective_date, "2026-07-01");
    assert.equal(results[2].resolved_mode, "law");
    assert.equal(results[3].resolved_mode, "hs_tariff");
    assert.equal(results[3].short_query, "09012110");
    assert.equal(results[3].effective_date, "2026-07-01");
    assert.equal(results[4].resolved_mode, "tthc");
    assert.equal(results[4].short_query, "đăng ký thành lập doanh nghiệp");
    // Regressions: Unicode word boundary, FTA/Decree/salary/CIT law routing, TTHC precedence, date & regime extraction
    assert.equal(results[5].resolved_mode, "hs_tariff");
    assert.equal(results[5].short_query, "vàng trang sức");
    assert.equal(results[6].resolved_mode, "law");
    assert.equal(results[7].resolved_mode, "law");
    assert.equal(results[8].resolved_mode, "tthc");
    assert.equal(results[8].short_query, "2.002043.H26");
    assert.equal(results[9].resolved_mode, "law");
    assert.equal(results[10].resolved_mode, "law");
    assert.equal(results[11].resolved_mode, "law");
    assert.equal(results[12].resolved_mode, "tthc");
    assert.equal(results[12].short_query, "đăng ký kết hôn");
    assert.equal(results[12].effective_date, "2026-07-01");
    assert.equal(results[13].resolved_mode, "hs_tariff");
    assert.equal(results[13].short_query, "cà phê");
    assert.equal(results[13].detected_regime, "EVFTA");
  });
});

describe("Bilingual README parity, secret hygiene & boundary checks", () => {
  it("enforces zero retired law.dos.ai hostnames, zero hardcoded secrets, and zero tenant_org_id fields", () => {
    const allPaths = [
      ...DIFY_FILES.map((f) => join(DIFY_DIR, f)),
      ...MAKE_FILES.map((f) => join(MAKE_DIR, f)),
      ...FLOWISE_FILES.map((f) => join(FLOWISE_DIR, f)),
    ];

    for (const filePath of allPaths) {
      const content = readFileSync(filePath, "utf8");
      assert.equal(RETIRED_HOST_RE.test(content), false, `Retired law.dos.ai host found in ${filePath}`);
      assert.equal(REAL_KEY_RE.test(content), false, `Hardcoded dos_sk_ secret found in ${filePath}`);
      if (filePath.endsWith(".json")) {
        const parsed = JSON.parse(content);
        assert.equal(
          hasKeyRecursive(parsed, "tenant_org_id"),
          false,
          `tenant_org_id must never appear in ${filePath}`
        );
      }
    }
  });

  it("maintains Make.com EN/VI README switcher links and parity", () => {
    const en = readFileSync(join(MAKE_DIR, "README.md"), "utf8");
    const vi = readFileSync(join(MAKE_DIR, "README.vi.md"), "utf8");

    assert.ok(en.includes("./README.vi.md"), "Make README.md missing ./README.vi.md switcher");
    assert.ok(vi.includes("./README.md"), "Make README.vi.md missing ./README.md switcher");

    for (const requiredToken of [
      "law-search-and-verify.blueprint.json",
      "legal-watch-webhook-alert.blueprint.json",
      "https://api.dos.ai/v1/law",
      "https://luat.app/api-mcp",
      "https://luat.app",
      "X-DOS-Legal-Timestamp",
      "X-DOS-Legal-Delivery-Id",
      "X-DOS-Legal-Signature",
      "WEBHOOK_REPLAY_EXPIRED",
      "<DOS_WEBHOOK_SECRET>",
      "enable_telegram",
      "enable_slack",
      "enable_email",
      "handleErrors: false",
      "300",
      "Telegram",
      "Slack",
      "Email",
      "insufficient_evidence",
      "JSON pass-through",
      "Get request headers",
    ]) {
      assert.ok(en.includes(requiredToken), `Make README.md missing ${requiredToken}`);
      assert.ok(vi.includes(requiredToken), `Make README.vi.md missing ${requiredToken}`);
    }
  });

  it("maintains Dify EN/VI README switcher links and parity", () => {
    const en = readFileSync(join(DIFY_DIR, "README.md"), "utf8");
    const vi = readFileSync(join(DIFY_DIR, "README.vi.md"), "utf8");

    assert.ok(en.includes("./README.vi.md"), "Dify README.md missing ./README.vi.md switcher");
    assert.ok(vi.includes("./README.md"), "Dify README.vi.md missing ./README.md switcher");

    for (const requiredToken of [
      "dos-law-openapi-tool.yaml",
      "vn-legal-assistant.dsl.yml",
      "37 REST / 22 MCP",
      "searchLaws",
      "verifyCitation",
      "searchHsCodes",
      "getHsCodeDetail",
      "searchProcedures",
      "getProcedure",
      "https://api.dos.ai/v1/law",
      "https://dichvucong.gov.vn/",
      "has_drift_alert",
      "insufficient_evidence",
    ]) {
      assert.ok(en.includes(requiredToken), `Dify README.md missing ${requiredToken}`);
      assert.ok(vi.includes(requiredToken), `Dify README.vi.md missing ${requiredToken}`);
    }
  });

  it("maintains Flowise EN/VI README switcher links and parity", () => {
    const en = readFileSync(join(FLOWISE_DIR, "README.md"), "utf8");
    const vi = readFileSync(join(FLOWISE_DIR, "README.vi.md"), "utf8");

    assert.ok(en.includes("./README.vi.md"), "Flowise README.md missing ./README.vi.md switcher");
    assert.ok(vi.includes("./README.md"), "Flowise README.vi.md missing ./README.md switcher");

    for (const requiredToken of [
      "vn-legal-agentflow.json",
      "dos-law-custom-tools.json",
      "37 REST / 22 MCP",
      "search_laws",
      "verify_citation",
      "check_effectiveness",
      "get_law_as_of",
      "search_hs_codes",
      "get_hs_code_detail",
      "search_procedures",
      "get_procedure",
      "https://api.dos.ai/v1/law",
      "https://api.dos.ai/mcp/law",
      "https://luat.app/api-mcp",
      "https://dichvucong.gov.vn/",
      "has_drift_alert",
      "process.env.DOS_API_KEY",
      "$vars.DOS_API_KEY",
      "TOOL_FUNCTION_EXTERNAL_DEP=node-fetch",
      "insufficient_evidence",
    ]) {
      assert.ok(en.includes(requiredToken), `Flowise README.md missing ${requiredToken}`);
      assert.ok(vi.includes(requiredToken), `Flowise README.vi.md missing ${requiredToken}`);
    }
  });
});
