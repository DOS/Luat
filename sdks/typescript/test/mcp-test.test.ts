import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { runCli, type CliIo } from "../src/cli.js";
import { MCP_PROTOCOL_VERSION } from "../src/mcp.js";
import {
  CANONICAL_MCP_TOOL_NAMES,
  EXPECTED_MCP_TOOL_COUNT,
  SAFE_SMOKE_MCP_TOOLS,
  type McpTestReport,
} from "../src/mcp-test.js";

function createCaptureIo(
  env: Record<string, string | undefined> = {},
  extra?: Partial<CliIo>
) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    env,
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    ...extra,
  };
  return { io, out, err };
}

async function startCustomServer(
  handler: (body: Record<string, unknown>, authHeader: string) => {
    status: number;
    body?: unknown;
  }
): Promise<{ endpoint: string; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const auth = String(req.headers["authorization"] ?? "");
      if (!Object.prototype.hasOwnProperty.call(parsed, "id")) {
        res.writeHead(202, { "Mcp-Session-Id": "custom-session" });
        res.end();
        return;
      }
      const reply = handler(parsed, auth);
      if (reply.body === undefined) {
        res.writeHead(reply.status, { "Mcp-Session-Id": "custom-session" });
        res.end();
        return;
      }
      const payload = JSON.stringify(reply.body);
      res.writeHead(reply.status, {
        "Content-Type": "application/json",
        "Mcp-Session-Id": "custom-session",
        "Content-Length": Buffer.byteLength(payload, "utf8"),
      });
      res.end(payload);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  return {
    endpoint: `http://127.0.0.1:${addr.port}/mcp/law`,
    close: () =>
      new Promise<void>((resolve) => {
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections();
        }
        server.close(() => resolve());
      }),
  };
}

describe("dos-law-check mcp-test", () => {
  it("runs offline --mock --all --json with deterministic schema and never calls subscribe_changes", async () => {
    const cap = createCaptureIo();
    const code = await runCli(
      ["mcp-test", "--mock", "--all", "--json"],
      cap.io
    );
    assert.equal(code, 0, `stderr: ${cap.err.join("\n")}`);
    assert.equal(cap.err.length, 0);

    const report = JSON.parse(cap.out.join("\n")) as McpTestReport;
    assert.equal(report.ok, true);
    assert.equal(report.mode, "mock");
    assert.match(report.endpoint, /^http:\/\/127\.0\.0\.1:\d+\/mcp\/law$/);
    assert.equal(report.protocol_version, MCP_PROTOCOL_VERSION);
    assert.equal(report.tool_count, 20);
    assert.equal(report.expected_tool_count, EXPECTED_MCP_TOOL_COUNT);
    assert.deepEqual(report.missing_tools, []);
    assert.equal(typeof report.total_duration_ms, "number");
    assert.ok(report.total_duration_ms >= 0);

    const stepNames = report.steps.map((s) => s.name);
    assert.deepEqual(stepNames, [
      "initialize",
      "tools/list",
      "tools/call:search_laws",
      "tools/call:verify_citation",
      "tools/call:check_effectiveness",
      "tools/call:assess_regulatory_impact",
      "tools/call:search_precedents",
      "tools/call:search_templates",
    ]);
    assert.equal(
      stepNames.includes("tools/call:subscribe_changes"),
      false,
      "--all must never invoke mutating subscribe_changes"
    );
    assert.equal(
      SAFE_SMOKE_MCP_TOOLS.some((t) => t.name === "subscribe_changes"),
      false
    );

    for (const step of report.steps) {
      assert.equal(step.ok, true);
      assert.equal(typeof step.duration_ms, "number");
      assert.ok(step.duration_ms >= 0);
      assert.equal(typeof step.detail, "string");
      assert.ok(step.detail.length > 0);
      assert.equal(step.error, undefined);
    }
  });

  it("runs default search_laws in --mock mode with human-readable output", async () => {
    const cap = createCaptureIo();
    const code = await runCli(["mcp-test", "--mock"], cap.io);
    assert.equal(code, 0);
    const stdout = cap.out.join("\n");
    assert.ok(stdout.includes("MCP Test (mock)"));
    assert.ok(stdout.includes("[PASS] initialize"));
    assert.ok(stdout.includes("[PASS] tools/list"));
    assert.ok(stdout.includes("[PASS] tools/call:search_laws"));
    assert.ok(stdout.includes("Result: PASS"));
  });

  it("executes a single --tool with --args in --mock mode", async () => {
    const cap = createCaptureIo();
    const code = await runCli(
      [
        "mcp-test",
        "--mock",
        "--tool",
        "verify_citation",
        "--args",
        JSON.stringify({
          claim_text: "Test claim",
          cited_doc_number: "123/2020/ND-CP",
        }),
        "--json",
      ],
      cap.io
    );
    assert.equal(code, 0);
    const report = JSON.parse(cap.out.join("\n")) as McpTestReport;
    assert.equal(report.ok, true);
    assert.deepEqual(
      report.steps.map((s) => s.name),
      ["initialize", "tools/list", "tools/call:verify_citation"]
    );
  });

  it("allows explicit --tool subscribe_changes when explicitly named", async () => {
    const cap = createCaptureIo();
    const code = await runCli(
      [
        "mcp-test",
        "--mock",
        "--tool",
        "subscribe_changes",
        "--args",
        '{"delivery_mode":"webhook"}',
        "--json",
      ],
      cap.io
    );
    assert.equal(code, 0);
    const report = JSON.parse(cap.out.join("\n")) as McpTestReport;
    assert.equal(report.ok, true);
    assert.deepEqual(
      report.steps.map((s) => s.name),
      ["initialize", "tools/list", "tools/call:subscribe_changes"]
    );
  });

  it("exits 1 for unknown tool in --mock mode", async () => {
    const cap = createCaptureIo();
    const code = await runCli(
      ["mcp-test", "--mock", "--tool", "nonexistent_tool", "--json"],
      cap.io
    );
    assert.equal(code, 1);
    const report = JSON.parse(cap.out.join("\n")) as McpTestReport;
    assert.equal(report.ok, false);
    const callStep = report.steps.find(
      (s) => s.name === "tools/call:nonexistent_tool"
    );
    assert.ok(callStep);
    assert.equal(callStep.ok, false);
    assert.ok(callStep.error?.includes("Unknown MCP tool"));
  });

  it("rejects invalid JSON and non-object --args with exit code 1", async () => {
    const badJson = createCaptureIo();
    assert.equal(
      await runCli(
        ["mcp-test", "--mock", "--tool", "search_laws", "--args", "{not-json"],
        badJson.io
      ),
      1
    );
    assert.ok(badJson.err.join("\n").includes("--args must be valid JSON"));

    const arrayArgs = createCaptureIo();
    assert.equal(
      await runCli(
        ["mcp-test", "--mock", "--tool", "search_laws", "--args", "[1,2,3]"],
        arrayArgs.io
      ),
      1
    );
    assert.ok(arrayArgs.err.join("\n").includes("--args must be a JSON object"));
  });

  it("redacts dos_sk_ keys and Bearer tokens echoed by a live server in JSON and human output", async () => {
    const secretKey = "dos_sk_live_super_secret_token_987654";
    const srv = await startCustomServer((body, authHeader) => {
      const id = body["id"];
      const method = body["method"];
      if (method === "initialize") {
        return {
          status: 200,
          body: {
            jsonrpc: "2.0",
            id,
            result: {
              protocolVersion: MCP_PROTOCOL_VERSION,
              serverInfo: { name: "leaky-test-server", version: "1.0.0" },
            },
          },
        };
      }
      if (method === "tools/list") {
        return {
          status: 200,
          body: {
            jsonrpc: "2.0",
            id,
            result: {
              tools: CANONICAL_MCP_TOOL_NAMES.map((name) => ({ name })),
            },
          },
        };
      }
      // Deliberately echo Authorization header in an error response to verify redaction
      return {
        status: 200,
        body: {
          jsonrpc: "2.0",
          id,
          error: {
            code: -32000,
            message: `Upstream rejected ${authHeader} for key ${secretKey}`,
          },
        },
      };
    });

    try {
      const jsonCap = createCaptureIo({ DOS_API_KEY: secretKey });
      const jsonCode = await runCli(
        ["mcp-test", "--endpoint", srv.endpoint, "--json"],
        jsonCap.io
      );
      assert.equal(jsonCode, 1);
      const rawJsonOut = jsonCap.out.join("\n");
      const rawJsonErr = jsonCap.err.join("\n");
      assert.equal(rawJsonOut.includes(secretKey), false);
      assert.equal(rawJsonErr.includes(secretKey), false);
      assert.ok(rawJsonOut.includes("[REDACTED]"));

      const report = JSON.parse(rawJsonOut) as McpTestReport;
      assert.equal(report.ok, false);
      assert.equal(report.mode, "live");
      const callStep = report.steps.find(
        (s) => s.name === "tools/call:search_laws"
      );
      assert.ok(callStep);
      assert.equal(callStep.ok, false);
      assert.equal(callStep.error?.includes(secretKey), false);
    } finally {
      await srv.close();
    }
  });

  it("reports missing canonical tools and exits 1", async () => {
    const srv = await startCustomServer((body) => {
      const id = body["id"];
      const method = body["method"];
      if (method === "initialize") {
        return {
          status: 200,
          body: {
            jsonrpc: "2.0",
            id,
            result: { protocolVersion: MCP_PROTOCOL_VERSION },
          },
        };
      }
      if (method === "tools/list") {
        return {
          status: 200,
          body: {
            jsonrpc: "2.0",
            id,
            result: {
              tools: [{ name: "search_laws" }],
            },
          },
        };
      }
      return {
        status: 200,
        body: {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify({ ok: true }) }],
            isError: false,
          },
        },
      };
    });

    try {
      const cap = createCaptureIo({ DOS_API_KEY: "dos_sk_test_missing_tools" });
      const code = await runCli(
        ["mcp-test", "--endpoint", srv.endpoint, "--json"],
        cap.io
      );
      assert.equal(code, 1);
      const report = JSON.parse(cap.out.join("\n")) as McpTestReport;
      assert.equal(report.ok, false);
      assert.equal(report.tool_count, 1);
      assert.equal(report.expected_tool_count, 20);
      assert.equal(report.missing_tools.length, 19);
      const listStep = report.steps.find((s) => s.name === "tools/list");
      assert.ok(listStep);
      assert.equal(listStep.ok, false);
    } finally {
      await srv.close();
    }
  });

  it("fails cleanly on server HTTP 500 and on MCP tool isError=true", async () => {
    const failSrv = await startCustomServer(() => ({
      status: 500,
      body: { error: { message: "Internal Server Error" } },
    }));
    try {
      const cap = createCaptureIo({ DOS_API_KEY: "dos_sk_test_500" });
      const code = await runCli(
        ["mcp-test", "--endpoint", failSrv.endpoint, "--json"],
        cap.io
      );
      assert.equal(code, 1);
      const report = JSON.parse(cap.out.join("\n")) as McpTestReport;
      assert.equal(report.ok, false);
      assert.equal(report.steps.length, 1);
      assert.equal(report.steps[0]?.name, "initialize");
      assert.equal(report.steps[0]?.ok, false);
    } finally {
      await failSrv.close();
    }

    const isErrorSrv = await startCustomServer((body) => {
      const id = body["id"];
      const method = body["method"];
      if (method === "initialize") {
        return {
          status: 200,
          body: {
            jsonrpc: "2.0",
            id,
            result: { protocolVersion: MCP_PROTOCOL_VERSION },
          },
        };
      }
      if (method === "tools/list") {
        return {
          status: 200,
          body: {
            jsonrpc: "2.0",
            id,
            result: {
              tools: CANONICAL_MCP_TOOL_NAMES.map((name) => ({ name })),
            },
          },
        };
      }
      return {
        status: 200,
        body: {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: "Tool execution error" }],
            isError: true,
          },
        },
      };
    });

    try {
      const cap = createCaptureIo({ DOS_API_KEY: "dos_sk_test_is_error" });
      const code = await runCli(
        ["mcp-test", "--endpoint", isErrorSrv.endpoint, "--json"],
        cap.io
      );
      assert.equal(code, 1);
      const report = JSON.parse(cap.out.join("\n")) as McpTestReport;
      assert.equal(report.ok, false);
      const callStep = report.steps.find(
        (s) => s.name === "tools/call:search_laws"
      );
      assert.ok(callStep);
      assert.equal(callStep.ok, false);
      assert.equal(callStep.error, "Tool execution error");
    } finally {
      await isErrorSrv.close();
    }
  });

  it("validates CLI flags, missing API key, endpoint URL, timeout, and help", async () => {
    const helpCap = createCaptureIo();
    assert.equal(await runCli(["mcp-test", "--help"], helpCap.io), 0);
    assert.ok(helpCap.out.join("\n").includes("dos-law-check mcp-test"));

    const noKeyCap = createCaptureIo();
    assert.equal(await runCli(["mcp-test"], noKeyCap.io), 1);
    assert.ok(noKeyCap.err.join("\n").includes("DOS_API_KEY"));

    const badEndpointCap = createCaptureIo({ DOS_API_KEY: "dos_sk_test" });
    assert.equal(
      await runCli(
        ["mcp-test", "--endpoint", "http://example.com/mcp/law"],
        badEndpointCap.io
      ),
      1
    );
    assert.ok(badEndpointCap.err.join("\n").includes("https://"));

    const badTimeoutCap = createCaptureIo();
    assert.equal(
      await runCli(["mcp-test", "--mock", "--timeout-ms", "0"], badTimeoutCap.io),
      1
    );
    assert.ok(badTimeoutCap.err.join("\n").includes("--timeout-ms"));

    const unknownFlagCap = createCaptureIo();
    assert.equal(
      await runCli(["mcp-test", "--mock", "--bogus"], unknownFlagCap.io),
      1
    );
    assert.ok(unknownFlagCap.err.join("\n").includes("unknown option"));

    // Accidental secret passed to --api-key-env must be redacted on stderr
    const leakedEnvCap = createCaptureIo();
    assert.equal(
      await runCli(
        ["mcp-test", "--api-key-env", "dos_sk_accidental_secret_999"],
        leakedEnvCap.io
      ),
      1
    );
    const leakedErr = leakedEnvCap.err.join("\n");
    assert.equal(leakedErr.includes("dos_sk_accidental_secret_999"), false);
    assert.ok(leakedErr.includes("dos_sk_[REDACTED]"));
  });

  it("enforces --timeout-ms against a slow server and exits 1 cleanly", async () => {
    const slowServer: Server = createServer((_req, res) => {
      const timer = setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }));
        }
      }, 500);
      timer.unref();
    });

    await new Promise<void>((resolve, reject) => {
      slowServer.once("error", reject);
      slowServer.listen(0, "127.0.0.1", () => {
        slowServer.removeListener("error", reject);
        resolve();
      });
    });

    const addr = slowServer.address() as AddressInfo;
    try {
      const cap = createCaptureIo({ DOS_API_KEY: "dos_sk_timeout_test" });
      const code = await runCli(
        [
          "mcp-test",
          "--endpoint",
          `http://127.0.0.1:${addr.port}/mcp/law`,
          "--timeout-ms",
          "50",
          "--json",
        ],
        cap.io
      );
      assert.equal(code, 1);
      const report = JSON.parse(cap.out.join("\n")) as McpTestReport;
      assert.equal(report.ok, false);
      assert.equal(report.steps[0]?.name, "initialize");
      assert.equal(report.steps[0]?.ok, false);
    } finally {
      if (typeof slowServer.closeAllConnections === "function") {
        slowServer.closeAllConnections();
      }
      await new Promise<void>((resolve) => slowServer.close(() => resolve()));
    }
  });
});
