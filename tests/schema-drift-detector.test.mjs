import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CliUsageError,
  REPO_ROOT,
  computeExitCode,
  diffMcpTools,
  diffOpenApiDocuments,
  formatMarkdownReport,
  loadLocalContractSpecs,
  parseUpstreamGoPolicy,
  redactSecrets,
  runDriftDetection,
  runInternalDriftCheck,
  runUpstreamPolicyDriftCheck,
  validateDriftEndpointUrl,
} from "../scripts/detect-schema-drift.mjs";
import { loadExpectedOpenApiOperations } from "../scripts/smoke-live-contract.mjs";

const SCRIPT_PATH = resolve(
  fileURLToPath(new URL("../scripts/detect-schema-drift.mjs", import.meta.url))
);

function runCli(args, envOverrides = {}) {
  return spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      GITHUB_STEP_SUMMARY: "",
      DOS_API_KEY: "",
      ...envOverrides,
    },
  });
}

function runCliAsync(args, envOverrides = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [SCRIPT_PATH, ...args], {
      env: {
        ...process.env,
        GITHUB_STEP_SUMMARY: "",
        DOS_API_KEY: "",
        ...envOverrides,
      },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => {
      stdout += d;
    });
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    child.on("error", rejectPromise);
    child.on("close", (status) => {
      resolvePromise({ status, stdout, stderr });
    });
  });
}

function createTempContractRepo() {
  const dir = mkdtempSync(join(tmpdir(), "dos-luat-drift-repo-"));
  cpSync(join(REPO_ROOT, "docs", "openapi-v1.yaml"), join(dir, "docs", "openapi-v1.yaml"), {
    recursive: true,
  });
  cpSync(join(REPO_ROOT, "mcp", "tools.json"), join(dir, "mcp", "tools.json"), {
    recursive: true,
  });
  cpSync(
    join(REPO_ROOT, "specs", "evidence-pack.schema.json"),
    join(dir, "specs", "evidence-pack.schema.json"),
    { recursive: true }
  );
  cpSync(
    join(REPO_ROOT, "connectors", "chatgpt", "openapi-custom-gpt.json"),
    join(dir, "connectors", "chatgpt", "openapi-custom-gpt.json"),
    { recursive: true }
  );
  cpSync(
    join(REPO_ROOT, "connectors", "openai-apps", "apps-sdk-manifest.json"),
    join(dir, "connectors", "openai-apps", "apps-sdk-manifest.json"),
    { recursive: true }
  );
  return dir;
}

async function startMockServer(handler) {
  const server = createServer(handler);
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    close: () => new Promise((resolveClose) => server.close(resolveClose)),
  };
}

function buildBaselineLiveOpenApiDoc() {
  const specs = loadLocalContractSpecs(REPO_ROOT);
  const clone = structuredClone(specs.openApiDoc);
  clone.servers = [{ url: "/v1/law" }];
  return clone;
}

function buildBaselineLiveMcpTools() {
  const specs = loadLocalContractSpecs(REPO_ROOT);
  const annByName = new Map(
    (specs.appsSdkDoc?.tools ?? []).map((t) => [t.name, t.annotations])
  );
  return specs.mcpDoc.tools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: structuredClone(t.inputSchema),
    annotations: structuredClone(annByName.get(t.name) ?? {}),
  }));
}

function createMcpHandler({
  protocolVersion = "2025-03-26",
  tools = buildBaselineLiveMcpTools(),
  useSse = false,
} = {}) {
  return (req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      res.setHeader("Mcp-Session-Id", "sess-test-001");
      if (body.method === "notifications/initialized") {
        res.statusCode = 202;
        res.end();
        return;
      }

      let payload;
      if (body.method === "initialize") {
        payload = {
          jsonrpc: "2.0",
          id: body.id,
          result: {
            protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: "mock-dos-law-mcp", version: "1.0.0" },
          },
        };
      } else if (body.method === "tools/list") {
        payload = {
          jsonrpc: "2.0",
          id: body.id,
          result: { tools },
        };
      } else {
        payload = {
          jsonrpc: "2.0",
          id: body.id,
          error: { code: -32601, message: "Method not found" },
        };
      }

      if (useSse) {
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/event-stream");
        res.end(`data: ${JSON.stringify(payload)}\n\n`);
      } else {
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(payload));
      }
    });
  };
}

function buildSyntheticGoPolicy(operations, extraBlock = "") {
  const entries = operations.map((op, idx) => {
    const [method, path] = op.split(" ");
    const fullPath = `/v1/law${path}`;
    if (idx % 3 === 0) {
      return `  {Method: "${method}", Path: "${fullPath}", Tier: "free", Access: "public"},`;
    }
    if (idx % 3 === 1) {
      const methodConst =
        "http.Method" + method[0].toUpperCase() + method.slice(1).toLowerCase();
      // Test :param normalization on a subset
      const goPath = fullPath.replace(/\{([a-z0-9_]+)\}/g, ":$1");
      return `  {Method: ${methodConst}, Pattern: "${goPath}", MinTier: "starter", Public: true},`;
    }
    return `  // Commented route ignored: {Method: "DELETE", Path: "/v1/law/commented-out", Tier: "free"}`;
  });

  const mapEntries = operations
    .filter((_op, idx) => idx % 3 === 2)
    .map((op) => {
      const [method, path] = op.split(" ");
      return `  "${method} /v1/law${path}": {Tier: "pro", Access: "public"},`;
    });

  return `package gateway

import "net/http"

/*
  Block comment ignored:
  {Method: "GET", Path: "/v1/law/ignored-in-block-comment", Tier: "free"}
*/

var LawRoutes = []RoutePolicy{
${entries.join("\n")}
  // Internal/private routes and discovery endpoints should be ignored
  {Method: "GET", Path: "/v1/law/openapi.json", Tier: "free", Access: "public"},
  {Method: "GET", Path: "/v1/law/health", Tier: "free", Access: "public"},
  {Method: "POST", Path: "/v1/law/internal/reindex", Tier: "enterprise", Access: "internal"},
  {Method: "DELETE", Path: "/v1/law/admin/purge", Tier: "enterprise", Public: false},
  {Method: "GET", Path: "/v1/other-service/ping", Tier: "free", Access: "public"},
  {Method: "GET", Path: "/v1/lawyers/directory", Tier: "free", Access: "public"},
  // Rune literal check
  // _ = '}'
${extraBlock}
}

var LawRouteMap = map[string]RouteMeta{
${mapEntries.join("\n")}
}
`;
}

// ============================================================================
// Mode 1: Internal 4-way cross-artifact consistency checks
// ============================================================================

test("Mode 1 (--internal): passes cleanly on the actual DOS/Luat repository", () => {
  const result = runInternalDriftCheck(REPO_ROOT);
  assert.equal(result.ok, true, `Expected clean internal check, got: ${JSON.stringify(result.findings)}`);
  assert.equal(result.counts.openApiPaths, 34);
  assert.equal(result.counts.openApiOperations, 37);
  assert.equal(result.counts.mcpTools, 22);
  assert.equal(result.counts.chatgptOperations, 14);
  assert.equal(result.counts.lawErrorCodes, 13);
  assert.equal(result.counts.vietnamProvinceCodes, 64);

  const cli = runCli(["--internal", "--fail-on-drift", "--json"]);
  assert.equal(cli.status, 0, cli.stderr);
  const parsed = JSON.parse(cli.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.status, "clean");
  assert.equal(parsed.summary.totalDriftCount, 0);
});

test("Mode 1 (--internal): detects synthetic drift across EvidencePack, ChatGPT connector, OpenAPI catalog q, and MCP", () => {
  const tempDir = createTempContractRepo();
  try {
    // 1. Mutate specs/evidence-pack.schema.json: drop required field 'warnings' and one LawErrorCode
    const epPath = join(tempDir, "specs", "evidence-pack.schema.json");
    const epDoc = JSON.parse(readFileSync(epPath, "utf8"));
    epDoc.required = epDoc.required.filter((f) => f !== "warnings");
    epDoc.$defs.LawErrorCode.enum = epDoc.$defs.LawErrorCode.enum.filter(
      (c) => c !== "AI_DISABLED"
    );
    writeFileSync(epPath, JSON.stringify(epDoc, null, 2));

    // 2. Mutate connectors/chatgpt/openapi-custom-gpt.json: add legacy law.dos.ai and unknown op
    const gptPath = join(tempDir, "connectors", "chatgpt", "openapi-custom-gpt.json");
    const gptDoc = JSON.parse(readFileSync(gptPath, "utf8"));
    gptDoc.servers[0].url = "https://law.dos.ai/v1/law";
    gptDoc.paths["/nonexistent-endpoint"] = { get: { operationId: "ghostOp" } };
    writeFileSync(gptPath, JSON.stringify(gptDoc, null, 2));

    // 3. Mutate docs/openapi-v1.yaml: change GET /catalog q maxLength 160 -> 80
    const oaPath = join(tempDir, "docs", "openapi-v1.yaml");
    const oaRaw = readFileSync(oaPath, "utf8").replace("maxLength: 160", "maxLength: 80");
    writeFileSync(oaPath, oaRaw);

    // 4. Mutate mcp/tools.json: wrong protocolVersion
    const mcpPath = join(tempDir, "mcp", "tools.json");
    const mcpDoc = JSON.parse(readFileSync(mcpPath, "utf8"));
    mcpDoc.protocolVersion = "2024-11-05";
    writeFileSync(mcpPath, JSON.stringify(mcpDoc, null, 2));

    const cli = runCli(["--internal", "--repo-root", tempDir, "--fail-on-drift", "--json"]);
    assert.equal(cli.status, 1);
    const report = JSON.parse(cli.stdout);
    assert.equal(report.ok, false);
    assert.equal(report.status, "breaking_drift");
    assert.ok(report.summary.breakingCount >= 6);

    const targets = report.findings.map((f) => `${f.artifact}::${f.target}`);
    assert.ok(targets.includes("specs/evidence-pack.schema.json::EvidencePack.required"));
    assert.ok(targets.includes("specs/evidence-pack.schema.json::LawErrorCode"));
    assert.ok(targets.includes("connectors/chatgpt/openapi-custom-gpt.json::servers[0].url"));
    assert.ok(targets.includes("connectors/chatgpt/openapi-custom-gpt.json::GET /nonexistent-endpoint"));
    assert.ok(targets.includes("docs/openapi-v1.yaml::GET /catalog query:q.maxLength"));
    assert.ok(targets.includes("mcp/tools.json::protocolVersion"));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

// ============================================================================
// Mode 2: Strict URL Guard + Live OpenAPI & MCP Drift + Secret Redaction
// ============================================================================

test("Mode 2 URL Guard: accepts only canonical HTTPS gateways and strict literal loopback, rejects unsafe URLs with exit 2", () => {
  // Allowed
  assert.equal(
    validateDriftEndpointUrl("https://api.dos.ai/v1/law/openapi.json"),
    "https://api.dos.ai/v1/law/openapi.json"
  );
  assert.equal(
    validateDriftEndpointUrl("https://beta-api.dos.ai/mcp/law"),
    "https://beta-api.dos.ai/mcp/law"
  );
  assert.equal(
    validateDriftEndpointUrl("http://127.0.0.1:4321/openapi.json"),
    "http://127.0.0.1:4321/openapi.json"
  );
  assert.equal(
    validateDriftEndpointUrl("http://localhost:4321/mcp"),
    "http://localhost:4321/mcp"
  );
  assert.equal(
    validateDriftEndpointUrl("http://[::1]:4321/openapi.json"),
    "http://[::1]:4321/openapi.json"
  );

  // Rejected
  const unsafeUrls = [
    "http://api.dos.ai/v1/law/openapi.json",
    "http://beta-api.dos.ai/v1/law/openapi.json",
    "https://evil.example.com/openapi.json",
    "http://example.com/openapi.json",
    "http://127.0.0.1.nip.io/openapi.json",
    "http://localhost.evil.com/openapi.json",
    "http://127.1/openapi.json",
    "http://2130706433/openapi.json",
    "http://0x7f000001/openapi.json",
    "http://169.254.169.254/latest/meta-data/",
    "https://api.dos.ai:8443/v1/law/openapi.json",
    "https://user:pass@api.dos.ai/v1/law/openapi.json",
    "file:///etc/passwd",
  ];

  for (const badUrl of unsafeUrls) {
    assert.throws(
      () => validateDriftEndpointUrl(badUrl, "--live-openapi"),
      (err) => err instanceof CliUsageError && err.exitCode === 2,
      `Expected CliUsageError(2) for unsafe URL: ${badUrl}`
    );
  }

  // Verify CLI exits 2 before any network call
  const cli = runCli(["--live-openapi", "http://example.com/openapi.json", "--fail-on-drift"]);
  assert.equal(cli.status, 2);
  assert.match(cli.stderr, /not an allowed target/i);
});

test("Mode 2 (--live-openapi + --live-mcp): clean match on loopback mock server (JSON + SSE)", async () => {
  const liveOpenApi = buildBaselineLiveOpenApiDoc();
  const mcpHandler = createMcpHandler({ useSse: true });

  const mock = await startMockServer((req, res) => {
    if (req.url === "/openapi.json" && req.method === "GET") {
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(liveOpenApi));
      return;
    }
    if (req.url === "/mcp" && req.method === "POST") {
      mcpHandler(req, res);
      return;
    }
    res.statusCode = 404;
    res.end("Not found");
  });

  try {
    const cli = await runCliAsync([
      "--live-openapi",
      `${mock.baseUrl}/openapi.json`,
      "--live-mcp",
      `${mock.baseUrl}/mcp`,
      "--fail-on-drift",
      "--json",
    ]);
    assert.equal(cli.status, 0, cli.stderr || cli.stdout);
    const report = JSON.parse(cli.stdout);
    assert.equal(report.ok, true);
    assert.equal(report.status, "clean");
    assert.equal(report.sections.liveOpenApi.liveCount, 37);
    assert.equal(report.sections.liveMcp.liveCount, 22);
  } finally {
    await mock.close();
  }
});

test("Mode 2 (--live-openapi): detects breaking removal, additive new endpoint, and GET /catalog q maxLength drift", async () => {
  // Case A: Additive-only drift (new endpoint) -> --strict-breaking exits 3, --fail-on-drift exits 1
  const additiveDoc = buildBaselineLiveOpenApiDoc();
  additiveDoc.paths["/v1/law/beta-digest"] = {
    get: { operationId: "getBetaDigest", responses: { "200": { description: "ok" } } },
  };

  const mockAdditive = await startMockServer((req, res) => {
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(additiveDoc));
  });

  try {
    const strictCli = await runCliAsync([
      "--live-openapi",
      `${mockAdditive.baseUrl}/openapi.json`,
      "--strict-breaking",
      "--json",
    ]);
    assert.equal(strictCli.status, 3);
    const report = JSON.parse(strictCli.stdout);
    assert.equal(report.status, "additive_drift");
    assert.equal(report.summary.breakingCount, 0);
    assert.equal(report.summary.additiveCount, 1);
    assert.deepEqual(report.sections.liveOpenApi.addedOperations, ["GET /beta-digest"]);

    const failCli = await runCliAsync([
      "--live-openapi",
      `${mockAdditive.baseUrl}/openapi.json`,
      "--fail-on-drift",
    ]);
    assert.equal(failCli.status, 1);
  } finally {
    await mockAdditive.close();
  }

  // Case B: Breaking drift (removed op + tighter q maxLength + missing degraded + removed LawErrorCode)
  const breakingDoc = buildBaselineLiveOpenApiDoc();
  delete breakingDoc.paths["/annotations/{id}"].delete;
  const qParam = breakingDoc.paths["/catalog"].get.parameters.find((p) => p.name === "q");
  qParam.schema.maxLength = 64;
  delete breakingDoc.components.schemas.BrowseCatalogResponse.properties.degraded;
  breakingDoc.components.schemas.LawErrorCode.enum =
    breakingDoc.components.schemas.LawErrorCode.enum.filter((c) => c !== "SSRF_BLOCKED");

  const mockBreaking = await startMockServer((req, res) => {
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(breakingDoc));
  });

  try {
    const cli = await runCliAsync([
      "--live-openapi",
      `${mockBreaking.baseUrl}/openapi.json`,
      "--strict-breaking",
      "--json",
    ]);
    assert.equal(cli.status, 1);
    const report = JSON.parse(cli.stdout);
    assert.equal(report.status, "breaking_drift");
    assert.ok(report.summary.breakingCount >= 4);
    const targets = report.findings.map((f) => f.target);
    assert.ok(targets.includes("DELETE /annotations/{id}"));
    assert.ok(targets.includes("GET /catalog query:q.maxLength"));
    assert.ok(targets.includes("BrowseCatalogResponse.properties.degraded"));
    assert.ok(targets.includes("LawErrorCode"));
  } finally {
    await mockBreaking.close();
  }
});

test("Mode 2 (--live-mcp): detects MCP tool removal, addition, protocolVersion, annotation, and inputSchema drift", async () => {
  // Breaking MCP drift: remove tool, flip readOnlyHint, add required input field, wrong protocolVersion
  const brokenTools = buildBaselineLiveMcpTools().filter((t) => t.name !== "verify_citation");
  const searchTool = brokenTools.find((t) => t.name === "search_laws");
  searchTool.annotations.readOnlyHint = false;
  searchTool.inputSchema.required = ["query", "mandatory_new_arg"];

  const mock = await startMockServer(
    createMcpHandler({
      protocolVersion: "2024-11-05",
      tools: brokenTools,
    })
  );

  try {
    const cli = await runCliAsync([
      "--live-mcp",
      `${mock.baseUrl}/mcp`,
      "--strict-breaking",
      "--json",
    ]);
    assert.equal(cli.status, 1);
    const report = JSON.parse(cli.stdout);
    assert.equal(report.status, "breaking_drift");
    const targets = report.findings.map((f) => f.target);
    assert.ok(targets.includes("protocolVersion"));
    assert.ok(targets.includes("verify_citation"));
    assert.ok(targets.includes("search_laws.annotations.readOnlyHint"));
    assert.ok(targets.includes("search_laws.inputSchema.required"));
  } finally {
    await mock.close();
  }
});

test("Mode 2 secret redaction: scrubs dos_sk_, Authorization, X-API-Key, and DOS_API_KEY across all outputs", async () => {
  const secretKey = "dos_sk_live_test_secret_99887766";
  const summaryDir = mkdtempSync(join(tmpdir(), "dos-luat-summary-"));
  const summaryFile = join(summaryDir, "step-summary.md");

  const mock = await startMockServer((req, res) => {
    res.statusCode = 500;
    res.setHeader("Content-Type", "text/plain");
    res.end(
      `Upstream failure echoing Authorization: Bearer ${secretKey} and X-API-Key: super_secret_header_token`
    );
  });

  try {
    const cli = await runCliAsync(
      ["--live-openapi", `${mock.baseUrl}/openapi.json`, "--fail-on-drift", "--json"],
      {
        DOS_API_KEY: secretKey,
        GITHUB_STEP_SUMMARY: summaryFile,
      }
    );
    assert.equal(cli.status, 1);
    assert.ok(!cli.stdout.includes(secretKey), "stdout must not leak DOS_API_KEY");
    assert.ok(!cli.stdout.includes("super_secret_header_token"), "stdout must not leak X-API-Key");
    assert.ok(!cli.stderr.includes(secretKey), "stderr must not leak DOS_API_KEY");

    const summaryContent = readFileSync(summaryFile, "utf8");
    assert.ok(!summaryContent.includes(secretKey), "GITHUB_STEP_SUMMARY must not leak DOS_API_KEY");
    assert.ok(
      !summaryContent.includes("super_secret_header_token"),
      "GITHUB_STEP_SUMMARY must not leak X-API-Key"
    );
    assert.match(summaryContent, /\[REDACTED\]/);
  } finally {
    await mock.close();
    rmSync(summaryDir, { recursive: true, force: true });
  }

  // Unit check for redactSecrets directly
  const redacted = redactSecrets(
    "Authorization: Bearer abc123 X-API-Key: xyz789 key=dos_sk_test_0000",
    ["custom_token_value"]
  );
  assert.ok(!redacted.includes("abc123"));
  assert.ok(!redacted.includes("xyz789"));
  assert.ok(!redacted.includes("dos_sk_test_0000"));
});

test("Mode 2 timeout: aborts when mock server sends headers and stalls response body", async () => {
  const openSockets = new Set();
  const mock = await startMockServer((req, res) => {
    openSockets.add(res);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.write('{"openapi":"3.1.0",');
    // Intentionally stall without calling res.end()
  });

  try {
    const cli = await runCliAsync([
      "--live-openapi",
      `${mock.baseUrl}/openapi.json`,
      "--timeout-ms",
      "150",
      "--fail-on-drift",
      "--json",
    ]);
    assert.equal(cli.status, 1);
    const report = JSON.parse(cli.stdout);
    assert.equal(report.status, "error");
    assert.match(report.errors[0], /timed out after 150ms/i);
  } finally {
    for (const res of openSockets) {
      res.destroy();
    }
    await mock.close();
  }
});

// ============================================================================
// Mode 3: Upstream Go Gateway Policy Parser & Diff (Synthetic Fixtures Only)
// ============================================================================

test("Mode 3 (--upstream-policy): clean match, missing route (breaking), and extra route (additive) on synthetic Go policy.go", () => {
  const expectedOps = loadExpectedOpenApiOperations(REPO_ROOT).operations;
  const specs = loadLocalContractSpecs(REPO_ROOT);
  const tempDir = mkdtempSync(join(tmpdir(), "dos-luat-go-policy-"));

  try {
    // 1. Clean match
    const cleanGoPath = join(tempDir, "policy.clean.go");
    writeFileSync(cleanGoPath, buildSyntheticGoPolicy(expectedOps));
    const parsedClean = parseUpstreamGoPolicy(readFileSync(cleanGoPath, "utf8"));
    assert.equal(parsedClean.length, 37);

    const cleanResult = runUpstreamPolicyDriftCheck({
      policyPath: cleanGoPath,
      localOpenApiDoc: specs.openApiDoc,
    });
    assert.equal(cleanResult.ok, true, JSON.stringify(cleanResult.findings));

    const cleanCli = runCli(["--upstream-policy", cleanGoPath, "--fail-on-drift"]);
    assert.equal(cleanCli.status, 0, cleanCli.stderr || cleanCli.stdout);

    // 2. Additive drift: gateway exposes an undocumented public route
    const additiveGoPath = join(tempDir, "policy.additive.go");
    writeFileSync(
      additiveGoPath,
      buildSyntheticGoPolicy(
        expectedOps,
        `  {Method: "GET", Path: "/v1/law/experimental-radar", Tier: "pro", Access: "public"},`
      )
    );
    const additiveCli = runCli([
      "--upstream-policy",
      additiveGoPath,
      "--strict-breaking",
      "--json",
    ]);
    assert.equal(additiveCli.status, 3);
    const additiveReport = JSON.parse(additiveCli.stdout);
    assert.equal(additiveReport.status, "additive_drift");
    assert.deepEqual(additiveReport.sections.upstreamPolicy.extraInUpstream, [
      "GET /experimental-radar",
    ]);

    // 3. Breaking drift: documented route missing from upstream policy
    const breakingGoPath = join(tempDir, "policy.breaking.go");
    writeFileSync(
      breakingGoPath,
      buildSyntheticGoPolicy(expectedOps.filter((op) => op !== "POST /search"))
    );
    const breakingCli = runCli([
      "--upstream-policy",
      breakingGoPath,
      "--strict-breaking",
      "--json",
    ]);
    assert.equal(breakingCli.status, 1);
    const breakingReport = JSON.parse(breakingCli.stdout);
    assert.equal(breakingReport.status, "breaking_drift");
    assert.deepEqual(breakingReport.sections.upstreamPolicy.missingInUpstream, [
      "POST /search",
    ]);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

// ============================================================================
// Output Formats (--markdown, --json, GITHUB_STEP_SUMMARY) & CLI Usage Errors
// ============================================================================

test("Outputs (--markdown, GITHUB_STEP_SUMMARY) and CLI usage exit code 2", () => {
  const summaryDir = mkdtempSync(join(tmpdir(), "dos-luat-md-"));
  const summaryFile = join(summaryDir, "summary.md");
  try {
    const mdCli = runCli(["--internal", "--markdown"], {
      GITHUB_STEP_SUMMARY: summaryFile,
    });
    assert.equal(mdCli.status, 0);
    assert.match(mdCli.stdout, /^## Schema & Contract Drift Report: CLEAN/);
    assert.match(mdCli.stdout, /37 REST ops \/ 34 paths/);

    const appended = readFileSync(summaryFile, "utf8");
    assert.equal(appended, mdCli.stdout);
  } finally {
    rmSync(summaryDir, { recursive: true, force: true });
  }

  // Invalid CLI flags & empty values -> exit 2
  assert.equal(runCli(["--unknown-flag"]).status, 2);
  assert.equal(runCli(["--live-openapi"]).status, 2);
  assert.equal(runCli(["--live-openapi", ""]).status, 2);
  assert.equal(runCli(["--live-openapi="]).status, 2);
  assert.equal(runCli(["--upstream-policy", ""]).status, 2);
  assert.equal(runCli(["--json", "--markdown"]).status, 2);
  assert.equal(runCli(["--timeout-ms", "0"]).status, 2);
  assert.equal(runCli(["--upstream-policy", "/nonexistent/path/policy.go"]).status, 2);
});
