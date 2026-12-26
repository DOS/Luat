import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parseSimpleYaml } from "../scripts/build-docs-site.mjs";
import {
  DEFAULT_BASE_URL,
  DEFAULT_MCP_URL,
  ENVIRONMENT_PRESETS,
  FORBIDDEN_MCP_TOOLS,
  SAFE_READ_ONLY_MCP_PROBES,
  checkMcpDiscovery,
  formatMatrixMarkdown,
  isAllowedEndpointUrl,
  isTrustedAuthEndpoint,
  joinEndpointPath,
  loadExpectedMcpTools,
  loadExpectedOpenApiOperations,
  normalizeApiKey,
  normalizeOpenApiPath,
  parseCliArgs,
  parseSseJsonRpc,
  redactSecrets,
  resolveMatrixTargets,
  runSmokeCheck,
  runSmokeMatrix,
  validateEndpointUrl,
} from "../scripts/smoke-live-contract.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SCRIPT_PATH = join(REPO_ROOT, "scripts", "smoke-live-contract.mjs");
const WORKFLOW_PATH = join(
  REPO_ROOT,
  ".github",
  "workflows",
  "contract-smoke.yml"
);

function buildOpenApiPaths(operations, prefix = "") {
  const paths = {};
  for (const op of operations) {
    const spaceIdx = op.indexOf(" ");
    const method = op.slice(0, spaceIdx).toLowerCase();
    const rawPath = op.slice(spaceIdx + 1);
    const fullPath = prefix ? `${prefix}${rawPath}` : rawPath;
    if (!paths[fullPath]) {
      paths[fullPath] = {};
    }
    paths[fullPath][method] = { operationId: `${method}_${rawPath}` };
  }
  return paths;
}

async function withMockGateway(handler, fn) {
  const sockets = new Set();
  const server = createServer(handler);
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  await new Promise((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
  const address = server.address();
  const origin = `http://127.0.0.1:${address.port}`;

  try {
    return await fn(origin);
  } finally {
    for (const socket of sockets) {
      socket.destroy();
    }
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

function runCli(args, envOverrides = {}) {
  return new Promise((resolvePromise, reject) => {
    const cleanEnv = { ...process.env };
    delete cleanEnv.DOS_API_KEY;
    delete cleanEnv.GITHUB_STEP_SUMMARY;
    const child = spawn(process.execPath, [SCRIPT_PATH, ...args], {
      cwd: REPO_ROOT,
      env: {
        ...cleanEnv,
        ...envOverrides,
      },
    });
    const stdoutChunks = [];
    const stderrChunks = [];
    child.stdout.on("data", (chunk) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk) => stderrChunks.push(chunk));
    child.on("error", reject);
    child.on("close", (status) => {
      resolvePromise({
        status,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
      });
    });
  });
}

describe("smoke-live-contract spec loaders & guards", () => {
  it("loads expected 37 REST operations from docs/openapi-v1.yaml", () => {
    const { operations } = loadExpectedOpenApiOperations(REPO_ROOT);
    assert.equal(operations.length, 37);
    assert.ok(operations.includes("GET /procedures"));
    assert.ok(operations.includes("GET /procedures/{codeOrSlug}"));
    assert.ok(operations.includes("POST /compliance/impact"));
    assert.ok(operations.includes("GET /case-law"));
    assert.ok(operations.includes("GET /case-law/{slug}"));
    assert.ok(operations.includes("GET /templates"));
    assert.ok(operations.includes("GET /templates/{id}"));
    assert.ok(operations.includes("GET /templates/{id}/docx"));
    assert.ok(operations.includes("POST /search"));
    assert.ok(operations.includes("GET /catalog"));
    assert.ok(operations.includes("GET /as-of"));
    assert.ok(operations.includes("GET /wiki/topics/{slug}"));
    assert.ok(operations.includes("DELETE /watch/subscriptions/{id}"));
    assert.ok(operations.includes("DELETE /annotations/{id}"));
    assert.ok(operations.includes("GET /entitlements"));
    assert.ok(operations.includes("POST /risk/lookup"));
    assert.ok(operations.includes("POST /risk/invoice-check"));
    assert.ok(operations.includes("GET /risk/watchlist"));
    assert.ok(operations.includes("POST /risk/watchlist"));
    assert.ok(operations.includes("DELETE /risk/watchlist/{id}"));
    assert.ok(operations.includes("POST /risk/corrections"));
  });

  it("loads expected 26 canonical MCP tools from mcp/tools.json", () => {
    const { tools, protocolVersion } = loadExpectedMcpTools(REPO_ROOT);
    assert.equal(protocolVersion, "2025-03-26");
    assert.equal(tools.length, 26);
    assert.ok(tools.includes("screen_decree_141"));
    assert.ok(tools.includes("screen_decree_441"));
    assert.ok(tools.includes("check_vat_2027"));
    assert.ok(tools.includes("check_pit_bhxh_2026"));
    assert.ok(tools.includes("search_procedures"));
    assert.ok(tools.includes("get_procedure"));
    assert.ok(tools.includes("search_laws"));
    assert.ok(tools.includes("subscribe_changes"));
    assert.ok(tools.includes("assess_regulatory_impact"));
    assert.ok(tools.includes("search_precedents"));
    assert.ok(tools.includes("get_precedent"));
    assert.ok(tools.includes("search_templates"));
    assert.ok(tools.includes("get_template"));
    assert.ok(tools.includes("check_business_risk"));
    assert.ok(tools.includes("check_invoice_vendor_risk"));
  });

  it("preserves /v1/law base path when joining /openapi.json", () => {
    assert.equal(
      joinEndpointPath("https://api.dos.ai/v1/law", "/openapi.json"),
      "https://api.dos.ai/v1/law/openapi.json"
    );
    assert.equal(
      joinEndpointPath("https://api.dos.ai/v1/law/", "/openapi.json"),
      "https://api.dos.ai/v1/law/openapi.json"
    );
  });

  it("normalizes OpenAPI paths against server prefixes without mangling partial matches", () => {
    assert.equal(normalizeOpenApiPath("/v1/law/search", ["/v1/law"]), "/search");
    assert.equal(normalizeOpenApiPath("/search/", ["/v1/law"]), "/search");
    assert.equal(normalizeOpenApiPath("/v1/lawyer", ["/v1/law"]), "/v1/lawyer");
  });

  it("rejects cleartext http://example.com while allowing HTTPS and loopback HTTP", () => {
    assert.equal(isAllowedEndpointUrl("http://example.com/v1/law"), false);
    assert.equal(isAllowedEndpointUrl("http://api.dos.ai/v1/law"), false);
    assert.equal(isAllowedEndpointUrl("ftp://api.dos.ai/v1/law"), false);
    assert.equal(
      isAllowedEndpointUrl("https://user:secret@api.dos.ai/v1/law"),
      false
    );

    assert.equal(isAllowedEndpointUrl(DEFAULT_BASE_URL), true);
    assert.equal(isAllowedEndpointUrl(DEFAULT_MCP_URL), true);
    assert.equal(isAllowedEndpointUrl("http://127.0.0.1:8080/v1/law"), true);
    assert.equal(isAllowedEndpointUrl("http://localhost:8080/mcp/law"), true);
    assert.equal(isAllowedEndpointUrl("http://[::1]:8080/mcp/law"), true);

    assert.throws(
      () =>
        validateEndpointUrl("https://api.dos.ai/v1/law", "--base-url", {
          requireLoopback: true,
        }),
      /loopback/i
    );
  });

  it("redacts Bearer tokens and dos_sk_ keys in error output", () => {
    const redacted = redactSecrets(
      "Unauthorized Bearer dos_sk_example1234567890abcd and token dos_sk_xyz9876543210"
    );
    assert.equal(redacted.includes("dos_sk_example1234567890abcd"), false);
    assert.equal(redacted.includes("dos_sk_xyz9876543210"), false);
    assert.ok(redacted.includes("[REDACTED]"));
  });

  it("parses SSE JSON-RPC envelopes matching expected id", () => {
    const sse = [
      ": keepalive",
      "event: message",
      'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"step":1}}',
      "",
      "event: message",
      'data: {"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"search_laws"}]}}',
      "",
    ].join("\n");
    const parsed = parseSseJsonRpc(sse, 2);
    assert.equal(parsed.id, 2);
    assert.deepEqual(parsed.result.tools, [{ name: "search_laws" }]);
  });
});

describe("smoke-live-contract loopback integration", () => {
  it("passes with exit code 0 on exact REST + JSON MCP match and propagates Mcp-Session-Id", async () => {
    const { operations } = loadExpectedOpenApiOperations(REPO_ROOT);
    const { tools } = loadExpectedMcpTools(REPO_ROOT);
    const observedRequests = [];
    const sessionHeadersSeen = [];

    await withMockGateway(async (req, res) => {
      observedRequests.push(`${req.method} ${req.url}`);

      if (req.method === "GET" && req.url === "/v1/law/openapi.json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            openapi: "3.1.0",
            servers: [{ url: "/v1/law" }],
            paths: buildOpenApiPaths(operations),
          })
        );
        return;
      }

      if (req.method === "POST" && req.url === "/mcp/law") {
        const body = JSON.parse(await readRequestBody(req));
        sessionHeadersSeen.push({
          method: body.method,
          sessionId: req.headers["mcp-session-id"] ?? null,
          protocolVersion: req.headers["mcp-protocol-version"] ?? null,
        });

        if (body.method === "initialize") {
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Mcp-Session-Id": "sess-json-123",
          });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: { protocolVersion: "2025-03-26", capabilities: {} },
            })
          );
          return;
        }

        if (body.method === "notifications/initialized") {
          res.writeHead(202, { "Mcp-Session-Id": "sess-json-123" });
          res.end();
          return;
        }

        if (body.method === "tools/list") {
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Mcp-Session-Id": "sess-json-123",
          });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: {
                tools: tools.map((name) => ({ name })),
              },
            })
          );
          return;
        }
      }

      res.writeHead(404);
      res.end("not found");
    }, async (origin) => {
      const tempDir = mkdtempSync(join(tmpdir(), "dos-luat-smoke-pass-"));
      const summaryFile = join(tempDir, "summary.md");
      try {
        const result = await runCli(
          [
            "--base-url",
            `${origin}/v1/law`,
            "--mcp-url",
            `${origin}/mcp/law`,
            "--json",
          ],
          { GITHUB_STEP_SUMMARY: summaryFile }
        );

        assert.equal(result.status, 0, result.stderr);
        const report = JSON.parse(result.stdout);
        assert.equal(report.ok, true);
        assert.equal(report.rest.ok, true);
        assert.equal(report.rest.expectedCount, 37);
        assert.equal(report.rest.liveCount, 37);
        assert.deepEqual(report.rest.missing, []);
        assert.deepEqual(report.rest.extra, []);
        assert.equal(report.mcp.ok, true);
        assert.equal(report.mcp.expectedCount, 26);
        assert.equal(report.mcp.liveCount, 26);
        assert.equal(report.mcp.sessionIdReceived, true);
        assert.deepEqual(report.mcp.missing, []);
        assert.deepEqual(report.mcp.extra, []);

        assert.ok(observedRequests.includes("GET /v1/law/openapi.json"));
        assert.deepEqual(sessionHeadersSeen, [
          { method: "initialize", sessionId: null, protocolVersion: "2025-03-26" },
          {
            method: "notifications/initialized",
            sessionId: "sess-json-123",
            protocolVersion: "2025-03-26",
          },
          {
            method: "tools/list",
            sessionId: "sess-json-123",
            protocolVersion: "2025-03-26",
          },
        ]);

        const summaryMd = readFileSync(summaryFile, "utf8");
        assert.ok(summaryMd.includes("Live Contract Smoke Check: PASS"));
        assert.ok(summaryMd.includes("| REST OpenAPI"));
        assert.ok(summaryMd.includes("| MCP Discovery"));
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });
  });

  it("passes on SSE MCP responses, paginated tools/list, and /v1/law-prefixed OpenAPI paths", async () => {
    const { operations } = loadExpectedOpenApiOperations(REPO_ROOT);
    const { tools } = loadExpectedMcpTools(REPO_ROOT);

    await withMockGateway(async (req, res) => {
      if (req.method === "GET" && req.url === "/v1/law/openapi.json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            openapi: "3.1.0",
            servers: [{ url: "https://api.dos.ai" }],
            paths: buildOpenApiPaths(operations, "/v1/law"),
          })
        );
        return;
      }

      if (req.method === "POST" && req.url === "/mcp/law") {
        const body = JSON.parse(await readRequestBody(req));
        if (body.method === "initialize") {
          res.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Mcp-Session-Id": "sess-sse-456",
          });
          res.end(
            [
              "event: message",
              `data: ${JSON.stringify({
                jsonrpc: "2.0",
                id: body.id,
                result: { protocolVersion: "2025-03-26", capabilities: {} },
              })}`,
              "",
            ].join("\n")
          );
          return;
        }
        if (body.method === "notifications/initialized") {
          res.writeHead(202, { "Mcp-Session-Id": "sess-sse-456" });
          res.end();
          return;
        }
        if (body.method === "tools/list") {
          const cursor = body.params?.cursor;
          const pageTools =
            cursor === "page-2" ? tools.slice(6) : tools.slice(0, 6);
          const nextCursor = cursor === "page-2" ? undefined : "page-2";
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Mcp-Session-Id": "sess-sse-456",
          });
          res.end(
            [
              ": ping",
              "event: message",
              `data: ${JSON.stringify({
                jsonrpc: "2.0",
                id: body.id,
                result: {
                  tools: pageTools.map((name) => ({ name })),
                  ...(nextCursor ? { nextCursor } : {}),
                },
              })}`,
              "",
            ].join("\n")
          );
          return;
        }
      }

      res.writeHead(404);
      res.end("not found");
    }, async (origin) => {
      const report = await runSmokeCheck({
        baseUrl: `${origin}/v1/law`,
        mcpUrl: `${origin}/mcp/law`,
        offline: true,
      });

      assert.equal(report.ok, true);
      assert.equal(report.mode, "loopback");
      assert.equal(report.rest.ok, true);
      assert.equal(report.mcp.ok, true);
      assert.equal(report.mcp.liveCount, 26);
      assert.ok(report.mcp.responseContentType.includes("text/event-stream"));
    });
  });

  it("detects missing OpenAPI routes and reports exact missing operations with exit code 1", async () => {
    const { operations } = loadExpectedOpenApiOperations(REPO_ROOT);
    const { tools } = loadExpectedMcpTools(REPO_ROOT);
    const partialOps = operations.filter(
      (op) => op !== "GET /catalog" && op !== "DELETE /annotations/{id}"
    );

    await withMockGateway(async (req, res) => {
      if (req.method === "GET" && req.url === "/v1/law/openapi.json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            openapi: "3.1.0",
            servers: [{ url: "/v1/law" }],
            paths: buildOpenApiPaths(partialOps),
          })
        );
        return;
      }

      if (req.method === "POST" && req.url === "/mcp/law") {
        const body = JSON.parse(await readRequestBody(req));
        if (body.method === "initialize") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: { protocolVersion: "2025-03-26" },
            })
          );
          return;
        }
        if (body.method === "notifications/initialized") {
          res.writeHead(202);
          res.end();
          return;
        }
        if (body.method === "tools/list") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: { tools: tools.map((name) => ({ name })) },
            })
          );
          return;
        }
      }

      res.writeHead(404);
      res.end();
    }, async (origin) => {
      const result = await runCli([
        "--base-url",
        `${origin}/v1/law`,
        "--mcp-url",
        `${origin}/mcp/law`,
      ]);
      assert.equal(result.status, 1);
      assert.ok(result.stdout.includes("Missing routes (2):"));
      assert.ok(result.stdout.includes("GET /catalog"));
      assert.ok(result.stdout.includes("DELETE /annotations/{id}"));
      assert.ok(result.stdout.includes("[MCP Discovery] PASS"));
    });
  });

  it("detects extra undocumented live OpenAPI routes clearly", async () => {
    const { operations } = loadExpectedOpenApiOperations(REPO_ROOT);
    const { tools } = loadExpectedMcpTools(REPO_ROOT);
    const extraOps = [...operations, "GET /experimental/ping"];

    await withMockGateway(async (req, res) => {
      if (req.method === "GET" && req.url === "/v1/law/openapi.json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            openapi: "3.1.0",
            servers: [{ url: "/v1/law" }],
            paths: buildOpenApiPaths(extraOps),
          })
        );
        return;
      }

      if (req.method === "POST" && req.url === "/mcp/law") {
        const body = JSON.parse(await readRequestBody(req));
        if (body.method === "initialize") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: { protocolVersion: "2025-03-26" },
            })
          );
          return;
        }
        if (body.method === "notifications/initialized") {
          res.writeHead(202);
          res.end();
          return;
        }
        if (body.method === "tools/list") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: { tools: tools.map((name) => ({ name })) },
            })
          );
          return;
        }
      }

      res.writeHead(404);
      res.end();
    }, async (origin) => {
      const report = await runSmokeCheck({
        baseUrl: `${origin}/v1/law`,
        mcpUrl: `${origin}/mcp/law`,
      });
      assert.equal(report.ok, false);
      assert.equal(report.rest.status, "drift");
      assert.deepEqual(report.rest.missing, []);
      assert.deepEqual(report.rest.extra, ["GET /experimental/ping"]);
    });
  });

  it("detects missing and extra MCP tools with exit code 1", async () => {
    const { operations } = loadExpectedOpenApiOperations(REPO_ROOT);
    const { tools } = loadExpectedMcpTools(REPO_ROOT);
    const driftedTools = [
      ...tools.filter((name) => name !== "subscribe_changes"),
      "undocumented_tool",
    ];

    await withMockGateway(async (req, res) => {
      if (req.method === "GET" && req.url === "/v1/law/openapi.json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            openapi: "3.1.0",
            servers: [{ url: "/v1/law" }],
            paths: buildOpenApiPaths(operations),
          })
        );
        return;
      }

      if (req.method === "POST" && req.url === "/mcp/law") {
        const body = JSON.parse(await readRequestBody(req));
        if (body.method === "initialize") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: { protocolVersion: "2025-03-26" },
            })
          );
          return;
        }
        if (body.method === "notifications/initialized") {
          res.writeHead(202);
          res.end();
          return;
        }
        if (body.method === "tools/list") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: { tools: driftedTools.map((name) => ({ name })) },
            })
          );
          return;
        }
      }

      res.writeHead(404);
      res.end();
    }, async (origin) => {
      const result = await runCli([
        "--base-url",
        `${origin}/v1/law`,
        "--mcp-url",
        `${origin}/mcp/law`,
        "--json",
      ]);
      assert.equal(result.status, 1);
      const report = JSON.parse(result.stdout);
      assert.equal(report.ok, false);
      assert.equal(report.rest.ok, true);
      assert.equal(report.mcp.ok, false);
      assert.equal(report.mcp.status, "drift");
      assert.deepEqual(report.mcp.missing, ["subscribe_changes"]);
      assert.deepEqual(report.mcp.extra, ["undocumented_tool"]);
    });
  });

  it("handles HTTP 500 responses and redacts leaked secret-like tokens", async () => {
    await withMockGateway(async (req, res) => {
      if (req.url === "/v1/law/openapi.json") {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: "upstream failed with Bearer dos_sk_leakcheck1234567890abcd",
          })
        );
        return;
      }
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Missing API key" } }));
    }, async (origin) => {
      const report = await runSmokeCheck({
        baseUrl: `${origin}/v1/law`,
        mcpUrl: `${origin}/mcp/law`,
      });
      assert.equal(report.ok, false);
      assert.equal(report.rest.status, "error");
      assert.equal(report.rest.httpStatus, 500);
      assert.equal(report.rest.error.includes("dos_sk_leakcheck"), false);
      assert.ok(report.rest.error.includes("[REDACTED]"));

      assert.equal(report.mcp.status, "error");
      assert.equal(report.mcp.httpStatus, 401);
      assert.ok(report.mcp.error.includes("HTTP 401"));
    });
  });

  it("handles request timeouts cleanly with exit code 1", async () => {
    await withMockGateway((_req, _res) => {
      // Intentionally leave response open to trigger AbortController timeout.
    }, async (origin) => {
      const result = await runCli([
        "--base-url",
        `${origin}/v1/law`,
        "--mcp-url",
        `${origin}/mcp/law`,
        "--timeout-ms",
        "80",
        "--json",
      ]);
      assert.equal(result.status, 1);
      const report = JSON.parse(result.stdout);
      assert.equal(report.ok, false);
      assert.equal(report.rest.status, "error");
      assert.match(report.rest.error, /timed out/i);
      assert.equal(report.mcp.status, "error");
      assert.match(report.mcp.error, /timed out/i);
    });
  });

  it("supports --help and --offline spec check CLI invocations", async () => {
    const helpRes = await runCli(["--help"]);
    assert.equal(helpRes.status, 0);
    assert.ok(helpRes.stdout.includes("--base-url"));
    assert.ok(helpRes.stdout.includes("--mcp-url"));
    assert.ok(helpRes.stdout.includes("--allow-custom-auth-host"));
    assert.ok(helpRes.stdout.includes("DOS_API_KEY"));
    assert.equal(parseCliArgs(["--allow-custom-auth-host"]).allowCustomAuthHost, true);
    assert.equal(parseCliArgs([]).allowCustomAuthHost, false);

    const offlineRes = await runCli(["--offline", "--json"]);
    assert.equal(offlineRes.status, 0, offlineRes.stderr);
    const offlineReport = JSON.parse(offlineRes.stdout);
    assert.equal(offlineReport.ok, true);
    assert.equal(offlineReport.mode, "offline-specs");
    assert.equal(offlineReport.rest.expectedCount, 37);
    assert.equal(offlineReport.mcp.expectedCount, 26);

    const badUrlRes = await runCli([
      "--base-url",
      "http://example.com/v1/law",
      "--mcp-url",
      "https://api.dos.ai/mcp/law",
    ]);
    assert.equal(badUrlRes.status, 1);
    assert.match(badUrlRes.stderr, /HTTPS/i);
  });

  it("normalizes optional DOS_API_KEY and sends Authorization Bearer headers without leaking secrets", async () => {
    assert.equal(normalizeApiKey(undefined), null);
    assert.equal(normalizeApiKey(""), null);
    assert.equal(normalizeApiKey("   \t  "), null);
    assert.equal(
      normalizeApiKey("  dos_sk_trimmed_1234  "),
      "dos_sk_trimmed_1234"
    );
    assert.throws(
      () => normalizeApiKey("dos_sk_bad\nline"),
      /newline/i
    );
    assert.throws(
      () => normalizeApiKey("dos_sk_bad\rline"),
      /newline/i
    );

    assert.equal(isTrustedAuthEndpoint("https://api.dos.ai/v1/law"), true);
    assert.equal(isTrustedAuthEndpoint("https://beta-api.dos.ai/mcp/law"), true);
    assert.equal(isTrustedAuthEndpoint("http://127.0.0.1:8787/mcp/law"), true);
    assert.equal(isTrustedAuthEndpoint("http://localhost:8787/v1/law"), true);
    assert.equal(isTrustedAuthEndpoint("http://[::1]:8787/v1/law"), true);
    assert.equal(isTrustedAuthEndpoint("https://evil.dos.ai/v1/law"), false);
    assert.equal(isTrustedAuthEndpoint("https://api.dos.ai:8443/v1/law"), false);
    assert.equal(isTrustedAuthEndpoint("https://example.com/v1/law"), false);

    await assert.rejects(
      () =>
        runSmokeCheck({
          baseUrl: "https://evil.dos.ai/v1/law",
          mcpUrl: "https://beta-api.dos.ai/mcp/law",
          apiKey: "dos_sk_should_not_forward_1234",
        }),
      /untrusted host/i
    );

    const untrustedCli = await runCli(
      [
        "--base-url",
        "https://api.dos.ai/v1/law",
        "--mcp-url",
        "https://evil.example.com/mcp/law",
      ],
      { DOS_API_KEY: "dos_sk_should_not_forward_1234" }
    );
    assert.equal(untrustedCli.status, 1);
    assert.match(untrustedCli.stderr, /untrusted host/i);
    assert.equal(
      untrustedCli.stderr.includes("dos_sk_should_not_forward_1234"),
      false
    );

    const { operations } = loadExpectedOpenApiOperations(REPO_ROOT);
    const { tools } = loadExpectedMcpTools(REPO_ROOT);
    const token = "dos_sk_smoke_auth_9876543210";

    const seenRedirectPolicies = [];
    const customHostReport = await runSmokeCheck({
      baseUrl: "https://staging.example.com/v1/law",
      mcpUrl: "https://staging.example.com/mcp/law",
      apiKey: token,
      allowCustomAuthHost: true,
      fetchImpl: async (url, init) => {
        seenRedirectPolicies.push(init.redirect);
        assert.equal(init.headers.Authorization, `Bearer ${token}`);
        if (String(url).endsWith("/openapi.json")) {
          return new Response(
            JSON.stringify({
              openapi: "3.1.0",
              servers: [{ url: "/v1/law" }],
              paths: buildOpenApiPaths(operations),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        const body = JSON.parse(init.body);
        if (body.method === "initialize") {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: { protocolVersion: "2025-03-26" },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (body.method === "notifications/initialized") {
          return new Response(null, { status: 202 });
        }
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: { tools: tools.map((name) => ({ name })) },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      },
    });
    assert.equal(customHostReport.ok, true);
    assert.ok(seenRedirectPolicies.every((r) => r === "error"));

    const observedAuthHeaders = [];

    await withMockGateway(async (req, res) => {
      observedAuthHeaders.push({
        target: `${req.method} ${req.url}`,
        auth: req.headers.authorization ?? null,
      });

      if (req.method === "GET" && req.url === "/v1/law/openapi.json") {
        if (req.headers.authorization !== `Bearer ${token}`) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "unauthorized" }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            openapi: "3.1.0",
            servers: [{ url: "/v1/law" }],
            paths: buildOpenApiPaths(operations),
          })
        );
        return;
      }

      if (req.method === "POST" && req.url === "/mcp/law") {
        if (req.headers.authorization !== `Bearer ${token}`) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "unauthorized" }));
          return;
        }
        const body = JSON.parse(await readRequestBody(req));
        if (body.method === "initialize") {
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Mcp-Session-Id": "sess-auth-1",
          });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: { protocolVersion: "2025-03-26", capabilities: {} },
            })
          );
          return;
        }
        if (body.method === "notifications/initialized") {
          res.writeHead(202, { "Mcp-Session-Id": "sess-auth-1" });
          res.end();
          return;
        }
        if (body.method === "tools/list") {
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Mcp-Session-Id": "sess-auth-1",
          });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: { tools: tools.map((name) => ({ name })) },
            })
          );
          return;
        }
      }

      res.writeHead(404);
      res.end("not found");
    }, async (origin) => {
      const tempDir = mkdtempSync(join(tmpdir(), "dos-luat-smoke-auth-"));
      const summaryFile = join(tempDir, "summary.md");
      try {
        // Empty/whitespace DOS_API_KEY must omit Authorization header (401 on protected endpoint).
        const emptyKeyRes = await runCli(
          [
            "--base-url",
            `${origin}/v1/law`,
            "--mcp-url",
            `${origin}/mcp/law`,
            "--json",
          ],
          { DOS_API_KEY: "   " }
        );
        assert.equal(emptyKeyRes.status, 1);
        assert.ok(
          observedAuthHeaders.every((entry) => entry.auth === null),
          "Expected whitespace DOS_API_KEY to omit Authorization header"
        );

        observedAuthHeaders.length = 0;

        // Trimmed DOS_API_KEY sends Authorization: Bearer <key> on REST + all MCP steps.
        const authRes = await runCli(
          [
            "--base-url",
            `${origin}/v1/law`,
            "--mcp-url",
            `${origin}/mcp/law`,
            "--json",
          ],
          {
            DOS_API_KEY: `  ${token}  `,
            GITHUB_STEP_SUMMARY: summaryFile,
          }
        );
        assert.equal(authRes.status, 0, authRes.stderr);
        const parsed = JSON.parse(authRes.stdout);
        assert.equal(parsed.ok, true);
        assert.equal(observedAuthHeaders.length, 4);
        assert.ok(
          observedAuthHeaders.every(
            (entry) => entry.auth === `Bearer ${token}`
          )
        );
        assert.equal(authRes.stdout.includes(token), false);
        assert.equal(authRes.stderr.includes(token), false);
        assert.equal(readFileSync(summaryFile, "utf8").includes(token), false);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });
  });

  it("strictly redacts DOS_API_KEY, dos_sk_ keys, and Bearer tokens across error responses, stdout, stderr, JSON, and summary", async () => {
    const customToken = "opaque_custom_smoke_token_4242";
    const dosKeyToken = "dos_sk_error_echo_secret_5678";
    const multiWordToken = "multi word smoke secret 9999";

    // Test JSON-safe redaction, trailing delimiters, Basic auth, and multi-word secrets.
    const jsonSample = JSON.stringify({
      error: `Auth failed for Bearer ${customToken} and ${dosKeyToken}`,
      paren: "Bearer abc)def",
      basic: "Authorization: Basic dXNlcjpwYXNz",
      multi: `Rejected ${multiWordToken}`,
    });
    const redactedJson = redactSecrets(jsonSample, [customToken, multiWordToken]);
    const reparsed = JSON.parse(redactedJson);
    assert.equal(reparsed.error.includes(customToken), false);
    assert.equal(reparsed.error.includes(dosKeyToken), false);
    assert.ok(reparsed.error.includes("[REDACTED]"));
    assert.equal(reparsed.paren, "Bearer [REDACTED]");
    assert.equal(reparsed.basic, "Authorization: [REDACTED]");
    assert.equal(reparsed.multi, "Rejected [REDACTED]");

    // Verify fatal CLI error path on stderr redacts any secret in the failing input.
    const fatalCliRes = await runCli(
      ["--base-url", `not-a-url-${customToken}`],
      { DOS_API_KEY: customToken }
    );
    assert.equal(fatalCliRes.status, 1);
    assert.equal(fatalCliRes.stderr.includes(customToken), false);
    assert.ok(fatalCliRes.stderr.includes("[REDACTED]"));

    await withMockGateway(async (req, res) => {
      if (req.url === "/v1/law/openapi.json") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: `Rejected key ${customToken} and Authorization: Bearer ${dosKeyToken}`,
          })
        );
        return;
      }
      if (req.url === "/mcp/law") {
        const body = JSON.parse(await readRequestBody(req));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            error: {
              code: -32001,
              message: `Invalid token ${customToken} (Bearer ${dosKeyToken})`,
            },
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    }, async (origin) => {
      const tempDir = mkdtempSync(join(tmpdir(), "dos-luat-smoke-redact-"));
      const jsonSummaryFile = join(tempDir, "summary-json.md");
      const textSummaryFile = join(tempDir, "summary-text.md");
      try {
        const jsonRes = await runCli(
          [
            "--base-url",
            `${origin}/v1/law`,
            "--mcp-url",
            `${origin}/mcp/law`,
            "--json",
          ],
          {
            DOS_API_KEY: customToken,
            GITHUB_STEP_SUMMARY: jsonSummaryFile,
          }
        );
        assert.equal(jsonRes.status, 1);
        const report = JSON.parse(jsonRes.stdout);
        assert.equal(report.ok, false);
        assert.equal(report.rest.httpStatus, 401);
        assert.equal(report.mcp.status, "error");

        for (const text of [
          jsonRes.stdout,
          jsonRes.stderr,
          readFileSync(jsonSummaryFile, "utf8"),
        ]) {
          assert.equal(text.includes(customToken), false);
          assert.equal(text.includes(dosKeyToken), false);
        }
        assert.ok(report.rest.error.includes("[REDACTED]"));
        assert.ok(report.mcp.error.includes("[REDACTED]"));

        const textRes = await runCli(
          [
            "--base-url",
            `${origin}/v1/law`,
            "--mcp-url",
            `${origin}/mcp/law`,
          ],
          {
            DOS_API_KEY: customToken,
            GITHUB_STEP_SUMMARY: textSummaryFile,
          }
        );
        assert.equal(textRes.status, 1);
        for (const text of [
          textRes.stdout,
          textRes.stderr,
          readFileSync(textSummaryFile, "utf8"),
        ]) {
          assert.equal(text.includes(customToken), false);
          assert.equal(text.includes(dosKeyToken), false);
        }
        assert.ok(textRes.stdout.includes("[REDACTED]"));
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });

    // Ensure malformed JSON and malformed SSE MCP payloads starting with the secret never leak truncated prefixes (e.g. opaque_cus).
    for (const contentType of ["application/json", "text/event-stream"]) {
      await withMockGateway(async (req, res) => {
        if (req.url === "/v1/law/openapi.json") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              openapi: "3.1.0",
              servers: [{ url: "/v1/law" }],
              paths: buildOpenApiPaths(loadExpectedOpenApiOperations(REPO_ROOT).operations),
            })
          );
          return;
        }
        res.writeHead(200, { "Content-Type": contentType });
        if (contentType === "text/event-stream") {
          res.end(`event: message\ndata: ${customToken}_malformed_sse\n\n`);
        } else {
          res.end(`${customToken}_malformed_json`);
        }
      }, async (origin) => {
        const res = await runCli(
          [
            "--base-url",
            `${origin}/v1/law`,
            "--mcp-url",
            `${origin}/mcp/law`,
            "--json",
          ],
          { DOS_API_KEY: customToken }
        );
        assert.equal(res.status, 1);
        const report = JSON.parse(res.stdout);
        assert.equal(report.mcp.status, "error");
        assert.equal(res.stdout.includes("opaque_cus"), false);
        assert.equal(res.stderr.includes("opaque_cus"), false);
        assert.match(report.mcp.error, /invalid (JSON-RPC|SSE) response payload/);
      });
    }
  });
});

describe(".github/workflows/contract-smoke.yml safety & gate checks", () => {
  it("always runs offline tests, gates scheduled live checks on ENABLE_LIVE_CONTRACT_SMOKE, allows workflow_dispatch, and protects DOS_SMOKE_API_KEY", () => {
    const raw = readFileSync(WORKFLOW_PATH, "utf8");
    const wf = parseSimpleYaml(raw);

    assert.deepEqual(
      Object.keys(wf.on ?? {}).sort(),
      ["schedule", "workflow_dispatch"]
    );
    assert.ok(
      Array.isArray(wf.on?.schedule) && wf.on.schedule.length > 0,
      "workflow must keep daily schedule trigger"
    );
    assert.equal(
      wf.on?.workflow_dispatch?.inputs?.base_url?.default,
      "https://api.dos.ai/v1/law"
    );
    assert.equal(
      wf.on?.workflow_dispatch?.inputs?.mcp_url?.default,
      "https://api.dos.ai/mcp/law"
    );

    assert.equal(wf.permissions?.contents, "read");
    assert.equal(wf.permissions?.["id-token"], undefined);
    assert.equal(wf.permissions?.issues, undefined);

    const job = wf.jobs?.["contract-smoke"];
    assert.ok(job, "contract-smoke job must exist");
    assert.equal(job.permissions?.contents, "read");

    const checkoutStep = job.steps?.find((s) =>
      String(s.uses ?? "").startsWith("actions/checkout@")
    );
    assert.match(
      String(checkoutStep?.uses ?? ""),
      /^actions\/checkout@[a-f0-9]{40}$/
    );
    assert.equal(checkoutStep?.with?.["persist-credentials"], false);

    const setupNodeStep = job.steps?.find((s) =>
      String(s.uses ?? "").startsWith("actions/setup-node@")
    );
    assert.match(
      String(setupNodeStep?.uses ?? ""),
      /^actions\/setup-node@[a-f0-9]{40}$/
    );

    const offlineTestStep = job.steps?.find((s) =>
      String(s.run ?? "").includes("node --test tests/smoke-live-contract.test.mjs")
    );
    assert.ok(offlineTestStep, "offline self-test step must exist");
    assert.equal(
      offlineTestStep.if,
      undefined,
      "offline self-test step must always run on both schedule and workflow_dispatch"
    );

    const gatedNoticeStep = job.steps?.find(
      (s) =>
        s.if ===
        "github.event_name == 'schedule' && vars.ENABLE_LIVE_CONTRACT_SMOKE != 'true'"
    );
    assert.ok(
      gatedNoticeStep,
      "informational step for gated scheduled runs must exist"
    );
    assert.ok(
      String(gatedNoticeStep.run ?? "").includes("ENABLE_LIVE_CONTRACT_SMOKE=true"),
      "informational step must explain ENABLE_LIVE_CONTRACT_SMOKE=true"
    );
    assert.ok(
      String(gatedNoticeStep.run ?? "").includes("api.dos.ai/v1/law"),
      "informational step must reference Production api.dos.ai/v1/law rollout"
    );
    assert.equal(gatedNoticeStep.env?.DOS_API_KEY, undefined);

    const liveStep = job.steps?.find((s) =>
      String(s.run ?? "").includes("node scripts/smoke-live-contract.mjs")
    );
    assert.ok(liveStep, "live gateway check step must exist");
    assert.equal(
      liveStep.if,
      "github.event_name == 'workflow_dispatch' || vars.ENABLE_LIVE_CONTRACT_SMOKE == 'true'"
    );
    assert.equal(
      liveStep.env?.DOS_API_KEY,
      "${{ secrets.DOS_SMOKE_API_KEY }}"
    );
    assert.equal(
      liveStep.env?.SMOKE_BASE_URL,
      "${{ inputs.base_url || 'https://api.dos.ai/v1/law' }}"
    );
    assert.equal(
      liveStep.env?.SMOKE_MCP_URL,
      "${{ inputs.mcp_url || 'https://api.dos.ai/mcp/law' }}"
    );

    const liveRun = String(liveStep.run ?? "");
    assert.ok(!liveRun.includes("DOS_API_KEY"));
    assert.ok(!liveRun.includes("DOS_SMOKE_API_KEY"));
    assert.ok(!liveRun.includes("${{"));
    assert.ok(liveRun.includes("api.dos.ai"));
    assert.ok(liveRun.includes("beta-api.dos.ai"));
    assert.ok(!raw.includes("pull_request_target"));
    assert.ok(!/\blaw\.dos\.ai\b/i.test(raw));
  });
});

function createDeepMockGatewayHandler({
  operations,
  tools,
  catalogDegraded = false,
  catalogCacheControl = "public, max-age=60",
  oversizedStatus = 400,
  oversizedBody = {
    error: { code: "INVALID_URI", message: "q must be <= 160 characters" },
  },
  caseLawItems = [
    {
      id: "00000000-0000-4000-8000-000000000001",
      slug: "an-le-so-01-2016-al",
      source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND0001",
      portal_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND0001",
    },
  ],
  templateItems = [
    {
      id: "curated:hdld-xac-dinh-thoi-han",
      title: "Hợp đồng lao động xác định thời hạn",
      file_type: "docx",
      docx_download_path: "/v1/law/templates/curated:hdld-xac-dinh-thoi-han/docx",
    },
  ],
  evidencePackBody = {
    query_as_of_date: "2026-01-01",
    answer_mode: "knowledge",
    confidence: "high",
    evidence: [],
    wiki_context: [],
    warnings: [],
  },
  failMcpTool = null,
  mcpToolOverrides = {},
  echoSecretOnError = null,
  onRequest = () => {},
  onMcpToolCall = () => {},
}) {
  return async (req, res) => {
    onRequest(`${req.method} ${req.url}`);
    const parsedUrl = new URL(req.url, "http://127.0.0.1");

    if (req.method === "GET" && parsedUrl.pathname === "/v1/law/openapi.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          openapi: "3.1.0",
          servers: [{ url: "/v1/law" }],
          paths: buildOpenApiPaths(operations),
        })
      );
      return;
    }

    if (req.method === "GET" && parsedUrl.pathname === "/v1/law/catalog") {
      const q = parsedUrl.searchParams.get("q") ?? "";
      if (q.length > 160) {
        res.writeHead(oversizedStatus, { "Content-Type": "application/json" });
        res.end(JSON.stringify(oversizedBody));
        return;
      }
      if (echoSecretOnError) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: `Catalog upstream failed with Bearer ${echoSecretOnError}`,
          })
        );
        return;
      }
      const headers = { "Content-Type": "application/json" };
      if (catalogCacheControl !== null) {
        headers["Cache-Control"] = catalogCacheControl;
      }
      res.writeHead(200, headers);
      res.end(
        JSON.stringify({
          items: [{ doc_uri: "vn/luat/2024/48-2024-qh15", title: "Luật Thuế GTGT" }],
          degraded: catalogDegraded,
        })
      );
      return;
    }

    if (req.method === "GET" && parsedUrl.pathname === "/v1/law/case-law") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ items: caseLawItems }));
      return;
    }

    if (req.method === "GET" && parsedUrl.pathname === "/v1/law/templates") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ items: templateItems }));
      return;
    }

    if (req.method === "GET" && parsedUrl.pathname === "/v1/law/hs-codes") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          items: [{ code: "09012110", code_formatted: "0901.21.10" }],
          total: 1,
          page: 1,
          limit: 3,
          as_of: "2026-12-21",
        })
      );
      return;
    }

    if (req.method === "POST" && parsedUrl.pathname === "/v1/law/search") {
      await readRequestBody(req);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(evidencePackBody));
      return;
    }

    if (req.method === "POST" && parsedUrl.pathname === "/mcp/law") {
      const body = JSON.parse(await readRequestBody(req));
      if (body.method === "initialize") {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Mcp-Session-Id": "sess-matrix-1",
        });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: { protocolVersion: "2025-03-26", capabilities: {} },
          })
        );
        return;
      }
      if (body.method === "notifications/initialized") {
        res.writeHead(202, { "Mcp-Session-Id": "sess-matrix-1" });
        res.end();
        return;
      }
      if (body.method === "tools/list") {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Mcp-Session-Id": "sess-matrix-1",
        });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: { tools: tools.map((name) => ({ name })) },
          })
        );
        return;
      }
      if (body.method === "tools/call") {
        const toolName = body.params?.name;
        const toolArgs = body.params?.arguments ?? {};
        onMcpToolCall(toolName, toolArgs);
        const override = mcpToolOverrides[toolName];
        if (override) {
          const overridePayload =
            typeof override === "function" ? override(body, toolArgs) : override;
          const status = overridePayload.httpStatus ?? 200;
          res.writeHead(status, {
            "Content-Type": "application/json",
            "Mcp-Session-Id": "sess-matrix-1",
          });
          if (overridePayload.error) {
            res.end(
              JSON.stringify({
                jsonrpc: "2.0",
                id: body.id,
                error: overridePayload.error,
              })
            );
            return;
          }
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: overridePayload.result ?? overridePayload,
            })
          );
          return;
        }
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Mcp-Session-Id": "sess-matrix-1",
        });
        if (failMcpTool && toolName === failMcpTool) {
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: {
                isError: true,
                content: [{ type: "text", text: `Probe failure for ${toolName}` }],
              },
            })
          );
          return;
        }
        if (toolName === "verify_citation") {
          const verdictPayload = {
            verdict: "supported",
            citation_exists: true,
            effective_on_date: true,
            evidence_pack: evidencePackBody,
          };
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: {
                isError: false,
                content: [{ type: "text", text: JSON.stringify(verdictPayload) }],
                structuredContent: verdictPayload,
              },
            })
          );
          return;
        }
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              isError: false,
              content: [{ type: "text", text: JSON.stringify({ ok: true, tool: toolName }) }],
            },
          })
        );
        return;
      }
    }

    res.writeHead(404);
    res.end("not found");
  };
}

describe("smoke-live-contract multi-environment matrix & deep read-only probes", () => {
  it("resolves --env-matrix prod,beta and rejects unknown environment names with exit code 2", async () => {
    const resolved = resolveMatrixTargets({ envMatrix: "prod,beta" });
    assert.deepEqual(resolved, [
      { ...ENVIRONMENT_PRESETS.prod },
      { ...ENVIRONMENT_PRESETS.beta },
    ]);

    const badEnvCli = await runCli(["--env-matrix", "prod,staging"]);
    assert.equal(badEnvCli.status, 2);
    assert.match(badEnvCli.stderr, /unknown environment/i);

    const badTargetsCli = await runCli(["--targets", "not-json"]);
    assert.equal(badTargetsCli.status, 2);
    assert.match(badTargetsCli.stderr, /valid JSON/i);

    // Untrusted target host with DOS_API_KEY must be blocked without leaking the secret.
    const secret = "dos_sk_matrix_untrusted_secret_987654";
    const untrustedTargets = JSON.stringify([
      {
        name: "evil",
        baseUrl: "https://evil.example.com/v1/law",
        mcpUrl: "https://evil.example.com/mcp/law",
      },
    ]);
    const untrustedCli = await runCli(["--targets", untrustedTargets], {
      DOS_API_KEY: secret,
    });
    assert.equal(untrustedCli.status, 1);
    assert.match(untrustedCli.stderr, /untrusted host/i);
    assert.equal(untrustedCli.stderr.includes(secret), false);
  });

  it("runs multi-target loopback matrix (prod-mock + beta-mock), verifies 8 read-only MCP probes including verify_citation without subscribe_changes, and outputs JSON + Markdown + GITHUB_STEP_SUMMARY", async () => {
    const { operations } = loadExpectedOpenApiOperations(REPO_ROOT);
    const { tools } = loadExpectedMcpTools(REPO_ROOT);
    const prodCalls = [];
    const betaCalls = [];
    const observedMethods = [];

    await withMockGateway(
      createDeepMockGatewayHandler({
        operations,
        tools,
        onRequest: (line) => observedMethods.push(`prod:${line}`),
        onMcpToolCall: (name) => prodCalls.push(name),
      }),
      async (prodOrigin) => {
        await withMockGateway(
          createDeepMockGatewayHandler({
            operations,
            tools,
            catalogDegraded: true,
            catalogCacheControl: "no-store, max-age=0",
            onRequest: (line) => observedMethods.push(`beta:${line}`),
            onMcpToolCall: (name) => betaCalls.push(name),
          }),
          async (betaOrigin) => {
            const targets = [
              {
                name: "prod-mock",
                baseUrl: `${prodOrigin}/v1/law`,
                mcpUrl: `${prodOrigin}/mcp/law`,
              },
              {
                name: "beta-mock",
                baseUrl: `${betaOrigin}/v1/law`,
                mcpUrl: `${betaOrigin}/mcp/law`,
              },
            ];

            const tempDir = mkdtempSync(join(tmpdir(), "dos-luat-matrix-pass-"));
            const summaryFile = join(tempDir, "summary.md");
            try {
              const jsonRes = await runCli(
                ["--targets", JSON.stringify(targets), "--offline", "--json"],
                { GITHUB_STEP_SUMMARY: summaryFile }
              );
              assert.equal(jsonRes.status, 0, jsonRes.stderr);

              const report = JSON.parse(jsonRes.stdout);
              assert.equal(report.overallOk, true);
              assert.equal(report.mode, "loopback-matrix");
              assert.equal(typeof report.generatedAt, "string");
              assert.equal(report.environments.length, 2);

              for (const env of report.environments) {
                assert.equal(env.ok, true);
                assert.equal(typeof env.duration_ms, "number");
                assert.equal(env.rest.ok, true);
                assert.equal(env.rest.liveCount, 37);
                assert.equal(env.mcp.ok, true);
                assert.equal(env.mcp.liveCount, 26);
                assert.equal(env.mcp.deepProbes.ok, true);
                assert.equal(env.mcp.deepProbes.totalCount, SAFE_READ_ONLY_MCP_PROBES.length);
                assert.equal(env.mcp.deepProbes.totalCount, 8);
                assert.ok(env.mcp.deepProbes.calledTools.includes("verify_citation"));
                assert.deepEqual(env.mcp.deepProbes.forbiddenToolsCalled, []);
                assert.equal(
                  env.mcp.deepProbes.calledTools.includes("subscribe_changes"),
                  false
                );
                assert.equal(env.probes.catalogSearch.ok, true);
                assert.equal(env.probes.catalogOversizedQ.ok, true);
                assert.equal(env.probes.catalogOversizedQ.httpStatus, 400);
                assert.equal(env.probes.caseLaw.ok, true);
                assert.equal(env.probes.templates.ok, true);
                assert.equal(env.probes.templates.hasDocxMetadata, true);
                assert.equal(env.probes.evidencePack.ok, true);
                assert.equal(typeof env.probes.evidencePack.duration_ms, "number");
              }

              // Beta target had degraded=true with Cache-Control: no-store -> PASS
              assert.equal(report.environments[1].probes.catalogSearch.degraded, true);

              // Assert subscribe_changes was NEVER called and no DELETE endpoints were called.
              assert.equal(prodCalls.includes("subscribe_changes"), false);
              assert.equal(betaCalls.includes("subscribe_changes"), false);
              assert.equal(prodCalls.length, 8);
              assert.equal(betaCalls.length, 8);
              assert.ok(
                observedMethods.every((line) => !line.includes("DELETE ")),
                "Matrix smoke check must never issue DELETE requests"
              );

              const summaryMd = readFileSync(summaryFile, "utf8");
              assert.ok(
                summaryMd.includes(
                  "| Environment | OpenAPI 37 Ops | Catalog q/degraded | Case Law | Templates | HS Codes | EvidencePack | MCP 22 Tools | Latency (ms) | Status |"
                )
              );
              assert.ok(summaryMd.includes("| `prod-mock` |"));
              assert.ok(summaryMd.includes("| `beta-mock` |"));
              assert.ok(summaryMd.includes("PASS (degraded/no-store)"));

              // Also verify --markdown stdout output matches matrix table format.
              const mdRes = await runCli([
                "--targets",
                JSON.stringify(targets),
                "--offline",
                "--markdown",
              ]);
              assert.equal(mdRes.status, 0, mdRes.stderr);
              assert.ok(mdRes.stdout.includes("Multi-Environment Contract & Live Smoke Matrix: PASS"));
              assert.ok(mdRes.stdout.includes("| `prod-mock` |"));
              assert.ok(mdRes.stdout.includes("| `beta-mock` |"));
            } finally {
              rmSync(tempDir, { recursive: true, force: true });
            }
          }
        );
      }
    );
  });

  it("fails catalog probe when degraded=true is missing Cache-Control: no-store", async () => {
    const { operations } = loadExpectedOpenApiOperations(REPO_ROOT);
    const { tools } = loadExpectedMcpTools(REPO_ROOT);

    await withMockGateway(
      createDeepMockGatewayHandler({
        operations,
        tools,
        catalogDegraded: true,
        catalogCacheControl: "public, max-age=120",
      }),
      async (origin) => {
        const report = await runSmokeMatrix({
          targets: [
            {
              name: "degraded-cache-bug",
              baseUrl: `${origin}/v1/law`,
              mcpUrl: `${origin}/mcp/law`,
            },
          ],
          offline: true,
        });
        assert.equal(report.overallOk, false);
        assert.equal(report.environments[0].ok, false);
        assert.equal(report.environments[0].probes.catalogSearch.ok, false);
        assert.equal(report.environments[0].probes.catalogSearch.degraded, true);
        assert.match(
          report.environments[0].probes.catalogSearch.error,
          /no-store/i
        );

        const md = formatMatrixMarkdown(report);
        assert.ok(md.includes("FAIL (missing no-store)"));
        assert.ok(md.includes("### Failure & Drift Details"));
      }
    );
  });

  it("fails probes on invalid oversized q response, non-canonical case-law URL, bad template docx path, incomplete EvidencePack, or MCP tool error", async () => {
    const { operations } = loadExpectedOpenApiOperations(REPO_ROOT);
    const { tools } = loadExpectedMcpTools(REPO_ROOT);

    await withMockGateway(
      createDeepMockGatewayHandler({
        operations,
        tools,
        oversizedStatus: 200,
        oversizedBody: { items: [] },
        caseLawItems: [
          {
            id: "00000000-0000-4000-8000-000000000002",
            portal_url: "https://untrusted.example.com/precedent/1",
          },
        ],
        templateItems: [
          {
            id: "curated:bad-template",
            docx_download_path: "/v1/law/templates/bad/txt",
          },
        ],
        evidencePackBody: {
          query_as_of_date: "2026-01-01",
          answer_mode: "knowledge",
          // Missing confidence, evidence, wiki_context, warnings
        },
        failMcpTool: "search_laws",
      }),
      async (origin) => {
        const report = await runSmokeMatrix({
          targets: [
            {
              name: "broken-target",
              baseUrl: `${origin}/v1/law`,
              mcpUrl: `${origin}/mcp/law`,
            },
          ],
          offline: true,
        });
        assert.equal(report.overallOk, false);
        const env = report.environments[0];
        assert.equal(env.probes.catalogOversizedQ.ok, false);
        assert.equal(env.probes.caseLaw.ok, false);
        assert.match(env.probes.caseLaw.error, /anle\.toaan\.gov\.vn/i);
        assert.equal(env.probes.templates.ok, false);
        assert.equal(env.probes.evidencePack.ok, false);
        assert.ok(env.probes.evidencePack.missingFields.includes("confidence"));
        assert.equal(env.mcp.ok, false);
        assert.equal(env.mcp.deepProbes.ok, false);
        assert.equal(env.mcp.deepProbes.passedCount, 7);
        assert.equal(env.mcp.deepProbes.totalCount, 8);
      }
    );
  });

  it("explicitly refuses to call subscribe_changes even if injected into mcpProbes, and redacts secrets across matrix JSON/Markdown/summary", async () => {
    const { operations } = loadExpectedOpenApiOperations(REPO_ROOT);
    const { tools } = loadExpectedMcpTools(REPO_ROOT);
    assert.ok(FORBIDDEN_MCP_TOOLS.has("subscribe_changes"));
    assert.ok(
      SAFE_READ_ONLY_MCP_PROBES.every((p) => !FORBIDDEN_MCP_TOOLS.has(p.name))
    );

    const leakedSecret = "dos_sk_matrix_probe_secret_55555";
    await withMockGateway(
      createDeepMockGatewayHandler({
        operations,
        tools,
        echoSecretOnError: leakedSecret,
      }),
      async (origin) => {
        // Attempting to inject subscribe_changes into mcpProbes must be refused before any tools/call.
        const forbiddenResult = await checkMcpDiscovery({
          mcpUrl: `${origin}/mcp/law`,
          expectedTools: tools,
          deepMcp: true,
          mcpProbes: [{ name: "subscribe_changes", arguments: { domains: ["tax"] } }],
        });
        assert.equal(forbiddenResult.ok, false);
        assert.match(forbiddenResult.error, /Refusing to invoke mutating MCP tool 'subscribe_changes'/);

        // Secret echoed by a failing catalog probe must be scrubbed from JSON, Markdown, and GITHUB_STEP_SUMMARY.
        const tempDir = mkdtempSync(join(tmpdir(), "dos-luat-matrix-redact-"));
        const summaryFile = join(tempDir, "summary.md");
        try {
          const targets = [
            {
              name: "secret-leak-mock",
              baseUrl: `${origin}/v1/law`,
              mcpUrl: `${origin}/mcp/law`,
            },
          ];
          const cliRes = await runCli(
            ["--targets", JSON.stringify(targets), "--offline", "--markdown"],
            {
              DOS_API_KEY: leakedSecret,
              GITHUB_STEP_SUMMARY: summaryFile,
            }
          );
          assert.equal(cliRes.status, 1);
          const summaryMd = readFileSync(summaryFile, "utf8");
          for (const output of [cliRes.stdout, cliRes.stderr, summaryMd]) {
            assert.equal(output.includes(leakedSecret), false);
          }
          assert.ok(cliRes.stdout.includes("[REDACTED]"));
          assert.ok(summaryMd.includes("[REDACTED]"));
        } finally {
          rmSync(tempDir, { recursive: true, force: true });
        }
      }
    );
  });

  it("runs verify_citation read-only MCP probe with valid verdict and passes --deep-mcp smoke check", async () => {
    const { operations } = loadExpectedOpenApiOperations(REPO_ROOT);
    const { tools } = loadExpectedMcpTools(REPO_ROOT);
    const verifyCitationCalls = [];

    await withMockGateway(
      createDeepMockGatewayHandler({
        operations,
        tools,
        onMcpToolCall: (name, args) => {
          if (name === "verify_citation") {
            verifyCitationCalls.push(args);
          }
        },
      }),
      async (origin) => {
        const res = await runCli([
          "--base-url",
          `${origin}/v1/law`,
          "--mcp-url",
          `${origin}/mcp/law`,
          "--deep-mcp",
          "--offline",
          "--json",
        ]);
        assert.equal(res.status, 0, res.stderr);
        const report = JSON.parse(res.stdout);
        assert.equal(report.ok, true);
        assert.equal(report.mcp.ok, true);
        assert.equal(report.mcp.deepProbes.ok, true);
        assert.equal(report.mcp.deepProbes.totalCount, 8);

        const verifyProbe = report.mcp.deepProbes.probes.find(
          (p) => p.name === "verify_citation"
        );
        assert.ok(verifyProbe, "verify_citation probe must be executed in --deep-mcp");
        assert.equal(verifyProbe.ok, true);
        assert.equal(verifyProbe.status, "pass");
        assert.equal(verifyProbe.isError, false);

        assert.equal(verifyCitationCalls.length, 1);
        assert.equal(verifyCitationCalls[0].cited_doc_number, "13/2023/NĐ-CP");
        assert.equal(verifyCitationCalls[0].as_of_date, "2026-12-23");
        assert.equal(typeof verifyCitationCalls[0].claim_text, "string");
        assert.ok(verifyCitationCalls[0].claim_text.length > 0);
      }
    );
  });

  it("fails --deep-mcp smoke check with redacted diagnostics when verify_citation returns isError=true with INTERNAL_ERROR", async () => {
    const { operations } = loadExpectedOpenApiOperations(REPO_ROOT);
    const { tools } = loadExpectedMcpTools(REPO_ROOT);
    const secret = "dos_sk_verify_citation_secret_48400";

    await withMockGateway(
      createDeepMockGatewayHandler({
        operations,
        tools,
        mcpToolOverrides: {
          verify_citation: {
            result: {
              isError: true,
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    error: {
                      code: "INTERNAL_ERROR",
                      message: `Citation verifier backend failed for Bearer ${secret}`,
                    },
                  }),
                },
              ],
            },
          },
        },
      }),
      async (origin) => {
        const res = await runCli(
          [
            "--base-url",
            `${origin}/v1/law`,
            "--mcp-url",
            `${origin}/mcp/law`,
            "--deep-mcp",
            "--offline",
            "--json",
          ],
          { DOS_API_KEY: secret }
        );
        assert.equal(res.status, 1);
        assert.equal(res.stdout.includes(secret), false);
        assert.equal(res.stderr.includes(secret), false);

        const report = JSON.parse(res.stdout);
        assert.equal(report.ok, false);
        assert.equal(report.mcp.ok, false);
        assert.equal(report.mcp.status, "fail");
        assert.equal(report.mcp.deepProbes.ok, false);
        assert.equal(report.mcp.deepProbes.passedCount, 7);
        assert.equal(report.mcp.deepProbes.totalCount, 8);

        const verifyProbe = report.mcp.deepProbes.probes.find(
          (p) => p.name === "verify_citation"
        );
        assert.ok(verifyProbe);
        assert.equal(verifyProbe.ok, false);
        assert.equal(verifyProbe.status, "fail");
        assert.equal(verifyProbe.isError, true);
        assert.match(verifyProbe.error, /isError=true/);
        assert.match(verifyProbe.error, /INTERNAL_ERROR/);
        assert.ok(verifyProbe.error.includes("[REDACTED]"));
      }
    );
  });

  it("fails verify_citation probe when INTERNAL_ERROR, 5xx payload, or JSON-RPC error appears without isError=true", async () => {
    const { operations } = loadExpectedOpenApiOperations(REPO_ROOT);
    const { tools } = loadExpectedMcpTools(REPO_ROOT);
    const secret = "dos_sk_verify_payload_err_48401";

    const cases = [
      {
        label: "content JSON INTERNAL_ERROR with isError=false",
        override: {
          result: {
            isError: false,
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  error: {
                    code: "INTERNAL_ERROR",
                    message: `Unexpected DB error (${secret})`,
                  },
                }),
              },
            ],
          },
        },
        expectedPattern: /INTERNAL_ERROR/,
      },
      {
        label: "structuredContent 5xx status with isError=false",
        override: {
          result: {
            isError: false,
            structuredContent: {
              error: {
                status: 503,
                message: `Upstream citation service unavailable (${secret})`,
              },
            },
          },
        },
        expectedPattern: /503/,
      },
      {
        label: "JSON-RPC error envelope",
        override: {
          error: {
            code: -32603,
            message: `INTERNAL_ERROR for Bearer ${secret}`,
          },
        },
        expectedPattern: /JSON-RPC error -32603.*INTERNAL_ERROR/,
      },
    ];

    for (const tc of cases) {
      await withMockGateway(
        createDeepMockGatewayHandler({
          operations,
          tools,
          mcpToolOverrides: {
            verify_citation: tc.override,
          },
        }),
        async (origin) => {
          const report = await runSmokeCheck({
            baseUrl: `${origin}/v1/law`,
            mcpUrl: `${origin}/mcp/law`,
            offline: true,
            deepMcp: true,
            apiKey: secret,
          });
          assert.equal(report.ok, false, tc.label);
          assert.equal(report.mcp.ok, false, tc.label);
          const verifyProbe = report.mcp.deepProbes.probes.find(
            (p) => p.name === "verify_citation"
          );
          assert.ok(verifyProbe, tc.label);
          assert.equal(verifyProbe.ok, false, tc.label);
          assert.match(verifyProbe.error, tc.expectedPattern, tc.label);
          assert.equal(verifyProbe.error.includes(secret), false, tc.label);
          assert.ok(verifyProbe.error.includes("[REDACTED]"), tc.label);
        }
      );
    }
  });
});
