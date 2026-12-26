import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const CANONICAL_MCP_ENDPOINT = "https://api.dos.ai/mcp/law";
const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const REAL_SECRET_RE = /dos_sk_[A-Za-z0-9]{20,}/;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/i;

const EXPECTED_MCP_TEST_STEPS = [
  "initialize",
  "tools/list",
  "tools/call:search_laws",
  "tools/call:verify_citation",
  "tools/call:check_effectiveness",
  "tools/call:assess_regulatory_impact",
  "tools/call:search_precedents",
  "tools/call:search_templates",
];

const EXPECTED_TOP_LEVEL_KEYS = [
  "endpoint",
  "expected_tool_count",
  "missing_tools",
  "mode",
  "ok",
  "protocol_version",
  "steps",
  "tool_count",
  "total_duration_ms",
];

const EXPECTED_STEP_KEYS = ["detail", "duration_ms", "name", "ok"];

const NEW_CONNECTOR_DIRS = [
  "connectors/directories",
  "connectors/openai-apps",
  "connectors/gemini-extensions",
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
    `${label} tool set mismatch with mcp/tools.json`
  );
}

describe("Wave v0.15.0 MCP directory manifests, OpenAI/Gemini connectors & cross-CLI parity", () => {
  const toolsManifest = readJson("mcp/tools.json");
  const canonicalTools = toolsManifest.tools.map((t) => t.name);
  const serverJson = readJson("server.json");

  it("canonical mcp/tools.json defines 25 tools and server.json has a valid version", () => {
    assert.equal(canonicalTools.length, 26);
    assert.match(serverJson.version, /^\d+\.\d+\.\d+/);
  });

  it("validates root glama.json and smithery.yaml manifests", () => {
    const glama = readJson("glama.json");
    assert.equal(
      glama.$schema,
      "https://glama.ai/mcp/schemas/server.json",
      "glama.json $schema must point to Glama server schema"
    );
    assert.ok(
      Array.isArray(glama.maintainers) && glama.maintainers.length > 0,
      "glama.json must declare at least one maintainer"
    );
    for (const m of glama.maintainers) {
      assert.ok(typeof m === "string" && m.trim().length > 0);
    }

    const smithery = readUtf8("smithery.yaml");
    assert.match(smithery, /^startCommand:/m, "smithery.yaml must define startCommand");
    assert.match(smithery, /\btype:\s*stdio\b/, "smithery.yaml startCommand must use stdio bridge");
    assert.ok(smithery.includes("dos-law-check"), "smithery.yaml must invoke dos-law-check");
    assert.ok(smithery.includes("mcp-proxy"), "smithery.yaml must invoke mcp-proxy");
    assert.ok(
      smithery.includes(CANONICAL_MCP_ENDPOINT),
      `smithery.yaml must reference ${CANONICAL_MCP_ENDPOINT}`
    );
    assert.ok(smithery.includes("@dos.ai/law"), "smithery.yaml must reference @dos.ai/law");
    assert.ok(smithery.includes("DOS_API_KEY"), "smithery.yaml must pass DOS_API_KEY via env");
  });

  it("verifies bilingual READMEs and required files exist in all 3 new connector directories", () => {
    for (const dir of NEW_CONNECTOR_DIRS) {
      assert.ok(existsSync(join(REPO_ROOT, dir, "README.md")), `Missing ${dir}/README.md`);
      assert.ok(existsSync(join(REPO_ROOT, dir, "README.vi.md")), `Missing ${dir}/README.vi.md`);
    }
    assert.ok(
      existsSync(join(REPO_ROOT, "connectors/directories/awesome-mcp-entry.md")),
      "Missing connectors/directories/awesome-mcp-entry.md"
    );
    assert.ok(
      existsSync(join(REPO_ROOT, "connectors/gemini-extensions/GEMINI.md")),
      "Missing connectors/gemini-extensions/GEMINI.md"
    );
  });

  it("verifies exact 18-tool parity with mcp/tools.json across all 5 directory & connector manifests", () => {
    // 1. PulseMCP listing
    const pulsemcp = readJson("connectors/directories/pulsemcp-listing.json");
    assert.equal(pulsemcp.toolCount, 26);
    assert.equal(pulsemcp.transports?.[0]?.url, CANONICAL_MCP_ENDPOINT);
    assertExactToolParity(
      pulsemcp.tools.map((t) => t.name),
      canonicalTools,
      "connectors/directories/pulsemcp-listing.json"
    );

    // 2. OpenAI Responses API Remote MCP template
    const responsesMcp = readJson("connectors/openai-apps/responses-mcp.json");
    assert.equal(responsesMcp.type, "mcp");
    assert.equal(responsesMcp.server_url, CANONICAL_MCP_ENDPOINT);
    assertExactToolParity(
      responsesMcp.allowed_tools,
      canonicalTools,
      "connectors/openai-apps/responses-mcp.json (allowed_tools)"
    );
    const neverTools = responsesMcp.require_approval?.never?.tool_names ?? [];
    const alwaysTools = responsesMcp.require_approval?.always?.tool_names ?? [];
    assert.deepEqual(alwaysTools, ["subscribe_changes"]);
    assertExactToolParity(
      [...neverTools, ...alwaysTools],
      canonicalTools,
      "connectors/openai-apps/responses-mcp.json (require_approval partition)"
    );

    // 3. ChatGPT Remote MCP Connector template
    const chatgpt = readJson("connectors/openai-apps/chatgpt-connector.json");
    assert.equal(chatgpt.mcp?.server_url, CANONICAL_MCP_ENDPOINT);
    assert.equal(chatgpt.tools?.count, 26);
    assertExactToolParity(
      chatgpt.tools?.all,
      canonicalTools,
      "connectors/openai-apps/chatgpt-connector.json (tools.all)"
    );
    assert.deepEqual(chatgpt.tools?.write_requires_confirmation, ["subscribe_changes"]);
    assertExactToolParity(
      [...(chatgpt.tools?.read_only ?? []), ...(chatgpt.tools?.write_requires_confirmation ?? [])],
      canonicalTools,
      "connectors/openai-apps/chatgpt-connector.json (read_only + write_requires_confirmation)"
    );

    // 4. OpenAI Apps SDK manifest
    const appsSdk = readJson("connectors/openai-apps/apps-sdk-manifest.json");
    assert.equal(appsSdk.mcp?.endpoint, CANONICAL_MCP_ENDPOINT);
    assertExactToolParity(
      appsSdk.tools.map((t) => t.name),
      canonicalTools,
      "connectors/openai-apps/apps-sdk-manifest.json"
    );
    for (const tool of appsSdk.tools) {
      if (tool.name === "subscribe_changes") {
        assert.equal(tool.approval_policy, "always");
        assert.equal(tool.annotations?.readOnlyHint, false);
      } else {
        assert.equal(tool.approval_policy, "never", `${tool.name} should have approval_policy "never"`);
        assert.equal(tool.annotations?.readOnlyHint, true, `${tool.name} should have readOnlyHint true`);
      }
    }

    // 5. Vertex AI / Gemini tool template
    const vertex = readJson("connectors/gemini-extensions/vertex-ai-tool.json");
    assert.equal(vertex.endpoints?.mcpStreamableHttpUrl, CANONICAL_MCP_ENDPOINT);
    assert.equal(vertex.mcpServer?.url, CANONICAL_MCP_ENDPOINT);
    const declNames = vertex.tools?.[0]?.functionDeclarations?.map((d) => d.name) ?? [];
    assertExactToolParity(
      declNames,
      canonicalTools,
      "connectors/gemini-extensions/vertex-ai-tool.json (functionDeclarations)"
    );
    assertExactToolParity(
      Object.keys(vertex.restOperationMap ?? {}),
      canonicalTools,
      "connectors/gemini-extensions/vertex-ai-tool.json (restOperationMap)"
    );
  });

  it("verifies version parity with server.json across Gemini Extension and new connector manifests", () => {
    const expectedVersion = serverJson.version;

    const geminiExt = readJson("connectors/gemini-extensions/gemini-extension.json");
    assert.equal(
      geminiExt.version,
      expectedVersion,
      `gemini-extension.json version (${geminiExt.version}) must match server.json (${expectedVersion})`
    );
    assert.equal(geminiExt.contextFileName, "GEMINI.md");
    assert.equal(geminiExt.mcpServers?.["dos-law"]?.httpUrl, CANONICAL_MCP_ENDPOINT);

    const pulsemcp = readJson("connectors/directories/pulsemcp-listing.json");
    assert.equal(pulsemcp.version, expectedVersion);
    assert.equal(pulsemcp.package?.version, expectedVersion);

    const chatgpt = readJson("connectors/openai-apps/chatgpt-connector.json");
    assert.equal(chatgpt.version, expectedVersion);

    const appsSdk = readJson("connectors/openai-apps/apps-sdk-manifest.json");
    assert.equal(appsSdk.version, expectedVersion);

    const vertex = readJson("connectors/gemini-extensions/vertex-ai-tool.json");
    assert.equal(vertex.version, expectedVersion);
  });

  it("enforces zero retired law.dos.ai, zero hardcoded dos_sk_ secrets, and zero tenant_org_id across all directory & connector files", () => {
    const filesToScan = [
      "glama.json",
      "smithery.yaml",
      ...NEW_CONNECTOR_DIRS.flatMap((dir) => walkFiles(dir)),
    ];
    assert.ok(filesToScan.length >= 16, `Expected at least 16 files to scan, got ${filesToScan.length}`);

    for (const relPath of filesToScan) {
      const text = readUtf8(relPath);
      assert.ok(
        !RETIRED_HOST_RE.test(text),
        `${relPath} must not contain retired law.dos.ai host`
      );
      assert.ok(
        !REAL_SECRET_RE.test(text),
        `${relPath} must not contain a hardcoded real dos_sk_ API key`
      );
      assert.ok(
        !TENANT_ORG_ID_RE.test(text),
        `${relPath} must not expose client-supplied tenant_org_id`
      );
    }
  });

  it(
    "runs both TS and Python `mcp-test --mock --all --json` CLIs and asserts exact JSON schema & step-name parity",
    { skip: process.env.DOS_SKIP_CLI_PARITY === "1" },
    () => {
      const tsCliPath = join(REPO_ROOT, "sdks/typescript/dist/cli.js");
      assert.ok(
        existsSync(tsCliPath),
        "sdks/typescript/dist/cli.js is missing — run `cd sdks/typescript && pnpm run build` first"
      );

      const tsRun = spawnSync(
        process.execPath,
        [tsCliPath, "mcp-test", "--mock", "--all", "--json"],
        {
          cwd: REPO_ROOT,
          encoding: "utf8",
          timeout: 30_000,
        }
      );
      assert.equal(
        tsRun.status,
        0,
        `TS mcp-test failed (status=${tsRun.status}):\nstdout: ${tsRun.stdout}\nstderr: ${tsRun.stderr}`
      );

      const pythonBin = process.env.PYTHON_BIN || "python3";
      const pyRun = spawnSync(
        pythonBin,
        ["-m", "dos_law.cli", "mcp-test", "--mock", "--all", "--json"],
        {
          cwd: REPO_ROOT,
          env: {
            ...process.env,
            PYTHONPATH: join(REPO_ROOT, "sdks/python/src"),
          },
          encoding: "utf8",
          timeout: 30_000,
        }
      );
      assert.equal(
        pyRun.status,
        0,
        `Python mcp-test failed (status=${pyRun.status}):\nstdout: ${pyRun.stdout}\nstderr: ${pyRun.stderr}`
      );

      assert.ok(!REAL_SECRET_RE.test(tsRun.stdout), "TS mcp-test stdout leaked a secret");
      assert.ok(!REAL_SECRET_RE.test(pyRun.stdout), "Python mcp-test stdout leaked a secret");

      const tsJson = JSON.parse(tsRun.stdout);
      const pyJson = JSON.parse(pyRun.stdout);

      // Exact top-level JSON schema key parity
      assert.deepEqual(Object.keys(tsJson).sort(), EXPECTED_TOP_LEVEL_KEYS);
      assert.deepEqual(Object.keys(pyJson).sort(), EXPECTED_TOP_LEVEL_KEYS);

      for (const [label, report] of [
        ["TypeScript", tsJson],
        ["Python", pyJson],
      ]) {
        assert.equal(report.ok, true, `${label} report.ok must be true`);
        assert.equal(report.mode, "mock", `${label} report.mode must be "mock"`);
        assert.match(
          report.endpoint,
          /^http:\/\/127\.0\.0\.1:\d+\/mcp\/law$/,
          `${label} report.endpoint must be loopback /mcp/law`
        );
        assert.equal(
          report.protocol_version,
          "2025-03-26",
          `${label} report.protocol_version must be 2025-03-26`
        );
        assert.equal(report.tool_count, 26, `${label} report.tool_count must be 26`);
        assert.equal(
          report.expected_tool_count,
          26,
          `${label} report.expected_tool_count must be 26`
        );
        assert.deepEqual(
          report.missing_tools,
          [],
          `${label} report.missing_tools must be empty`
        );
        assert.ok(
          typeof report.total_duration_ms === "number" &&
            Number.isFinite(report.total_duration_ms) &&
            report.total_duration_ms >= 0,
          `${label} report.total_duration_ms must be a non-negative number`
        );
        assert.ok(Array.isArray(report.steps), `${label} report.steps must be an array`);
        for (const step of report.steps) {
          assert.deepEqual(
            Object.keys(step).sort(),
            EXPECTED_STEP_KEYS,
            `${label} step ${step.name} keys mismatch`
          );
          assert.equal(step.ok, true, `${label} step ${step.name} must be ok`);
          assert.ok(
            typeof step.duration_ms === "number" &&
              Number.isFinite(step.duration_ms) &&
              step.duration_ms >= 0,
            `${label} step ${step.name} duration_ms must be a non-negative number`
          );
          assert.ok(
            typeof step.detail === "string" && step.detail.length > 0,
            `${label} step ${step.name} detail must be a non-empty string`
          );
        }
      }

      // Exact step-list parity & read-only safety (never calling subscribe_changes)
      const tsStepNames = tsJson.steps.map((s) => s.name);
      const pyStepNames = pyJson.steps.map((s) => s.name);
      assert.deepEqual(tsStepNames, EXPECTED_MCP_TEST_STEPS);
      assert.deepEqual(pyStepNames, EXPECTED_MCP_TEST_STEPS);
      assert.deepEqual(tsStepNames, pyStepNames);
      assert.ok(!tsStepNames.some((n) => n.includes("subscribe_changes")));
      assert.ok(!pyStepNames.some((n) => n.includes("subscribe_changes")));
    }
  );
});
