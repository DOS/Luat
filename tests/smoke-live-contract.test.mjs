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
  runSmokeCheck,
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
  it("loads expected 32 REST operations from docs/openapi-v1.yaml", () => {
    const { operations } = loadExpectedOpenApiOperations(REPO_ROOT);
    assert.equal(operations.length, 32);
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

  it("loads expected 18 canonical MCP tools from mcp/tools.json", () => {
    const { tools, protocolVersion } = loadExpectedMcpTools(REPO_ROOT);
    assert.equal(protocolVersion, "2025-03-26");
    assert.equal(tools.length, 18);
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
        assert.equal(report.rest.expectedCount, 32);
        assert.equal(report.rest.liveCount, 32);
        assert.deepEqual(report.rest.missing, []);
        assert.deepEqual(report.rest.extra, []);
        assert.equal(report.mcp.ok, true);
        assert.equal(report.mcp.expectedCount, 18);
        assert.equal(report.mcp.liveCount, 18);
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
      assert.equal(report.mcp.liveCount, 18);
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
    assert.equal(offlineReport.rest.expectedCount, 32);
    assert.equal(offlineReport.mcp.expectedCount, 18);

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
