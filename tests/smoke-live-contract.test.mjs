import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_BASE_URL,
  DEFAULT_MCP_URL,
  isAllowedEndpointUrl,
  joinEndpointPath,
  loadExpectedMcpTools,
  loadExpectedOpenApiOperations,
  normalizeOpenApiPath,
  parseSseJsonRpc,
  redactSecrets,
  runSmokeCheck,
  validateEndpointUrl,
} from "../scripts/smoke-live-contract.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SCRIPT_PATH = join(REPO_ROOT, "scripts", "smoke-live-contract.mjs");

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
    const child = spawn(process.execPath, [SCRIPT_PATH, ...args], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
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
  it("loads expected 19 REST operations from docs/openapi-v1.yaml", () => {
    const { operations } = loadExpectedOpenApiOperations(REPO_ROOT);
    assert.equal(operations.length, 19);
    assert.ok(operations.includes("POST /search"));
    assert.ok(operations.includes("GET /catalog"));
    assert.ok(operations.includes("GET /as-of"));
    assert.ok(operations.includes("GET /wiki/topics/{slug}"));
    assert.ok(operations.includes("DELETE /watch/subscriptions/{id}"));
    assert.ok(operations.includes("DELETE /annotations/{id}"));
  });

  it("loads expected 11 canonical MCP tools from mcp/tools.json", () => {
    const { tools, protocolVersion } = loadExpectedMcpTools(REPO_ROOT);
    assert.equal(protocolVersion, "2025-03-26");
    assert.equal(tools.length, 11);
    assert.ok(tools.includes("search_laws"));
    assert.ok(tools.includes("subscribe_changes"));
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
        assert.equal(report.rest.expectedCount, 19);
        assert.equal(report.rest.liveCount, 19);
        assert.deepEqual(report.rest.missing, []);
        assert.deepEqual(report.rest.extra, []);
        assert.equal(report.mcp.ok, true);
        assert.equal(report.mcp.expectedCount, 11);
        assert.equal(report.mcp.liveCount, 11);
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
      assert.equal(report.mcp.liveCount, 11);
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

    const offlineRes = await runCli(["--offline", "--json"]);
    assert.equal(offlineRes.status, 0, offlineRes.stderr);
    const offlineReport = JSON.parse(offlineRes.stdout);
    assert.equal(offlineReport.ok, true);
    assert.equal(offlineReport.mode, "offline-specs");
    assert.equal(offlineReport.rest.expectedCount, 19);
    assert.equal(offlineReport.mcp.expectedCount, 11);

    const badUrlRes = await runCli([
      "--base-url",
      "http://example.com/v1/law",
      "--mcp-url",
      "https://api.dos.ai/mcp/law",
    ]);
    assert.equal(badUrlRes.status, 1);
    assert.match(badUrlRes.stderr, /HTTPS/i);
  });
});
