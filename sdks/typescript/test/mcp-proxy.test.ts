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
      const byId = new Map<unknown, Record<string, unknown>>();
      const notifications: Array<Record<string, unknown>> = [];
      for (const msg of parsedOut) {
        if ("id" in msg) {
          byId.set(msg["id"], msg);
        } else {
          notifications.push(msg);
        }
      }
      assert.equal(parsedOut[0]!["id"], 1);
      assert.equal(
        (byId.get(1)!["result"] as Record<string, unknown>)["protocolVersion"],
        MCP_PROTOCOL_VERSION
      );
      assert.equal(notifications.length, 1);
      assert.equal(notifications[0]!["method"], "notifications/progress");
      assert.ok(byId.has(2));
      assert.equal(
        (
          (byId.get(0)!["result"] as Record<string, unknown>)["content"] as Array<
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
    const nullErrors = parsed.filter((m) => m["id"] === null);
    const byId = new Map<unknown, Record<string, unknown>>(
      parsed.filter((m) => m["id"] !== null).map((m) => [m["id"], m])
    );

    // 1. Parse error & 2. Non-object Invalid Request
    assert.equal(nullErrors.length, 2);
    assert.deepEqual(
      nullErrors
        .map((m) => Number((m["error"] as Record<string, unknown>)["code"]))
        .sort((a, b) => a - b),
      [-32700, -32600]
    );

    // 3. Upstream HTTP 401 JSON-RPC error with redacted secret
    const err3 = byId.get(10)!["error"] as Record<string, unknown>;
    assert.equal(err3["code"], -32001);
    assert.equal(String(err3["message"]).includes("[REDACTED]"), true);

    // 4. Upstream HTTP 502 plain text error on id: 0
    assert.equal((byId.get(0)!["error"] as Record<string, unknown>)["code"], -32603);

    // 5. Upstream network throw error
    assert.equal((byId.get(12)!["error"] as Record<string, unknown>)["code"], -32603);

    // 6. Proxy kept running and served subsequent request
    assert.deepEqual(byId.get(13)!["result"], { ok: true });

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

  it("dispatches ping and notifications/cancelled concurrently while a slow tool call is stalled", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const input = new PassThrough();
    const events: string[] = [];

    let releaseSlow!: () => void;
    const slowGate = new Promise<void>((resolve) => {
      releaseSlow = resolve;
    });
    let slowStarted!: () => void;
    const slowStartedPromise = new Promise<void>((resolve) => {
      slowStarted = resolve;
    });
    let sawCancelledBeforeSlowFinished = false;
    let sawPongBeforeSlowFinished = false;
    let slowFinished = false;

    const mockFetch: typeof globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const method = String(body["method"]);
      if (method === "tools/call") {
        events.push("slow:start");
        slowStarted();
        await slowGate;
        slowFinished = true;
        events.push("slow:end");
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body["id"],
            result: { ok: true, slow: true },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (method === "notifications/cancelled") {
        sawCancelledBeforeSlowFinished = !slowFinished;
        events.push("cancelled:received");
        return new Response(null, { status: 202 });
      }
      if (method === "ping") {
        events.push("ping:received");
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body["id"],
            result: { pong: true },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(null, { status: 202 });
    };

    const proxyPromise = runMcpProxy({
      apiKey: "dos_sk_mock_concurrency_06",
      endpoint: "https://api.dos.ai/mcp/law",
      input,
      stdout: (line) => {
        out.push(line);
        const msg = JSON.parse(line) as Record<string, unknown>;
        if (msg["id"] === 2 && !slowFinished) {
          sawPongBeforeSlowFinished = true;
          releaseSlow();
        }
      },
      stderr: (line) => err.push(line),
      fetch: mockFetch,
    });

    input.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "search_laws", arguments: { query: "slow" } },
      })}\n`
    );
    await slowStartedPromise;

    input.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/cancelled",
        params: { requestId: 1, reason: "user aborted" },
      })}\n`
    );
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" })}\n`);
    input.end();

    await proxyPromise;

    assert.equal(err.length, 0);
    assert.equal(sawCancelledBeforeSlowFinished, true);
    assert.equal(sawPongBeforeSlowFinished, true);
    assert.equal(out.length, 2);
    assert.equal(JSON.parse(out[0]!)["id"], 2);
    assert.equal(JSON.parse(out[1]!)["id"], 1);
    assert.ok(events.indexOf("cancelled:received") < events.indexOf("slow:end"));
    assert.ok(events.indexOf("ping:received") < events.indexOf("slow:end"));
  });

  it("clears session on HTTP 404, ignores stale Mcp-Session-Id from older in-flight responses, and sends next initialize without session header", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const input = new PassThrough();
    const seenSessionHeaders: Array<{
      id: unknown;
      method: string;
      sessionId: string | undefined;
    }> = [];

    let releaseStale!: () => void;
    const staleGate = new Promise<void>((resolve) => {
      releaseStale = resolve;
    });
    let staleStarted!: () => void;
    const staleStartedPromise = new Promise<void>((resolve) => {
      staleStarted = resolve;
    });
    let releaseStale404!: () => void;
    const stale404Gate = new Promise<void>((resolve) => {
      releaseStale404 = resolve;
    });
    let stale404Started!: () => void;
    const stale404StartedPromise = new Promise<void>((resolve) => {
      stale404Started = resolve;
    });
    let initCount = 0;

    const mockFetch: typeof globalThis.fetch = async (_url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const method = String(body["method"]);
      const sentSession = headers["Mcp-Session-Id"];
      seenSessionHeaders.push({ id: body["id"], method, sessionId: sentSession });

      if (method === "initialize") {
        initCount += 1;
        const nextSession = initCount === 1 ? "sess-old" : "sess-new";
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body["id"],
            result: { protocolVersion: MCP_PROTOCOL_VERSION, session: nextSession },
          }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "mcp-session-id": nextSession,
            },
          }
        );
      }

      if (body["id"] === 2) {
        staleStarted();
        await staleGate;
        // Stale response tries to send back dead session id after 404 reset
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 2, result: { stale: true } }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "mcp-session-id": "sess-old",
            },
          }
        );
      }

      if (body["id"] === 3) {
        return new Response("session expired", {
          status: 404,
          headers: { "mcp-session-id": "sess-old" },
        });
      }

      if (body["id"] === 6) {
        stale404Started();
        await stale404Gate;
        return new Response("late 404 from old session", { status: 404 });
      }

      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: body["id"], result: { ok: true } }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const waitForOut = async (expectedCount: number): Promise<void> => {
      while (out.length < expectedCount) {
        await new Promise((r) => setTimeout(r, 5));
      }
    };

    const proxyPromise = runMcpProxy({
      apiKey: "dos_sk_mock_session_404_07",
      endpoint: "https://api.dos.ai/mcp/law",
      input,
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
      fetch: mockFetch,
    });

    // 1. Initial handshake stores sess-old
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" })}\n`);
    await waitForOut(1);

    // 2. Start slow in-flight request carrying sess-old + another slow one that will 404 late
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: {} })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 6, method: "tools/call", params: {} })}\n`);
    await Promise.all([staleStartedPromise, stale404StartedPromise]);

    // 3. Trigger HTTP 404 on id:3 -> must drop sess-old
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "ping" })}\n`);
    await waitForOut(2);

    // 4. Release stale id:2 response returning old sess-old -> must NOT restore it
    releaseStale();
    await waitForOut(3);

    // 5. Ping after 404 + stale response must carry NO Mcp-Session-Id
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 4, method: "ping" })}\n`);
    await waitForOut(4);

    // 6. Re-initialize must send NO Mcp-Session-Id and acquire sess-new
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 5, method: "initialize" })}\n`);
    await waitForOut(5);

    // 7. Late 404 from old session (id:6) must NOT clear sess-new
    releaseStale404();
    await waitForOut(6);

    // 8. Subsequent ping must still carry sess-new
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 7, method: "ping" })}\n`);
    input.end();

    await proxyPromise;

    const byReqId = new Map(seenSessionHeaders.map((r) => [r.id, r]));
    assert.equal(byReqId.get(1)?.sessionId, undefined);
    assert.equal(byReqId.get(2)?.sessionId, "sess-old");
    assert.equal(byReqId.get(3)?.sessionId, "sess-old");
    assert.equal(byReqId.get(4)?.sessionId, undefined);
    assert.equal(byReqId.get(5)?.sessionId, undefined);
    assert.equal(byReqId.get(7)?.sessionId, "sess-new");
  });

  it("enforces maxConcurrency, avoids initialize deadlock, and waits for in-flight requests at EOF", async () => {
    const out: string[] = [];
    const input = new PassThrough();
    let inFlight = 0;
    let maxObserved = 0;
    const resolvers: Array<() => void> = [];

    const mockFetch: typeof globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (body["method"] === "initialize") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body["id"], result: { init: true } }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "mcp-session-id": "sess-after-full",
            },
          }
        );
      }
      inFlight += 1;
      maxObserved = Math.max(maxObserved, inFlight);
      await new Promise<void>((resolve) => {
        resolvers.push(resolve);
      });
      inFlight -= 1;
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: body["id"], result: { ok: true } }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const proxyPromise = runMcpProxy({
      apiKey: "dos_sk_mock_bound_08",
      endpoint: "https://api.dos.ai/mcp/law",
      maxConcurrency: 2,
      input,
      stdout: (line) => out.push(line),
      stderr: () => {},
      fetch: mockFetch,
    });

    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "ping" })}\n`);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(maxObserved, 2);

    // Release first batch before EOF, then send initialize and close stdin while last request is still pending
    while (resolvers.length < 2) {
      await new Promise((r) => setTimeout(r, 5));
    }
    resolvers.shift()!();
    resolvers.shift()!();
    while (resolvers.length < 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 4, method: "initialize" })}\n`);
    input.end();

    // Wait briefly to prove proxy has NOT exited while id:3 is still in flight
    let finished = false;
    void proxyPromise.then(() => {
      finished = true;
    });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(finished, false);

    // Releasing the last in-flight request lets proxy flush and exit cleanly
    resolvers.shift()!();
    await proxyPromise;
    assert.equal(finished, true);
    assert.equal(out.length, 4);
    assert.equal(maxObserved, 2);

    await assert.rejects(() =>
      runMcpProxy({
        apiKey: "dos_sk_mock_bound_08",
        maxConcurrency: 0,
        input: Readable.from([]),
      })
    );
  });

  it("serializes notifications/initialized before subsequent requests", async () => {
    const out: string[] = [];
    const events: string[] = [];
    let initializedFinished = false;

    const mockFetch: typeof globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const method = String(body["method"]);
      if (method === "initialize") {
        events.push("initialize:end");
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body["id"], result: { ok: true } }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "mcp-session-id": "sess-order-1",
            },
          }
        );
      }
      if (method === "notifications/initialized") {
        events.push("initialized:start");
        await new Promise((r) => setTimeout(r, 40));
        initializedFinished = true;
        events.push("initialized:end");
        return new Response(null, { status: 202 });
      }
      if (method === "tools/list") {
        events.push(
          initializedFinished ? "tools/list:after" : "tools/list:before"
        );
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body["id"], result: { tools: [] } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(null, { status: 202 });
    };

    await runMcpProxy({
      apiKey: "dos_sk_mock_init_order_09",
      endpoint: "https://api.dos.ai/mcp/law",
      input: Readable.from([
        `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" })}\n`,
        `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
        `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`,
      ]),
      stdout: (line) => out.push(line),
      stderr: () => {},
      fetch: mockFetch,
    });

    assert.equal(out.length, 2);
    assert.deepEqual(events, [
      "initialize:end",
      "initialized:start",
      "initialized:end",
      "tools/list:after",
    ]);
  });

  it("forwards notifications/cancelled and initialize immediately even when all ordinary slots are saturated with queued requests", async () => {
    const out: string[] = [];
    const input = new PassThrough();
    const slowReleases: Array<() => void> = [];
    let slowStartedCount = 0;
    let sawCancelWhileSaturated = false;
    let sawInitWhileSaturated = false;
    const seenSessions = new Map<unknown, string | undefined>();
    let releaseAllSlow = false;

    const waitFor = async (cond: () => boolean): Promise<void> => {
      const deadline = Date.now() + 2000;
      while (!cond() && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 5));
      }
      assert.equal(cond(), true);
    };

    const mockFetch: typeof globalThis.fetch = async (_url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const method = String(body["method"]);
      seenSessions.set(body["id"], headers["Mcp-Session-Id"]);

      if (method === "initialize") {
        if (body["id"] === 10) {
          sawInitWhileSaturated = !releaseAllSlow;
          return new Response(
            JSON.stringify({ jsonrpc: "2.0", id: 10, result: { reinit: true } }),
            {
              status: 200,
              headers: {
                "content-type": "application/json",
                "mcp-session-id": "sess-fresh",
              },
            }
          );
        }
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body["id"], result: { init: true } }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "mcp-session-id": "sess-initial",
            },
          }
        );
      }

      if (method === "notifications/cancelled") {
        sawCancelWhileSaturated = !releaseAllSlow;
        return new Response(null, { status: 202 });
      }

      if (method === "tools/call") {
        slowStartedCount += 1;
        await new Promise<void>((resolve) => {
          slowReleases.push(resolve);
        });
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body["id"], result: { done: true } }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "mcp-session-id": "sess-initial",
            },
          }
        );
      }

      // Queued ping id:3
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: body["id"], result: { pong: true } }),
        {
          status: 200,
          headers: {
            "content-type": "application/json",
            "mcp-session-id": "sess-initial",
          },
        }
      );
    };

    const proxyPromise = runMcpProxy({
      apiKey: "dos_sk_mock_saturated_10",
      endpoint: "https://api.dos.ai/mcp/law",
      maxConcurrency: 2,
      input,
      stdout: (line) => out.push(line),
      stderr: () => {},
      fetch: mockFetch,
    });

    // Establish initial session
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize" })}\n`);
    await waitFor(() => out.length === 1);

    // Saturate both ordinary slots and queue a 3rd ordinary request (id:3)
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {} })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: {} })}\n`);
    await waitFor(() => slowStartedCount === 2);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "ping" })}\n`);

    // Cancel and re-initialize must NOT block behind the queued ping or stalled tool calls
    input.write(
      `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } })}\n`
    );
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 10, method: "initialize" })}\n`);
    await waitFor(() => sawCancelWhileSaturated && sawInitWhileSaturated && out.length === 2);

    // Release stalled calls; queued id:3 runs with its captured old session and must NOT overwrite sess-fresh
    releaseAllSlow = true;
    for (const rel of slowReleases) {
      rel();
    }
    await waitFor(() => out.length === 5);

    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 11, method: "ping" })}\n`);
    input.end();
    await proxyPromise;

    assert.equal(sawCancelWhileSaturated, true);
    assert.equal(sawInitWhileSaturated, true);
    assert.equal(seenSessions.get(3), "sess-initial");
    assert.equal(seenSessions.get(10), undefined);
    assert.equal(seenSessions.get(11), "sess-fresh");
  });

  it("drops a queued request on notifications/cancelled without forwarding either to upstream", async () => {
    const out: string[] = [];
    const input = new PassThrough();
    const slowReleases: Array<() => void> = [];
    let slowStartedCount = 0;
    const seenMethods: Array<{ method: string; id: unknown; requestId?: unknown }> = [];
    let sawSentinelCancel = false;

    const waitFor = async (cond: () => boolean): Promise<void> => {
      const deadline = Date.now() + 2000;
      while (!cond() && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 5));
      }
      assert.equal(cond(), true);
    };

    const mockFetch: typeof globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const method = String(body["method"]);
      const params = body["params"] as Record<string, unknown> | undefined;
      seenMethods.push({
        method,
        id: body["id"],
        requestId: params?.["requestId"],
      });

      if (method === "notifications/cancelled") {
        if (params?.["requestId"] === 1) {
          sawSentinelCancel = true;
        }
        return new Response(null, { status: 202 });
      }

      if (method === "tools/call" && (body["id"] === 1 || body["id"] === 2)) {
        slowStartedCount += 1;
        await new Promise<void>((resolve) => {
          slowReleases.push(resolve);
        });
      }
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: body["id"], result: { ok: true } }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const proxyPromise = runMcpProxy({
      apiKey: "dos_sk_mock_cancel_queue_11",
      endpoint: "https://api.dos.ai/mcp/law",
      maxConcurrency: 2,
      input,
      stdout: (line) => out.push(line),
      stderr: () => {},
      fetch: mockFetch,
    });

    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {} })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: {} })}\n`);
    await waitFor(() => slowStartedCount === 2);

    // id:3 sits in local pendingQueue; cancel it before either slot frees
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "subscribe_changes" } })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 3 } })}\n`);

    // Also queue id:4 to prove other queued requests still run normally
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 4, method: "ping" })}\n`);
    // Sentinel cancel for active id:1 proves the proxy has already processed the cancel for id:3
    input.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } })}\n`);
    input.end();

    await waitFor(() => sawSentinelCancel);

    for (const rel of slowReleases) {
      rel();
    }
    await proxyPromise;

    assert.equal(seenMethods.some((m) => m.id === 3), false);
    assert.equal(
      seenMethods.some(
        (m) => m.method === "notifications/cancelled" && m.requestId === 3
      ),
      false
    );
    assert.equal(seenMethods.some((m) => m.id === 4), true);
    assert.equal(out.length, 3);
  });

  it("ignores queued client responses on cancel and rejects queue overflow without blocking cancel", async () => {
    const out: string[] = [];
    const input = new PassThrough();
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstStarted!: () => void;
    const firstStartedPromise = new Promise<void>((resolve) => {
      firstStarted = resolve;
    });
    let sawCancel = false;
    const seen: Array<Record<string, unknown>> = [];

    const waitFor = async (cond: () => boolean): Promise<void> => {
      const deadline = Date.now() + 2000;
      while (!cond() && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 5));
      }
      assert.equal(cond(), true);
    };

    const mockFetch: typeof globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      seen.push(body);
      if (body["method"] === "notifications/cancelled") {
        sawCancel = true;
        return new Response(null, { status: 202 });
      }
      if (body["id"] === 1) {
        firstStarted();
        await firstGate;
      }
      if ("result" in body) {
        return new Response(null, { status: 202 });
      }
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: body["id"], result: { ok: true } }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const proxyPromise = runMcpProxy({
      apiKey: "dos_sk_mock_overflow_12",
      endpoint: "https://api.dos.ai/mcp/law",
      maxConcurrency: 1,
      input,
      stdout: (line) => out.push(line),
      stderr: () => {},
      fetch: mockFetch,
    });

    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {} })}\n`);
    await firstStartedPromise;

    // Queue a client request with id:2 and cancel id:2 (client response with id:2 bypasses queue)
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, result: { fromClient: true } })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 2 } })}\n`);

    // Fill all 16 queue slots (maxPendingQueue = 16 when maxConcurrency = 1)
    for (let id = 100; id < 116; id++) {
      input.write(`${JSON.stringify({ jsonrpc: "2.0", id, method: "ping" })}\n`);
    }
    // Overflow request must be rejected immediately without blocking cancel or client response
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 999, method: "ping" })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { serverCallback: true } })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } })}\n`);
    input.end();

    await waitFor(() => sawCancel);
    releaseFirst();
    await proxyPromise;

    const byId = new Map(
      out.map((line) => {
        const msg = JSON.parse(line) as Record<string, unknown>;
        return [msg["id"], msg];
      })
    );
    assert.equal((byId.get(999)!["error"] as Record<string, unknown>)["code"], -32000);
    assert.equal((byId.get(1)!["result"] as Record<string, unknown>)["ok"], true);
    assert.equal(seen.some((m) => "result" in m && m["id"] === 2), true);
    assert.equal(seen.some((m) => "result" in m && m["id"] === 1), true);
    assert.equal(seen.some((m) => m["method"] === "ping" && m["id"] === 2), false);
  });

  it("does not emit a colliding stdout error when a client response POST fails upstream", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const input = new PassThrough();
    let releaseReq!: () => void;
    const reqGate = new Promise<void>((resolve) => {
      releaseReq = resolve;
    });
    let reqStarted!: () => void;
    const reqStartedPromise = new Promise<void>((resolve) => {
      reqStarted = resolve;
    });

    const mockFetch: typeof globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if ("result" in body) {
        return new Response("server callback error", { status: 500 });
      }
      reqStarted();
      await reqGate;
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: body["id"], result: { real: true } }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const proxyPromise = runMcpProxy({
      apiKey: "dos_sk_mock_resp_err_13",
      endpoint: "https://api.dos.ai/mcp/law",
      input,
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
      fetch: mockFetch,
    });

    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {} })}\n`);
    await reqStartedPromise;
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { answer: "yes" } })}\n`);
    input.end();

    // Give the failing client response POST a moment to hit stderr
    while (err.length === 0) {
      await new Promise((r) => setTimeout(r, 5));
    }
    releaseReq();
    await proxyPromise;

    assert.equal(out.length, 1);
    const msg = JSON.parse(out[0]!) as Record<string, unknown>;
    assert.equal(msg["id"], 1);
    assert.deepEqual(msg["result"], { real: true });
    assert.equal(err.some((line) => line.includes("Upstream HTTP 500")), true);
  });

  it("ignores HTTP 200 JSON and SSE error responses returned for a client response POST", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const input = new PassThrough();
    let releaseReq!: () => void;
    const reqGate = new Promise<void>((resolve) => {
      releaseReq = resolve;
    });
    let reqStarted!: () => void;
    const reqStartedPromise = new Promise<void>((resolve) => {
      reqStarted = resolve;
    });
    let respCount = 0;

    const mockFetch: typeof globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if ("result" in body) {
        respCount += 1;
        if (respCount === 1) {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              error: { code: -32601, message: "unsupported" },
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        return new Response(
          'data: {"jsonrpc":"2.0","id":1,"error":{"code":-32601,"message":"sse unsupported"}}\n\n',
          { status: 200, headers: { "content-type": "text/event-stream" } }
        );
      }
      reqStarted();
      await reqGate;
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: body["id"], result: { real: true } }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const proxyPromise = runMcpProxy({
      apiKey: "dos_sk_mock_resp_200_14",
      endpoint: "https://api.dos.ai/mcp/law",
      input,
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
      fetch: mockFetch,
    });

    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {} })}\n`);
    await reqStartedPromise;
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { answer: "json" } })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { answer: "sse" } })}\n`);
    input.end();

    while (err.length < 2) {
      await new Promise((r) => setTimeout(r, 5));
    }
    releaseReq();
    await proxyPromise;

    assert.equal(out.length, 1);
    const msg = JSON.parse(out[0]!) as Record<string, unknown>;
    assert.equal(msg["id"], 1);
    assert.deepEqual(msg["result"], { real: true });
    assert.equal(err.length, 2);
  });

  const runBatchProxy = async (
    incoming: Record<string, unknown>,
    batch: unknown[],
    sse: boolean
  ): Promise<{ out: unknown[]; err: string[] }> => {
    const out: unknown[] = [];
    const err: string[] = [];
    const input = new PassThrough();
    input.end(`${JSON.stringify(incoming)}\n`);
    const raw = JSON.stringify(batch);
    await runMcpProxy({
      apiKey: "dos_sk_mock_batch_20",
      endpoint: "https://api.dos.ai/mcp/law",
      input,
      stdout: (line) => out.push(JSON.parse(line)),
      stderr: (line) => err.push(line),
      fetch: async () =>
        new Response(sse ? `data: ${raw}\n\n` : raw, {
          status: 200,
          headers: { "content-type": sse ? "text/event-stream" : "application/json" },
        }),
    });
    return { out, err };
  };

  it("filters JSON-RPC responses out of batches on the client response lane", async () => {
    const incoming = { jsonrpc: "2.0", id: 1, result: { answer: "ok" } };
    const note = { jsonrpc: "2.0", method: "notifications/message", params: {} };
    const serverRequest = { jsonrpc: "2.0", id: 7, method: "ping" };
    const result = { jsonrpc: "2.0", id: 1, result: { collide: true } };
    const error = {
      jsonrpc: "2.0",
      id: 1,
      error: { code: -32601, message: "bad dos_sk_mock_batch_20" },
    };
    for (const sse of [false, true]) {
      const mixed = await runBatchProxy(
        incoming,
        [result, note, error, serverRequest],
        sse
      );
      assert.deepEqual(mixed.out, [[note, serverRequest]]);
      assert.equal(mixed.err.length, 1);
      assert.match(mixed.err[0]!, /Ignoring upstream JSON-RPC response/);
      assert.doesNotMatch(mixed.err[0]!, /dos_sk_mock_batch_20/);

      const responsesOnly = await runBatchProxy(incoming, [result, error], sse);
      assert.deepEqual(responsesOnly.out, []);
      assert.equal(responsesOnly.err.length, 1);
    }
  });

  it("sanitizes errors inside batches", async () => {
    const incoming = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    const ok = { jsonrpc: "2.0", id: 2, result: { ok: true } };
    const error = {
      jsonrpc: "2.0",
      id: 1,
      error: { code: -32000, message: "denied dos_sk_mock_batch_20" },
    };
    for (const sse of [false, true]) {
      const { out, err } = await runBatchProxy(incoming, [ok, error], sse);
      assert.deepEqual(out, [
        [ok, { ...error, error: { code: -32000, message: "denied [REDACTED]" } }],
      ]);
      assert.deepEqual(err, []);
    }
  });

  it("keeps ingesting initialize when cancel lane is saturated and drops excess cancellations", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const input = new PassThrough();
    const cancelReleases: Array<() => void> = [];
    let cancelsStarted = 0;
    let sawInitWhileCancelsStalled = false;

    const waitFor = async (cond: () => boolean): Promise<void> => {
      const deadline = Date.now() + 2000;
      while (!cond() && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 5));
      }
      assert.equal(cond(), true);
    };

    const mockFetch: typeof globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (body["method"] === "notifications/cancelled") {
        cancelsStarted += 1;
        await new Promise<void>((resolve) => {
          cancelReleases.push(resolve);
        });
        return new Response(null, { status: 202 });
      }
      if (body["method"] === "initialize") {
        sawInitWhileCancelsStalled = cancelReleases.length >= 4;
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body["id"], result: { init: true } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(null, { status: 202 });
    };

    const proxyPromise = runMcpProxy({
      apiKey: "dos_sk_mock_cancel_flood_15",
      endpoint: "https://api.dos.ai/mcp/law",
      maxConcurrency: 1,
      input,
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
      fetch: mockFetch,
    });

    // 4 active + 16 queued + 1 overflow (maxPendingQueue = 16 when maxConcurrency = 1)
    for (let i = 1; i <= 21; i++) {
      input.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          method: "notifications/cancelled",
          params: { requestId: i },
        })}\n`
      );
    }
    await waitFor(() => cancelsStarted === 4);

    // initialize must still be ingested and answered while all 4 control slots stay stalled
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 99, method: "initialize" })}\n`);
    await waitFor(() => out.length === 1);
    input.end();

    // Release active and queued cancellations in waves until drained
    while (cancelReleases.length > 0 || cancelsStarted < 20) {
      while (cancelReleases.length > 0) {
        cancelReleases.shift()!();
      }
      await new Promise((r) => setTimeout(r, 5));
    }
    await proxyPromise;

    assert.equal(sawInitWhileCancelsStalled, true);
    assert.equal(cancelsStarted, 20);
    assert.equal(JSON.parse(out[0]!)["id"], 99);
    assert.equal(err.some((line) => line.includes("Control queue full")), true);
  });

  it("clears queued requests and settles in-flight work when input stream errors", async () => {
    const input = new PassThrough();
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstStarted!: () => void;
    const firstStartedPromise = new Promise<void>((resolve) => {
      firstStarted = resolve;
    });
    const dispatchedIds: unknown[] = [];

    const mockFetch: typeof globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      dispatchedIds.push(body["id"]);
      if (body["id"] === 1) {
        firstStarted();
        await firstGate;
      }
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: body["id"], result: { ok: true } }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    let rejected = false;
    const proxyPromise = runMcpProxy({
      apiKey: "dos_sk_mock_input_err_16",
      endpoint: "https://api.dos.ai/mcp/law",
      maxConcurrency: 1,
      input,
      stdout: () => {},
      stderr: () => {},
      fetch: mockFetch,
    }).catch((err: unknown) => {
      rejected = true;
      return err;
    });

    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })}\n`);
    await firstStartedPromise;
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "ping" })}\n`);
    // Wait a tick so id:2 and id:3 are queued before destroying input
    await new Promise((r) => setTimeout(r, 10));

    input.destroy(new Error("stdin broken"));
    await new Promise((r) => setTimeout(r, 15));
    // Proxy waits for in-flight id:1 to settle before rejecting
    assert.equal(rejected, false);

    releaseFirst();
    const caught = await proxyPromise;
    assert.equal(rejected, true);
    assert.match(String(caught), /stdin broken/);
    assert.deepEqual(dispatchedIds, [1]);
  });
});
