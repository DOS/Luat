import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const CANONICAL_MCP_ENDPOINT = "https://api.dos.ai/mcp/law";
const CANONICAL_PROTOCOL_VERSION = "2025-03-26";
const EXPECTED_AUTH_HEADER = "Bearer ${DOS_API_KEY}";

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const REAL_SECRET_RE = /dos_sk_[A-Za-z0-9]{20,}/;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/i;
const DEPRECATED_AI_SDK_RE = /\b(experimental_createMCPClient|maxSteps|CoreMessage)\b/;

const CONNECTOR_DIR = "connectors/agent-frameworks";
const CONFIG_FILES = [
  "connectors/agent-frameworks/langgraph-mcp.json",
  "connectors/agent-frameworks/autogen-mcp-workbench.json",
  "connectors/agent-frameworks/haystack-mcp-toolset.json",
  "connectors/agent-frameworks/vercel-ai-sdk-mcp.json",
];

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

function walkFiles(dirRel) {
  const results = [];
  const start = join(REPO_ROOT, dirRel);
  if (!existsSync(start)) return results;

  const stack = [start];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of readdirSync(current)) {
      const full = join(current, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        stack.push(full);
      } else if (st.isFile()) {
        results.push(relative(REPO_ROOT, full).replace(/\\/g, "/"));
      }
    }
  }
  return results.sort();
}

function assertExactToolParity(actualNames, expectedNames, label) {
  assert.ok(Array.isArray(actualNames), `${label} must be an array`);
  assert.equal(
    actualNames.length,
    expectedNames.length,
    `${label} must have exactly ${expectedNames.length} tools, got ${actualNames.length}`
  );
  const actualSet = new Set(actualNames);
  assert.equal(
    actualSet.size,
    actualNames.length,
    `${label} contains duplicate tool names`
  );
  const expectedSet = new Set(expectedNames);
  const missing = expectedNames.filter((name) => !actualSet.has(name));
  const extra = actualNames.filter((name) => !expectedSet.has(name));
  assert.deepEqual(
    { missing, extra },
    { missing: [], extra: [] },
    `${label} tool set mismatch`
  );
}

describe("Agent Frameworks 18-Tool Streamable HTTP MCP Config Pack (Issue #362)", () => {
  const toolsManifest = readJson("mcp/tools.json");
  const canonicalTools = toolsManifest.tools.map((t) => t.name);
  const serverJson = readJson("server.json");
  const appsSdkManifest = readJson("connectors/openai-apps/apps-sdk-manifest.json");

  const canonicalFreeTools = appsSdkManifest.tools
    .filter((t) => t.tier === "free")
    .map((t) => t.name);
  const canonicalPaidTools = appsSdkManifest.tools
    .filter((t) => t.tier === "paid")
    .map((t) => t.name);
  const canonicalReadOnlyTools = appsSdkManifest.tools
    .filter((t) => t.annotations?.readOnlyHint === true)
    .map((t) => t.name);
  const canonicalWriteTools = appsSdkManifest.tools
    .filter((t) => t.annotations?.readOnlyHint === false)
    .map((t) => t.name);

  it("canonical mcp/tools.json defines 25 tools (20 Free + 5 Paid; 24 read-only + 1 write)", () => {
    assert.equal(canonicalTools.length, 25);
    assert.equal(canonicalFreeTools.length, 20);
    assert.equal(canonicalPaidTools.length, 5);
    assert.equal(canonicalReadOnlyTools.length, 24);
    assert.deepEqual(canonicalWriteTools, ["subscribe_changes"]);
    assertExactToolParity(
      [...canonicalFreeTools, ...canonicalPaidTools],
      canonicalTools,
      "apps-sdk-manifest Free+Paid partition"
    );
    assertExactToolParity(
      [...canonicalReadOnlyTools, ...canonicalWriteTools],
      canonicalTools,
      "apps-sdk-manifest readOnlyHint partition"
    );
  });

  it("validates all 4 framework JSON configs parse cleanly, match server.json version, and enforce exact 18-tool parity + subscribe_changes approval", () => {
    for (const relPath of CONFIG_FILES) {
      const cfg = readJson(relPath);

      assert.equal(cfg.version, serverJson.version, `${relPath} version must match server.json`);
      assert.equal(cfg.license, "Apache-2.0", `${relPath} license must be Apache-2.0`);
      assert.equal(cfg.mcp?.endpoint, CANONICAL_MCP_ENDPOINT, `${relPath} mcp.endpoint mismatch`);
      assert.equal(
        cfg.mcp?.protocol_version,
        CANONICAL_PROTOCOL_VERSION,
        `${relPath} mcp.protocol_version mismatch`
      );
      assert.equal(cfg.authentication?.env_var, "DOS_API_KEY", `${relPath} must use DOS_API_KEY env var`);

      // 18-tool exact parity
      assert.equal(cfg.tools?.count, 25, `${relPath} tools.count must be 25`);
      assertExactToolParity(cfg.tools?.all, canonicalTools, `${relPath} tools.all`);
      assertExactToolParity(cfg.tools?.free, canonicalFreeTools, `${relPath} tools.free`);
      assertExactToolParity(cfg.tools?.paid, canonicalPaidTools, `${relPath} tools.paid`);
      assertExactToolParity(
        cfg.tools?.read_only,
        canonicalReadOnlyTools,
        `${relPath} tools.read_only`
      );
      assert.deepEqual(
        cfg.tools?.write_requires_approval,
        ["subscribe_changes"],
        `${relPath} tools.write_requires_approval must be ["subscribe_changes"]`
      );

      // Human-in-the-loop approval policy
      assert.equal(
        cfg.approval_policy?.human_in_the_loop,
        true,
        `${relPath} approval_policy.human_in_the_loop must be true`
      );
      assert.deepEqual(
        cfg.approval_policy?.require_approval_tools,
        ["subscribe_changes"],
        `${relPath} approval_policy.require_approval_tools must be ["subscribe_changes"]`
      );
      assertExactToolParity(
        [
          ...(cfg.approval_policy?.auto_approved_tools ?? []),
          ...(cfg.approval_policy?.require_approval_tools ?? []),
        ],
        canonicalTools,
        `${relPath} approval_policy partition`
      );
    }
  });

  it("validates framework-specific transport structures for LangGraph, AutoGen, Haystack, and Vercel AI SDK v6+", () => {
    // 1. LangGraph (langchain-mcp-adapters MultiServerMCPClient)
    const langgraph = readJson("connectors/agent-frameworks/langgraph-mcp.json");
    assert.equal(langgraph.package, "langchain-mcp-adapters");
    assert.equal(langgraph.client_class, "MultiServerMCPClient");
    const lgServer = langgraph.servers?.dos_law ?? {};
    assert.equal(lgServer.transport, "streamable_http");
    assert.equal(lgServer.url, CANONICAL_MCP_ENDPOINT);
    assert.equal(lgServer.headers?.Authorization, EXPECTED_AUTH_HEADER);
    assert.equal(
      lgServer.headers?.["MCP-Protocol-Version"],
      CANONICAL_PROTOCOL_VERSION
    );
    assert.equal(typeof lgServer.timeout, "number");
    assert.equal(typeof lgServer.sse_read_timeout, "number");
    const allowedLangGraphKeys = new Set([
      "transport",
      "url",
      "headers",
      "timeout",
      "sse_read_timeout",
      "terminate_on_close",
    ]);
    for (const key of Object.keys(lgServer)) {
      assert.ok(
        allowedLangGraphKeys.has(key),
        `langgraph-mcp.json servers.dos_law contains unsupported StreamableHttpConnection key: ${key}`
      );
    }

    // 2. AutoGen v0.4+ (StreamableHttpServerParams + McpWorkbench)
    const autogen = readJson("connectors/agent-frameworks/autogen-mcp-workbench.json");
    assert.equal(autogen.workbench?.type, "McpWorkbench");
    assert.equal(autogen.workbench?.server_params?.type, "StreamableHttpServerParams");
    assert.equal(autogen.workbench?.server_params?.url, CANONICAL_MCP_ENDPOINT);
    assert.equal(
      autogen.workbench?.server_params?.headers?.Authorization,
      EXPECTED_AUTH_HEADER
    );
    assert.equal(
      autogen.workbench?.server_params?.headers?.["MCP-Protocol-Version"],
      CANONICAL_PROTOCOL_VERSION
    );

    // 3. Haystack 2.x (StreamableHttpServerInfo + MCPToolset)
    const haystack = readJson("connectors/agent-frameworks/haystack-mcp-toolset.json");
    assert.equal(haystack.toolset?.type, "MCPToolset");
    assert.equal(haystack.toolset?.eager_connect, true);
    assert.equal(haystack.toolset?.server_info?.type, "StreamableHttpServerInfo");
    assert.equal(haystack.toolset?.server_info?.url, CANONICAL_MCP_ENDPOINT);
    assert.equal(
      haystack.toolset?.server_info?.headers?.Authorization,
      EXPECTED_AUTH_HEADER
    );
    assert.equal(
      haystack.toolset?.server_info?.headers?.["MCP-Protocol-Version"],
      CANONICAL_PROTOCOL_VERSION
    );
    assertExactToolParity(
      haystack.toolset?.tool_names,
      canonicalTools,
      "haystack-mcp-toolset.json toolset.tool_names"
    );

    // 4. Vercel AI SDK v6+ (@ai-sdk/mcp createMCPClient HTTP transport)
    const vercelAi = readJson("connectors/agent-frameworks/vercel-ai-sdk-mcp.json");
    assert.equal(vercelAi.package, "@ai-sdk/mcp");
    assert.equal(vercelAi.client_function, "createMCPClient");
    assert.equal(vercelAi.client_config?.transport?.type, "http");
    assert.equal(vercelAi.client_config?.transport?.url, CANONICAL_MCP_ENDPOINT);
    assert.equal(
      vercelAi.client_config?.transport?.headers?.Authorization,
      EXPECTED_AUTH_HEADER
    );
    assert.equal(
      vercelAi.client_config?.transport?.headers?.["MCP-Protocol-Version"],
      CANONICAL_PROTOCOL_VERSION
    );
  });

  it("validates bilingual README.md and README.vi.md quickstart guides, language switchers, and zero deprecated AI SDK patterns", () => {
    const readmeEn = readUtf8("connectors/agent-frameworks/README.md");
    const readmeVi = readUtf8("connectors/agent-frameworks/README.vi.md");

    assert.ok(
      readmeEn.includes("English | [Tiếng Việt](./README.vi.md)"),
      "README.md must include bilingual switcher to README.vi.md"
    );
    assert.ok(
      readmeVi.includes("Tiếng Việt | [English](./README.md)"),
      "README.vi.md must include bilingual switcher to README.md"
    );

    for (const [label, content] of [
      ["README.md", readmeEn],
      ["README.vi.md", readmeVi],
    ]) {
      assert.ok(content.includes(CANONICAL_MCP_ENDPOINT), `${label} must reference ${CANONICAL_MCP_ENDPOINT}`);
      assert.ok(content.includes(CANONICAL_PROTOCOL_VERSION), `${label} must reference ${CANONICAL_PROTOCOL_VERSION}`);
      assert.ok(content.includes("DOS_API_KEY"), `${label} must document DOS_API_KEY env var`);
      assert.ok(content.includes("MultiServerMCPClient"), `${label} must document LangGraph MultiServerMCPClient`);
      assert.ok(content.includes("McpWorkbench"), `${label} must document AutoGen McpWorkbench`);
      assert.ok(content.includes("MCPToolset"), `${label} must document Haystack MCPToolset`);
      assert.ok(content.includes("createMCPClient"), `${label} must document @ai-sdk/mcp createMCPClient`);
      assert.ok(content.includes("@ai-sdk/mcp"), `${label} must reference @ai-sdk/mcp`);
      assert.ok(content.includes("needsApproval"), `${label} must document AI SDK v6 needsApproval`);
      assert.ok(content.includes("stepCountIs"), `${label} must document AI SDK v6 stopWhen: stepCountIs(...)`);
      assert.ok(
        !DEPRECATED_AI_SDK_RE.test(content),
        `${label} must not contain deprecated AI SDK v4/v5 patterns`
      );
      for (const toolName of canonicalTools) {
        assert.ok(content.includes(`\`${toolName}\``), `${label} must list tool \`${toolName}\``);
      }
    }
  });

  it("enforces zero retired law.dos.ai, zero real dos_sk_ keys, and zero tenant_org_id across all connectors/agent-frameworks files", () => {
    const files = walkFiles(CONNECTOR_DIR);
    const requiredFiles = [
      ...CONFIG_FILES,
      "connectors/agent-frameworks/README.md",
      "connectors/agent-frameworks/README.vi.md",
    ];
    for (const reqFile of requiredFiles) {
      assert.ok(files.includes(reqFile), `Missing required file under ${CONNECTOR_DIR}: ${reqFile}`);
    }

    for (const relPath of files) {
      const text = readUtf8(relPath);
      assert.ok(!RETIRED_HOST_RE.test(text), `${relPath} must not contain retired host`);
      assert.ok(!REAL_SECRET_RE.test(text), `${relPath} must not contain a hardcoded real API key`);
      assert.ok(!TENANT_ORG_ID_RE.test(text), `${relPath} must not contain forbidden tenant_org_id string`);
      assert.ok(!DEPRECATED_AI_SDK_RE.test(text), `${relPath} must not contain deprecated AI SDK v4/v5 patterns`);
    }
  });
});
