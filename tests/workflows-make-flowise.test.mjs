import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const MAKE_DIR = join(REPO_ROOT, "workflows/make");
const FLOWISE_DIR = join(REPO_ROOT, "workflows/flowise");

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

async function executeFlowiseCustomTool(tool, { env = {}, vars, params = {}, mockOrigin }) {
  const paramNames = Object.keys(params).map((k) => `$${k}`);
  const paramValues = Object.values(params);

  const rewrittenFetch = (url, init) => {
    const parsed = new URL(String(url));
    assert.equal(parsed.origin, "https://api.dos.ai", `Unexpected origin called by ${tool.name}: ${parsed.origin}`);
    const localUrl = `${mockOrigin}${parsed.pathname}${parsed.search}`;
    return globalThis.fetch(localUrl, init);
  };

  const sandbox = {
    process: { env: { ...env } },
    $vars: vars,
    fetch: rewrittenFetch,
    URLSearchParams,
    AbortSignal,
    console,
    require: (mod) => {
      throw new Error(`Unexpected require('${mod}') when global fetch is provided`);
    },
  };

  const context = vm.createContext(sandbox);
  const runner = vm.runInContext(
    `(async function(${paramNames.join(", ")}) {\n${tool.func}\n})`,
    context
  );
  const rawResult = await runner(...paramValues);
  assert.equal(typeof rawResult, "string", `${tool.name} must return a string`);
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

  it("validates law-search-and-verify.blueprint.json structure, endpoints, confidence filter, and fail-closed fallback", () => {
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

    const httpModules = modules.filter((m) => m.module === "http:ActionSendData");
    assert.equal(httpModules.length, 2, "Expected /search and /citations/verify HTTP modules");

    const searchMod = httpModules.find((m) => m.mapper?.url === "https://api.dos.ai/v1/law/search");
    const verifyMod = httpModules.find(
      (m) => m.mapper?.url === "https://api.dos.ai/v1/law/citations/verify"
    );
    assert.ok(searchMod, "Missing POST https://api.dos.ai/v1/law/search module");
    assert.ok(verifyMod, "Missing POST https://api.dos.ai/v1/law/citations/verify module");
    assert.equal(searchMod.mapper.method, "post");
    assert.equal(verifyMod.mapper.method, "post");

    const router = modules.find((m) => m.module === "builtin:BasicRouter");
    assert.ok(router && Array.isArray(router.routes) && router.routes.length === 2);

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
    assert.equal(responseModules.length, 2, "Expected grounded response + fail-closed fallback response");
    const groundedResp = responseModules.find((m) => !m.filter?.fallback);
    const fallbackResp = responseModules.find((m) => m.filter?.fallback === true);
    assert.ok(groundedResp && fallbackResp);
    assert.ok(groundedResp.mapper.body.includes("node_uri"), "Grounded response must include Canonical URI");
    assert.ok(groundedResp.mapper.body.includes("official_url"), "Grounded response must include official_url");
    assert.ok(fallbackResp.mapper.body.includes("insufficient_evidence"));
    assert.ok(fallbackResp.mapper.body.includes("https://luat.app"));
  });

  it("validates legal-watch-webhook-alert.blueprint.json HMAC-SHA256 verification, replay check, and channel routing", () => {
    const blueprint = JSON.parse(
      readFileSync(join(MAKE_DIR, "legal-watch-webhook-alert.blueprint.json"), "utf8")
    );
    assert.equal(typeof blueprint.name, "string");
    assert.ok(Array.isArray(blueprint.flow) && blueprint.flow.length >= 3);
    assert.equal(blueprint.metadata?.version, 1);

    const modules = flattenMakeModules(blueprint.flow);
    const ids = modules.map((m) => m.id);
    assert.equal(new Set(ids).size, ids.length, "Make module IDs must be unique");

    const webhook = modules.find((m) => m.module === "gateway:CustomWebHook");
    assert.ok(webhook, "Missing gateway:CustomWebHook trigger");
    assert.equal(webhook.parameters?.getHeaders, true);
    assert.equal(webhook.parameters?.jsonPassThrough, true);

    const rawJson = JSON.stringify(blueprint);
    for (const headerName of [
      "x-dos-legal-timestamp",
      "x-dos-legal-delivery-id",
      "x-dos-legal-signature",
    ]) {
      assert.ok(rawJson.includes(headerName), `Missing header reference ${headerName}`);
    }
    assert.ok(
      rawJson.includes("sha256(") && rawJson.includes("webhook_secret"),
      "Must compute HMAC-SHA256 over timestamp + '.' + rawBody using sha256()"
    );
    assert.ok(rawJson.includes("301"), "Must enforce ±300s replay window");

    const parseJsonMod = modules.find((m) => m.module === "json:ParseJSON");
    assert.ok(parseJsonMod, "Missing json:ParseJSON step after signature verification");
    const sigConditions = parseJsonMod.filter?.conditions?.flat() ?? [];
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

    const unauthorizedResp = modules.find(
      (m) => m.module === "gateway:WebhookRespond" && Number(m.mapper?.status) === 401
    );
    assert.ok(unauthorizedResp && unauthorizedResp.filter?.fallback === true);

    assert.ok(modules.some((m) => m.module === "telegram:sendAMessage"), "Missing Telegram alert route");
    assert.ok(modules.some((m) => m.module === "slack:createMessage"), "Missing Slack alert route");
    assert.ok(modules.some((m) => m.module === "email:sendAnEmail"), "Missing Email alert route");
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

  it("validates vn-legal-agentflow.json graph structure, MCP/REST wiring, and fail-closed Vietnamese prompt", () => {
    const flow = JSON.parse(readFileSync(join(FLOWISE_DIR, "vn-legal-agentflow.json"), "utf8"));
    assert.ok(Array.isArray(flow.nodes) && flow.nodes.length >= 5);
    assert.ok(Array.isArray(flow.edges) && flow.edges.length >= 4);

    const nodeIds = new Set(flow.nodes.map((n) => n.id));
    assert.equal(nodeIds.size, flow.nodes.length, "Flowise node IDs must be unique");

    for (const node of flow.nodes) {
      assert.equal(node.type, "agentFlow");
      assert.equal(typeof node.position?.x, "number");
      assert.equal(typeof node.position?.y, "number");
      assert.equal(typeof node.data?.name, "string");
      assert.equal(typeof node.data?.type, "string");
    }

    for (const edge of flow.edges) {
      assert.ok(nodeIds.has(edge.source), `Edge source missing: ${edge.source}`);
      assert.ok(nodeIds.has(edge.target), `Edge target missing: ${edge.target}`);
      assert.ok(edge.sourceHandle && edge.targetHandle, "Edge handles must be defined");
    }

    const startNode = flow.nodes.find((n) => n.data.name === "startAgentflow");
    const httpNode = flow.nodes.find((n) => n.data.name === "httpAgentflow");
    const condNode = flow.nodes.find((n) => n.data.name === "conditionAgentflow");
    const agentNode = flow.nodes.find((n) => n.data.name === "agentAgentflow");
    const replyNode = flow.nodes.find((n) => n.data.name === "directReplyAgentflow");
    assert.ok(startNode && httpNode && condNode && agentNode && replyNode);

    assert.equal(httpNode.data.inputs?.httpMethod, "POST");
    assert.equal(httpNode.data.inputs?.httpUrl, "https://api.dos.ai/v1/law/search");
    assert.ok(String(httpNode.data.inputs?.headers).includes("$vars.DOS_API_KEY"));

    const condRules = condNode.data.inputs?.conditions ?? [];
    assert.ok(
      condRules.some(
        (r) => r.operation === "notEqual" && r.value2 === "insufficient_evidence"
      ),
      "Condition node must block confidence == insufficient_evidence"
    );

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
      "verify_citation",
      "node_uri",
      "version_id",
      "official_url",
      "insufficient_evidence",
      "https://luat.app",
    ]) {
      assert.ok(sysPrompt.includes(requiredMarker), `System prompt missing ${requiredMarker}`);
    }
    assert.ok(
      agentNode.data.inputs?.agentModelConfig?.temperature <= 0.2,
      "Agent temperature should stay low to prevent citation drift"
    );
    assert.ok(replyNode.data.inputs?.directReplyMessage?.includes("https://luat.app"));
  });

  it("validates dos-law-custom-tools.json definitions and executes all 4 tools offline against a mock gateway", async () => {
    const bundle = JSON.parse(readFileSync(join(FLOWISE_DIR, "dos-law-custom-tools.json"), "utf8"));
    assert.ok(Array.isArray(bundle.Tool), "dos-law-custom-tools.json must expose Tool array");

    const toolNames = bundle.Tool.map((t) => t.name);
    assert.deepEqual(toolNames, [
      "search_laws",
      "verify_citation",
      "check_effectiveness",
      "get_law_as_of",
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

        res.statusCode = 404;
        res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }));
      },
      async (mockOrigin) => {
        const byName = Object.fromEntries(bundle.Tool.map((t) => [t.name, t]));
        const fakeKey = "dos_sk_test_example";

        // 1. Fails closed when DOS_API_KEY is missing
        const missingRes = await executeFlowiseCustomTool(byName.search_laws, {
          env: {},
          params: { query: "hóa đơn điện tử" },
          mockOrigin,
        });
        assert.equal(missingRes.error?.code, "MISSING_API_KEY");
        assert.equal(requests.length, 0);

        // 2. Rejects scope=central + province locally
        const badScope = await executeFlowiseCustomTool(byName.search_laws, {
          env: { DOS_API_KEY: fakeKey },
          params: { query: "thuế", scope: "central", province: "ha-noi" },
          mockOrigin,
        });
        assert.equal(badScope.error?.code, "INVALID_INPUT");
        assert.equal(requests.length, 0);

        // 3. search_laws happy path
        const searchOk = await executeFlowiseCustomTool(byName.search_laws, {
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
        assert.equal(requests.at(-1).method, "POST");
        assert.equal(requests.at(-1).url, "/v1/law/search");
        assert.equal(requests.at(-1).auth, `Bearer ${fakeKey}`);
        assert.deepEqual(requests.at(-1).body.domains, ["tax", "einvoice"]);

        // 4. search_laws insufficient_evidence adds fail_closed_refusal
        const searchEmpty = await executeFlowiseCustomTool(byName.search_laws, {
          env: { DOS_API_KEY: fakeKey },
          params: { query: "no-evidence" },
          mockOrigin,
        });
        assert.equal(searchEmpty.fail_closed_refusal, true);

        // 5. search_laws 429 error preserves request_id without leaking key
        const search429 = await executeFlowiseCustomTool(byName.search_laws, {
          env: { DOS_API_KEY: fakeKey },
          params: { query: "rate-limit" },
          mockOrigin,
        });
        assert.equal(search429.status, 429);
        assert.equal(search429.request_id, "req_test_148");
        assert.equal(JSON.stringify(search429).includes(fakeKey), false);

        // 6. verify_citation happy path
        const verifyOk = await executeFlowiseCustomTool(byName.verify_citation, {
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
        assert.equal(requests.at(-1).url, "/v1/law/citations/verify");

        // 7. check_effectiveness happy path
        const effOk = await executeFlowiseCustomTool(byName.check_effectiveness, {
          env: { DOS_API_KEY: fakeKey },
          params: {
            doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10",
            as_of_date: "2026-01-01",
          },
          mockOrigin,
        });
        assert.equal(effOk.effectiveness_status, "effective");
        assert.equal(requests.at(-1).url, "/v1/law/effectiveness");

        // 8. get_law_as_of happy path
        const asOfOk = await executeFlowiseCustomTool(byName.get_law_as_of, {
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
      }
    );
  });
});

describe("Bilingual README parity, secret hygiene & boundary checks", () => {
  it("enforces zero retired law.dos.ai hostnames, zero hardcoded secrets, and zero tenant_org_id fields", () => {
    const allPaths = [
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

  it("maintains Flowise EN/VI README switcher links and parity", () => {
    const en = readFileSync(join(FLOWISE_DIR, "README.md"), "utf8");
    const vi = readFileSync(join(FLOWISE_DIR, "README.vi.md"), "utf8");

    assert.ok(en.includes("./README.vi.md"), "Flowise README.md missing ./README.vi.md switcher");
    assert.ok(vi.includes("./README.md"), "Flowise README.vi.md missing ./README.md switcher");

    for (const requiredToken of [
      "vn-legal-agentflow.json",
      "dos-law-custom-tools.json",
      "search_laws",
      "verify_citation",
      "check_effectiveness",
      "get_law_as_of",
      "https://api.dos.ai/v1/law",
      "https://api.dos.ai/mcp/law",
      "https://luat.app/api-mcp",
      "process.env.DOS_API_KEY",
      "$vars.DOS_API_KEY",
      "insufficient_evidence",
    ]) {
      assert.ok(en.includes(requiredToken), `Flowise README.md missing ${requiredToken}`);
      assert.ok(vi.includes(requiredToken), `Flowise README.vi.md missing ${requiredToken}`);
    }
  });
});
