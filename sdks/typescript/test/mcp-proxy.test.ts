import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { PassThrough, Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { runCli, type CliIo } from "../src/cli.js";
import { MCP_PROTOCOL_VERSION } from "../src/mcp.js";
import {
  isAllowedEndpointUrl,
  redactSecrets,
  runMcpProxy,
} from "../src/mcp-proxy.js";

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

describe("dos-law-check mcp-proxy", () => {
  it("enforces HTTPS or loopback URL guard and redacts secrets", () => {
    assert.equal(isAllowedEndpointUrl("https://api.dos.ai/mcp/law"), true);
    assert.equal(isAllowedEndpointUrl("http://127.0.0.1:8787/mcp"), true);
    assert.equal(isAllowedEndpointUrl("http://localhost:8787/mcp"), true);
    assert.equal(isAllowedEndpointUrl("http://[::1]:8787/mcp"), true);

    assert.equal(isAllowedEndpointUrl("http://example.com/mcp"), false);
    assert.equal(isAllowedEndpointUrl("http://192.168.1.50:8787/mcp"), false);
    assert.equal(isAllowedEndpointUrl("ftp://api.dos.ai/mcp/law"), false);
    assert.equal(isAllowedEndpointUrl("not-a-url"), false);

    const secret = "dos_sk_mock_proxy_secret_01";
    assert.equal(
      redactSecrets(`Failed with Authorization: Bearer ${secret} (${secret})`, secret),
      "Failed with Authorization: Bearer [REDACTED] ([REDACTED])"
    );
  });

  it("rejects missing API key env, cleartext remote URLs, and invalid CLI options", async () => {
    const helpCap = createCaptureIo();
    assert.equal(await runCli(["--help"], helpCap.io), 0);
    assert.ok(helpCap.out.join("\n").includes("mcp-proxy"));

    const missingEnv = createCaptureIo({});
    assert.equal(await runCli(["mcp-proxy"], missingEnv.io), 1);
    assert.ok(missingEnv.err.join("\n").includes("DOS_API_KEY"));

    const customMissingEnv = createCaptureIo({ DOS_API_KEY: "dos_sk_mock_unused_01" });
    assert.equal(
      await runCli(["mcp-proxy", "--api-key-env", "CUSTOM_LAW_KEY"], customMissingEnv.io),
      1
    );
    assert.ok(customMissingEnv.err.join("\n").includes("CUSTOM_LAW_KEY"));

    const cleartextCap = createCaptureIo({ DOS_API_KEY: "dos_sk_mock_proxy_secret_02" });
    assert.equal(
      await runCli(["mcp-proxy", "--endpoint", "http://example.com/mcp"], cleartextCap.io),
      1
    );
    assert.ok(cleartextCap.err.join("\n").includes("--endpoint must use https://"));
    assert.equal(cleartextCap.err.join("\n").includes("dos_sk_mock_proxy_secret_02"), false);

    const unknownOpt = createCaptureIo({ DOS_API_KEY: "dos_sk_mock_proxy_secret_02" });
    assert.equal(await runCli(["mcp-proxy", "--bogus", "1"], unknownOpt.io), 1);

    const emptyEnvName = createCaptureIo({ DOS_API_KEY: "dos_sk_mock_proxy_secret_02" });
    assert.equal(await runCli(["mcp-proxy", "--api-key-env"], emptyEnvName.io), 1);

    await assert.rejects(() =>
      runMcpProxy({
        apiKey: "dos_sk_mock_proxy_secret_02",
        endpoint: "http://remote.invalid/mcp",
        input: Readable.from([]),
      })
    );
  });

  it("bridges stdio to loopback Streamable HTTP with JSON, SSE, 202 notifications, and sticky Mcp-Session-Id", async () => {
    const secret = "dos_sk_mock_loopback_key_03";
    const seenRequests: Array<{
      headers: Record<string, string | string[] | undefined>;
      body: Record<string, unknown>;
    }> = [];

    const server = createServer(async (req, res) => {
      assert.equal(req.method, "POST");
      assert.equal(req.url, "/mcp");
      const chunks: Buffer[] = [];
      for await (const c of req) {
        chunks.push(Buffer.from(c));
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<
        string,
        unknown
      >;
      seenRequests.push({ headers: req.headers, body });

      if (body["method"] === "initialize") {
        // Delay slightly to prove subsequent lines wait for initialize to store Mcp-Session-Id
        await new Promise((r) => setTimeout(r, 20));
        res.writeHead(200, {
          "content-type": "application/json",
          "mcp-session-id": "sess-loopback-001",
        });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body["id"],
            result: {
              protocolVersion: MCP_PROTOCOL_VERSION,
              serverInfo: { name: "mock-dos-law-mcp" },
            },
          })
        );
        return;
      }

      if (body["method"] === "notifications/initialized") {
        res.writeHead(202);
        res.end();
        return;
      }

      if (body["method"] === "tools/list") {
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
        });
        res.write(": keepalive\r\n\r\n");
        res.write(
          'event: message\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":1}}\r\n\r\n'
        );
        await new Promise((r) => setTimeout(r, 10));
        res.write(
          [
            "event: message",
            `data: ${JSON.stringify({
              jsonrpc: "2.0",
              id: body["id"],
              result: { tools: [{ name: "search_laws" }] },
            })}`,
            "",
            "",
          ].join("\n")
        );
        res.end();
        return;
      }

      if (body["method"] === "tools/call") {
        const args = (body["params"] as Record<string, unknown>)?.[
          "arguments"
        ] as Record<string, unknown>;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body["id"],
            result: {
              content: [{ type: "text", text: `Echo: ${String(args["query"])}` }],
            },
          })
        );
        return;
      }

      res.writeHead(404);
      res.end("Not found");
    });

    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");

    try {
      // Write all lines before runCli starts, and split a Vietnamese UTF-8 char across chunks
      const input = new PassThrough();
      const firstBatch = [
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: MCP_PROTOCOL_VERSION },
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          method: "notifications/initialized",
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/list",
        }),
        "",
      ].join("\n");
      const vietnameseCall = JSON.stringify({
        jsonrpc: "2.0",
        id: 0,
        method: "tools/call",
        params: { name: "search_laws", arguments: { query: "hóa đơn điện tử" } },
      });
      const callBytes = Buffer.from(vietnameseCall, "utf8");
      const splitIdx = callBytes.indexOf(Buffer.from("điện", "utf8")) + 1;

      input.write(firstBatch);
      input.write(callBytes.subarray(0, splitIdx));
      input.write(callBytes.subarray(splitIdx)); // no trailing newline before EOF
      input.end();

      const cap = createCaptureIo(
        { CUSTOM_DOS_KEY: secret },
        { stdin: input }
      );
      const code = await runCli(
        [
          "mcp-proxy",
          "--endpoint",
          `http://127.0.0.1:${addr.port}/mcp`,
          "--api-key-env",
          "CUSTOM_DOS_KEY",
        ],
        cap.io
      );

      assert.equal(code, 0);
      assert.equal(cap.err.length, 0);

      // Expected stdout: 1 (initialize) + 0 (202 notification) + 2 (SSE notification + result) + 1 (tools/call) = 4 lines
      assert.equal(cap.out.length, 4);

      const parsedOut = cap.out.map((line) => JSON.parse(line) as Record<string, unknown>);
      assert.equal(parsedOut[0]!["id"], 1);
      assert.equal(
        (parsedOut[0]!["result"] as Record<string, unknown>)["protocolVersion"],
        MCP_PROTOCOL_VERSION
      );
      assert.equal(parsedOut[1]!["method"], "notifications/progress");
      assert.equal(parsedOut[2]!["id"], 2);
      assert.equal(parsedOut[3]!["id"], 0);
      assert.equal(
        (
          (parsedOut[3]!["result"] as Record<string, unknown>)["content"] as Array<
            Record<string, unknown>
          >
        )[0]!["text"],
        "Echo: hóa đơn điện tử"
      );

      assert.equal(seenRequests.length, 4);
      for (const req of seenRequests) {
        assert.equal(req.headers["authorization"], `Bearer ${secret}`);
        assert.equal(req.headers["mcp-protocol-version"], MCP_PROTOCOL_VERSION);
        assert.equal(req.headers["content-type"], "application/json");
        assert.equal(req.headers["accept"], "application/json, text/event-stream");
      }
      assert.equal(seenRequests[0]!.headers["mcp-session-id"], undefined);
      assert.equal(seenRequests[1]!.headers["mcp-session-id"], "sess-loopback-001");
      assert.equal(seenRequests[2]!.headers["mcp-session-id"], "sess-loopback-001");
      assert.equal(seenRequests[3]!.headers["mcp-session-id"], "sess-loopback-001");

      assert.equal(cap.out.join("\n").includes(secret), false);
      assert.equal(cap.err.join("\n").includes(secret), false);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("handles malformed lines, upstream HTTP/network failures, and redacts secrets without crashing", async () => {
    const secret = "dos_sk_mock_redact_key_04";
    const out: string[] = [];
    const err: string[] = [];

    const mockFetch: typeof globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (body["method"] === "fail/http_jsonrpc") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body["id"],
            error: {
              code: -32001,
              message: `Unauthorized token Bearer ${secret}`,
              data: { leaked: secret },
            },
          }),
          { status: 401, headers: { "content-type": "application/json" } }
        );
      }
      if (body["method"] === "fail/http_plain") {
        return new Response(`Bad gateway for key ${secret}`, { status: 502 });
      }
      if (body["method"] === "fail/network") {
        throw new Error(`connect ECONNREFUSED using Bearer ${secret}`);
      }
      if (body["method"] === "notifications/broken") {
        return new Response(`Notification failed for ${secret}`, { status: 500 });
      }
      if (body["method"] === "ok/after_errors") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body["id"], result: { ok: true } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(null, { status: 202 });
    };

    const lines = [
      "   ",
      "{not valid json",
      "42",
      JSON.stringify({ jsonrpc: "2.0", id: 10, method: "fail/http_jsonrpc" }),
      JSON.stringify({ jsonrpc: "2.0", id: 0, method: "fail/http_plain" }),
      JSON.stringify({ jsonrpc: "2.0", id: 12, method: "fail/network" }),
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/broken" }),
      JSON.stringify({ jsonrpc: "2.0", id: 13, method: "ok/after_errors" }),
    ];

    await runMcpProxy({
      apiKey: secret,
      endpoint: "https://api.dos.ai/mcp/law",
      input: Readable.from([`${lines.join("\n")}\n`]),
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
      fetch: mockFetch,
    });

    // Only errors for malformed lines + requests with id + final success (notification error goes only to stderr)
    assert.equal(out.length, 6);
    const parsed = out.map((l) => JSON.parse(l) as Record<string, unknown>);

    // 1. Parse error
    assert.equal(parsed[0]!["id"], null);
    assert.equal((parsed[0]!["error"] as Record<string, unknown>)["code"], -32700);

    // 2. Non-object Invalid Request
    assert.equal(parsed[1]!["id"], null);
    assert.equal((parsed[1]!["error"] as Record<string, unknown>)["code"], -32600);

    // 3. Upstream HTTP 401 JSON-RPC error with redacted secret
    assert.equal(parsed[2]!["id"], 10);
    const err3 = parsed[2]!["error"] as Record<string, unknown>;
    assert.equal(err3["code"], -32001);
    assert.equal(String(err3["message"]).includes("[REDACTED]"), true);

    // 4. Upstream HTTP 502 plain text error on id: 0
    assert.equal(parsed[3]!["id"], 0);
    assert.equal((parsed[3]!["error"] as Record<string, unknown>)["code"], -32603);

    // 5. Upstream network throw error
    assert.equal(parsed[4]!["id"], 12);
    assert.equal((parsed[4]!["error"] as Record<string, unknown>)["code"], -32603);

    // 6. Proxy kept running and served subsequent request
    assert.equal(parsed[5]!["id"], 13);
    assert.deepEqual(parsed[5]!["result"], { ok: true });

    // Secret must NEVER appear anywhere in stdout or stderr
    assert.equal(out.join("\n").includes(secret), false);
    assert.equal(err.join("\n").includes(secret), false);
    assert.ok(err.some((line) => line.includes("Upstream HTTP 500")));
  });

  it("spawns compiled CLI over real stdin/stdout pipes and exits 0 cleanly on EOF", async () => {
    const secret = "dos_sk_mock_spawn_key_05";
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) {
        chunks.push(Buffer.from(c));
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<
        string,
        unknown
      >;
      if (body["method"] === "initialize") {
        res.writeHead(200, {
          "content-type": "application/json",
          "mcp-session-id": "sess-spawn-1",
        });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body["id"],
            result: { protocolVersion: MCP_PROTOCOL_VERSION },
          })
        );
        return;
      }
      if (body["method"] === "notifications/initialized") {
        res.writeHead(202);
        res.end();
        return;
      }
      assert.equal(req.headers["mcp-session-id"], "sess-spawn-1");
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({ jsonrpc: "2.0", id: body["id"], result: { pong: true } })
      );
    });

    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");

    try {
      const cliEntry = fileURLToPath(new URL("../src/cli.js", import.meta.url));
      const child = spawn(
        process.execPath,
        [cliEntry, "mcp-proxy", "--endpoint", `http://127.0.0.1:${addr.port}/mcp`],
        {
          env: { ...process.env, DOS_API_KEY: secret },
          stdio: ["pipe", "pipe", "pipe"],
        }
      );

      let stdoutText = "";
      let stderrText = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (d: string) => {
        stdoutText += d;
      });
      child.stderr.on("data", (d: string) => {
        stderrText += d;
      });

      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" })}\n`
      );
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`
      );
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" })}\n`
      );
      child.stdin.end();

      const exitCode = await new Promise<number | null>((resolve, reject) => {
        child.on("error", reject);
        child.on("close", resolve);
      });

      assert.equal(exitCode, 0);
      assert.equal(stderrText, "");
      const outLines = stdoutText.trim().split("\n");
      assert.equal(outLines.length, 2);
      assert.equal(JSON.parse(outLines[0]!)["id"], 1);
      assert.deepEqual(JSON.parse(outLines[1]!)["result"], { pong: true });
      assert.equal(stdoutText.includes(secret), false);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
