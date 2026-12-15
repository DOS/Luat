import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { runCli, type CliIo } from "../src/cli.js";
import { runDoctor, type DoctorReport } from "../src/doctor.js";
import { MCP_PROTOCOL_VERSION } from "../src/mcp.js";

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

function getCheck(report: DoctorReport, name: string) {
  const found = report.checks.find((c) => c.name === name);
  assert.ok(found, `Expected check "${name}" in report`);
  return found;
}

const OPENAPI_PAYLOAD = {
  openapi: "3.1.0",
  info: { title: "DOS Legal Core API", version: "1.0.0" },
  paths: { "/search": {}, "/effectiveness": {}, "/feedback": {} },
};

function createHealthyMockFetch(options?: {
  portalStatus?: number;
  capturedQueries?: string[];
}): typeof globalThis.fetch {
  const portalStatus = options?.portalStatus ?? 200;
  return async (input, init) => {
    const url = String(input);
    if (url.endsWith("/openapi.json")) {
      return new Response(JSON.stringify(OPENAPI_PAYLOAD), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.endsWith("/search")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
      if (options?.capturedQueries && body.query) {
        options.capturedQueries.push(body.query);
      }
      return new Response(
        JSON.stringify({
          query_as_of_date: "2026-12-12",
          answer_mode: "knowledge",
          confidence: "high",
          evidence: [{ node_uri: "vn/nd/2020/123-nd-cp/art-10" }],
          wiki_context: [],
          warnings: [],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (url.endsWith("/mcp/law") || url.endsWith("/mcp")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      if (body["method"] === "initialize") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body["id"],
            result: {
              protocolVersion: MCP_PROTOCOL_VERSION,
              serverInfo: { name: "dos-law-mock", version: "1.0.0" },
            },
          }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "mcp-session-id": "mock-doctor-sess",
            },
          }
        );
      }
      if (body["method"] === "notifications/initialized") {
        return new Response(null, { status: 202 });
      }
      if (body["method"] === "ping") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body["id"], result: {} }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: body["id"],
          result: {
            tools: [{ name: "search_laws" }, { name: "check_effectiveness" }],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (url.startsWith("https://beta.luat.app") || url.startsWith("https://luat.app")) {
      return new Response("<html>ok</html>", { status: portalStatus });
    }
    return new Response("Not Found", { status: 404 });
  };
}

describe("dos-law-check doctor", () => {
  it("lists doctor in CLI --help and runs full pass with portal check and secret redaction", async () => {
    const helpCap = createCaptureIo();
    assert.equal(await runCli(["--help"], helpCap.io), 0);
    assert.ok(helpCap.out.join("\n").includes("dos-law-check doctor"));

    const apiKey = "dos_sk_doctor_full_pass_secret_123456";
    const webhookSecret = "whsec_doctor_full_pass_secret_123456";
    const capturedQueries: string[] = [];

    const cap = createCaptureIo(
      {
        CUSTOM_DOS_KEY: apiKey,
        CUSTOM_WH_SECRET: webhookSecret,
      },
      {
        fetch: createHealthyMockFetch({ portalStatus: 200, capturedQueries }),
      }
    );

    const code = await runCli(
      [
        "doctor",
        "--base-url",
        "https://api.dos.ai/v1/law",
        "--mcp-endpoint",
        "https://api.dos.ai/mcp/law",
        "--portal-url",
        "https://beta.luat.app",
        "--api-key-env",
        "CUSTOM_DOS_KEY",
        "--secret-env",
        "CUSTOM_WH_SECRET",
        "--query",
        "thuế giá trị gia tăng",
      ],
      cap.io
    );
    assert.equal(code, 0);
    assert.equal(cap.err.length, 0);

    const report = JSON.parse(cap.out[0]!) as DoctorReport;
    assert.equal(report.ok, true);
    assert.equal(report.checks.length, 7);
    assert.deepEqual(report.summary, { pass: 7, skip: 0, warn: 0, fail: 0 });

    assert.equal(getCheck(report, "node_runtime").status, "pass");
    assert.equal(getCheck(report, "api_key_env").status, "pass");
    assert.equal(getCheck(report, "webhook_secret_env").status, "pass");
    assert.equal(getCheck(report, "rest_openapi").details?.["pathCount"], 3);
    assert.equal(getCheck(report, "rest_openapi").details?.["title"], "DOS Legal Core API");
    assert.equal(getCheck(report, "rest_search").status, "pass");
    assert.equal(getCheck(report, "rest_search").details?.["evidenceCount"], 1);
    assert.deepEqual(capturedQueries, ["thuế giá trị gia tăng"]);
    assert.equal(
      getCheck(report, "mcp_handshake").details?.["protocolVersion"],
      MCP_PROTOCOL_VERSION
    );
    assert.equal(getCheck(report, "mcp_handshake").details?.["toolCount"], 2);
    assert.equal(getCheck(report, "portal_reachability").status, "pass");
    assert.equal(getCheck(report, "portal_reachability").details?.["status"], 200);

    const combinedOutput = `${cap.out.join("\n")}\n${cap.err.join("\n")}`;
    assert.equal(combinedOutput.includes(apiKey), false);
    assert.equal(combinedOutput.includes(webhookSecret), false);
  });

  it("supports anonymous skip mode when no env keys or portal URL are provided", async () => {
    const cap = createCaptureIo({}, { fetch: createHealthyMockFetch() });
    const code = await runCli(["doctor"], cap.io);
    assert.equal(code, 0);
    assert.equal(cap.err.length, 0);

    const report = JSON.parse(cap.out[0]!) as DoctorReport;
    assert.equal(report.ok, true);
    assert.equal(report.baseUrl, "https://api.dos.ai/v1/law");
    assert.equal(report.mcpEndpoint, "https://api.dos.ai/mcp/law");
    assert.equal(getCheck(report, "node_runtime").status, "pass");
    assert.equal(getCheck(report, "rest_openapi").status, "pass");
    assert.equal(getCheck(report, "api_key_env").status, "skip");
    assert.equal(getCheck(report, "webhook_secret_env").status, "skip");
    assert.equal(getCheck(report, "rest_search").status, "skip");
    assert.equal(getCheck(report, "mcp_handshake").status, "skip");
    assert.equal(getCheck(report, "portal_reachability").status, "skip");
    assert.deepEqual(report.summary, { pass: 2, skip: 5, warn: 0, fail: 0 });
  });

  it("supports --check-portal default URL and treats 3xx portal responses as pass", async () => {
    const cap = createCaptureIo(
      {},
      { fetch: createHealthyMockFetch({ portalStatus: 302 }) }
    );
    const code = await runCli(["doctor", "--check-portal"], cap.io);
    assert.equal(code, 0);

    const report = JSON.parse(cap.out[0]!) as DoctorReport;
    assert.equal(report.portalUrl, "https://beta.luat.app");
    const portal = getCheck(report, "portal_reachability");
    assert.equal(portal.status, "pass");
    assert.equal(portal.details?.["status"], 302);
  });

  it("fails on short webhook secret, blank API key, or Node < 20, and warns on non-dos_sk_ key", async () => {
    // 1. Short webhook secret (< 16 chars)
    const shortSecret = "whsec_too_short";
    const shortCap = createCaptureIo(
      { DOS_LEGAL_WEBHOOK_SECRET: shortSecret },
      { fetch: createHealthyMockFetch() }
    );
    assert.equal(await runCli(["doctor"], shortCap.io), 1);
    const shortReport = JSON.parse(shortCap.out[0]!) as DoctorReport;
    assert.equal(shortReport.ok, false);
    assert.equal(getCheck(shortReport, "webhook_secret_env").status, "fail");
    assert.equal(shortCap.out.join("\n").includes(shortSecret), false);

    // 2. Blank API key
    const blankCap = createCaptureIo(
      { DOS_API_KEY: "   " },
      { fetch: createHealthyMockFetch() }
    );
    assert.equal(await runCli(["doctor"], blankCap.io), 1);
    const blankReport = JSON.parse(blankCap.out[0]!) as DoctorReport;
    assert.equal(blankReport.ok, false);
    assert.equal(getCheck(blankReport, "api_key_env").status, "fail");
    assert.equal(getCheck(blankReport, "rest_search").status, "skip");
    assert.equal(getCheck(blankReport, "mcp_handshake").status, "skip");

    // 3. Non-dos_sk_ key warns without failing overall when REST/MCP succeed
    const nonPrefixKey = "dos_me_jwt_token_value_123456";
    const warnCap = createCaptureIo(
      { DOS_API_KEY: nonPrefixKey },
      { fetch: createHealthyMockFetch() }
    );
    assert.equal(await runCli(["doctor"], warnCap.io), 0);
    const warnReport = JSON.parse(warnCap.out[0]!) as DoctorReport;
    assert.equal(warnReport.ok, true);
    assert.equal(getCheck(warnReport, "api_key_env").status, "warn");
    assert.equal(getCheck(warnReport, "rest_search").status, "pass");
    assert.equal(getCheck(warnReport, "mcp_handshake").status, "pass");
    assert.equal(warnCap.out.join("\n").includes(nonPrefixKey), false);

    // 4. Node.js < 20 fails node_runtime check
    const oldNodeCap = createCaptureIo({}, { fetch: createHealthyMockFetch() });
    assert.equal(await runDoctor({ nodeVersion: "v18.20.4" }, oldNodeCap.io), 1);
    const oldNodeReport = JSON.parse(oldNodeCap.out[0]!) as DoctorReport;
    assert.equal(oldNodeReport.ok, false);
    assert.equal(getCheck(oldNodeReport, "node_runtime").status, "fail");
  });

  it("surfaces structured REST 429, MCP 500, and portal 503 failures while redacting echoed secrets", async () => {
    const leakedApiKey = "dos_sk_echoed_secret_in_error_999999";
    const webhookSecret = "whsec_echoed_secret_check_1234567890";

    const failingFetch: typeof globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/openapi.json")) {
        return new Response(JSON.stringify(OPENAPI_PAYLOAD), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.endsWith("/search")) {
        return new Response(
          JSON.stringify({
            error: {
              type: "rate_limit_error",
              code: "rate_limit_exceeded",
              message: `Rate limit exceeded for Bearer ${leakedApiKey} (${leakedApiKey})`,
            },
          }),
          {
            status: 429,
            headers: {
              "content-type": "application/json",
              "retry-after": "60",
              "x-request-id": "req-doc-429",
            },
          }
        );
      }
      if (url.endsWith("/mcp/law") || url.endsWith("/mcp")) {
        return new Response(`Upstream failure for key ${leakedApiKey}`, {
          status: 500,
          headers: { "content-type": "text/plain" },
        });
      }
      return new Response("Service Unavailable", { status: 503 });
    };

    const cap = createCaptureIo(
      {
        DOS_API_KEY: leakedApiKey,
        DOS_LEGAL_WEBHOOK_SECRET: webhookSecret,
      },
      { fetch: failingFetch }
    );

    const code = await runCli(
      ["doctor", "--portal-url", "https://luat.app"],
      cap.io
    );
    assert.equal(code, 1);

    const report = JSON.parse(cap.out[0]!) as DoctorReport;
    assert.equal(report.ok, false);

    const restSearch = getCheck(report, "rest_search");
    assert.equal(restSearch.status, "fail");
    assert.equal(restSearch.details?.["status"], 429);
    assert.equal(restSearch.details?.["code"], "rate_limit_exceeded");
    assert.equal(restSearch.details?.["errorType"], "rate_limit_error");
    assert.equal(restSearch.details?.["retryAfterSeconds"], 60);
    assert.equal(restSearch.details?.["requestId"], "req-doc-429");
    assert.ok(restSearch.message.includes("[REDACTED]"));

    const mcp = getCheck(report, "mcp_handshake");
    assert.equal(mcp.status, "fail");
    assert.equal(mcp.details?.["status"], 500);
    assert.ok(mcp.message.includes("[REDACTED]"));

    const portal = getCheck(report, "portal_reachability");
    assert.equal(portal.status, "fail");
    assert.equal(portal.details?.["status"], 503);

    const combinedOutput = `${cap.out.join("\n")}\n${cap.err.join("\n")}`;
    assert.equal(combinedOutput.includes(leakedApiKey), false);
    assert.equal(combinedOutput.includes(webhookSecret), false);

    // Also verifies JSON-RPC error envelope on MCP 429
    const mcpRpc429Cap = createCaptureIo(
      { DOS_API_KEY: leakedApiKey },
      {
        fetch: async (input) => {
          const url = String(input);
          if (url.endsWith("/openapi.json")) {
            return new Response(JSON.stringify(OPENAPI_PAYLOAD), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.endsWith("/search")) {
            return new Response(
              JSON.stringify({
                query_as_of_date: "2026-12-12",
                answer_mode: "knowledge",
                confidence: "high",
                evidence: [],
                wiki_context: [],
                warnings: [],
              }),
              { status: 200, headers: { "content-type": "application/json" } }
            );
          }
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              error: {
                code: -32029,
                message: `Rate limit exceeded for ${leakedApiKey}`,
              },
            }),
            { status: 429, headers: { "content-type": "application/json" } }
          );
        },
      }
    );
    assert.equal(await runCli(["doctor"], mcpRpc429Cap.io), 1);
    const mcpRpcReport = JSON.parse(mcpRpc429Cap.out[0]!) as DoctorReport;
    const mcpRpcCheck = getCheck(mcpRpcReport, "mcp_handshake");
    assert.equal(mcpRpcCheck.status, "fail");
    assert.equal(mcpRpcCheck.details?.["code"], -32029);
    assert.equal(mcpRpc429Cap.out.join("\n").includes(leakedApiKey), false);
  });

  it("rejects cleartext non-loopback URLs on --base-url, --mcp-endpoint, and --portal-url", async () => {
    const urls = [
      ["--base-url", "http://api.dos.ai/v1/law"],
      ["--mcp-endpoint", "http://api.dos.ai/mcp/law"],
      ["--portal-url", "http://beta.luat.app"],
      ["--portal-url", "ftp://beta.luat.app"],
    ];

    for (const args of urls) {
      const cap = createCaptureIo();
      const code = await runCli(["doctor", ...args], cap.io);
      assert.equal(code, 1, `Expected exit 1 for ${args.join(" ")}`);
      assert.equal(cap.out.length, 0);
      assert.ok(cap.err.join("\n").includes("must use https:// or local loopback"));
    }

    // Also validates directly via runDoctor
    const directCap = createCaptureIo();
    assert.equal(
      await runDoctor({ portalUrl: "http://example.com" }, directCap.io),
      1
    );
    assert.ok(directCap.err.join("\n").includes("--portal-url"));
  });

  it("rejects invalid CLI flags and runs cleanly against a loopback HTTP server", async () => {
    const invalidCases = [
      ["doctor", "--unknown-flag"],
      ["doctor", "unexpected-positional"],
      ["doctor", "--portal-url"],
      ["doctor", "--check-portal=yes"],
      ["doctor", "--api-key-env", ""],
    ];
    for (const args of invalidCases) {
      const cap = createCaptureIo();
      assert.equal(await runCli(args, cap.io), 1, `Expected exit 1 for ${args.join(" ")}`);
      assert.ok(cap.err.length > 0);
    }

    const apiKey = "dos_sk_loopback_doctor_test_key";
    const secret = "whsec_loopback_doctor_test_secret";

    const server = createServer(async (req, res) => {
      if (req.method === "GET" && req.url === "/openapi.json") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(OPENAPI_PAYLOAD));
        return;
      }
      if (req.method === "POST" && req.url === "/search") {
        if (req.headers["authorization"] !== `Bearer ${apiKey}`) {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { code: "unauthorized" } }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            query_as_of_date: "2026-12-12",
            answer_mode: "knowledge",
            confidence: "high",
            evidence: [{ node_uri: "vn/nd/2020/123-nd-cp/art-10" }],
            wiki_context: [],
            warnings: [],
          })
        );
        return;
      }
      if (req.method === "POST" && req.url === "/mcp") {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk));
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<
          string,
          unknown
        >;
        if (body["method"] === "notifications/initialized") {
          res.writeHead(202);
          res.end();
          return;
        }
        if (body["method"] === "initialize") {
          res.writeHead(200, {
            "content-type": "application/json",
            "mcp-session-id": "loopback-sess",
          });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body["id"],
              result: {
                protocolVersion: MCP_PROTOCOL_VERSION,
                serverInfo: { name: "loopback" },
              },
            })
          );
          return;
        }
        if (body["method"] === "ping") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: body["id"], result: {} }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body["id"],
            result: { tools: [{ name: "search_laws" }] },
          })
        );
        return;
      }
      if (req.method === "GET" && req.url === "/portal") {
        res.writeHead(302, { location: "/missing-if-followed" });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolveListen) =>
      server.listen(0, "127.0.0.1", () => resolveListen())
    );
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");

    try {
      const base = `http://127.0.0.1:${addr.port}`;
      const cap = createCaptureIo({
        DOS_API_KEY: apiKey,
        DOS_LEGAL_WEBHOOK_SECRET: secret,
      });
      const code = await runCli(
        [
          "doctor",
          "--base-url",
          base,
          "--mcp-endpoint",
          `${base}/mcp`,
          "--portal-url",
          `${base}/portal`,
        ],
        cap.io
      );
      assert.equal(code, 0);
      const report = JSON.parse(cap.out[0]!) as DoctorReport;
      assert.equal(report.ok, true);
      assert.equal(getCheck(report, "portal_reachability").details?.["status"], 302);
      assert.equal(cap.out.join("\n").includes(apiKey), false);
      assert.equal(cap.out.join("\n").includes(secret), false);
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }
  });
});
