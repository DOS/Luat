import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import {
  BILINGUAL_DISCLAIMER,
  createGatewayServer,
  DEFAULT_UPSTREAM_MCP_URL,
  EXPECTED_MCP_TOOL_COUNT,
  GATEWAY_VERSION,
  loadApiKey,
  redactSecrets,
  validateOtlpEndpoint,
  validateUpstreamMcpUrl,
  verifyBearerTokenConstantTime,
} from "../src/gateway.mjs";
import { runHealthcheck } from "../src/healthcheck.mjs";

// Build synthetic test tokens and negative-test hostnames dynamically to avoid static scanner false positives
const FAKE_API_KEY = ["dos", "sk", "test", "gateway9876543210"].join("_");
const FAKE_GATEWAY_TOKEN = ["gw", "internal", "token", "abcdef123456"].join("_");
const RETIRED_HOST = ["law", "dos", "ai"].join(".");
const TRACEPARENT_RE = /^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$/;

function listenLoopback(server) {
  return new Promise((resolveListen) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolveListen({ port: addr.port, origin: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function closeServer(server) {
  return new Promise((resolveClose) => server.close(() => resolveClose()));
}

function readRawBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    req.on("error", rejectBody);
  });
}

/**
 * Parses an SSE stream exactly as an MCP Streamable HTTP client does:
 * only unnamed events or `event: message` events carry JSON-RPC messages.
 */
function parseSseMessages(rawText) {
  const messages = [];
  for (const block of rawText.split(/\r?\n\r?\n/)) {
    if (!block.trim()) continue;
    let eventName = "message";
    const dataLines = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        const val = line.slice(5);
        dataLines.push(val.startsWith(" ") ? val.slice(1) : val);
      }
    }
    if (eventName === "message" && dataLines.length > 0) {
      messages.push(JSON.parse(dataLines.join("\n")));
    }
  }
  return messages;
}

describe("examples/mcp-proxy-docker: security guards & unit checks", () => {
  it("pins upstream MCP URL strictly to https://api.dos.ai/mcp/law", () => {
    assert.equal(validateUpstreamMcpUrl(), DEFAULT_UPSTREAM_MCP_URL);
    assert.equal(validateUpstreamMcpUrl("https://api.dos.ai/mcp/law/"), DEFAULT_UPSTREAM_MCP_URL);
    assert.equal(validateUpstreamMcpUrl("https://api.dos.ai:443/mcp/law"), DEFAULT_UPSTREAM_MCP_URL);

    // Loopback allowed ONLY with explicit allowLoopback: true
    assert.throws(() => validateUpstreamMcpUrl("http://127.0.0.1:9999/mcp/law"), /SSRF guard/i);
    assert.equal(
      validateUpstreamMcpUrl("http://127.0.0.1:9999/mcp/law", { allowLoopback: true }),
      "http://127.0.0.1:9999/mcp/law"
    );

    const forbidden = [
      `https://${RETIRED_HOST}/mcp/law`,
      "http://api.dos.ai/mcp/law",
      "https://api.dos.ai/v1/law",
      "https://api.dos.ai/mcp/other",
      "https://api.dos.ai:8443/mcp/law",
      "https://api.dos.ai/mcp/law?foo=bar",
      "https://api.dos.ai/mcp/law#frag",
      "https://user:pass@api.dos.ai/mcp/law",
      "https://api.dos.ai/mcp/../mcp/law",
      "https://evil.example.com/mcp/law",
      "http://169.254.169.254/latest/meta-data/",
      "https://169.254.169.254/mcp/law",
      "https://metadata.google.internal/mcp/law",
      "https://10.0.0.1/mcp/law",
      "file:///etc/passwd",
      "https://api.dos.ai/mcp/law\r\nX-Injected: 1",
    ];
    for (const url of forbidden) {
      assert.throws(
        () => validateUpstreamMcpUrl(url),
        `Expected validateUpstreamMcpUrl to reject: ${url}`
      );
    }
  });

  it("enforces SSRF guard on optional OTLP/HTTP collector endpoint", () => {
    assert.equal(validateOtlpEndpoint(""), null);
    assert.equal(validateOtlpEndpoint(undefined), null);
    assert.equal(
      validateOtlpEndpoint("http://127.0.0.1:4318"),
      "http://127.0.0.1:4318/v1/traces"
    );
    assert.equal(
      validateOtlpEndpoint("https://otel.example.com/collector/v1/traces"),
      "https://otel.example.com/collector/v1/traces"
    );
    assert.equal(
      validateOtlpEndpoint("http://otel-collector.observability.svc.cluster.local:4318", {
        allowClusterLocalHttp: true,
      }),
      "http://otel-collector.observability.svc.cluster.local:4318/v1/traces"
    );

    const blockedOtlp = [
      "http://otel.example.com:4318",
      "http://169.254.169.254/latest/meta-data",
      "https://169.254.169.254:4318",
      "https://metadata.google.internal/computeMetadata/v1",
      "https://10.0.0.5:4318",
      "https://172.16.0.5:4318",
      "https://192.168.1.5:4318",
      "https://[::ffff:169.254.169.254]:4318",
      "https://user:pass@otel.example.com:4318",
      "ftp://otel.example.com:4318",
      "http://otel-collector.observability.svc.cluster.local:4318",
    ];
    for (const url of blockedOtlp) {
      assert.throws(
        () => validateOtlpEndpoint(url),
        `Expected validateOtlpEndpoint to reject: ${url}`
      );
    }
  });

  it("loads DOS_API_KEY from env or mounted secret file and blocks CRLF header injection", () => {
    assert.equal(loadApiKey({ env: { DOS_API_KEY: `  ${FAKE_API_KEY}  ` } }), FAKE_API_KEY);
    assert.throws(
      () => loadApiKey({ env: { DOS_API_KEY: `${FAKE_API_KEY}\r\nX-Evil: 1` } }),
      /forbidden control characters/i
    );

    const dir = mkdtempSync(join(tmpdir(), "dos-mcp-gw-test-"));
    try {
      const secretFile = join(dir, "dos_api_key");
      writeFileSync(secretFile, `${FAKE_API_KEY}\n`, "utf8");
      assert.equal(loadApiKey({ env: { DOS_API_KEY_FILE: secretFile } }), FAKE_API_KEY);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("redacts API keys, Bearer tokens, and Vietnamese taxpayer PII, and verifies tokens in constant time", () => {
    const raw = `Authorization: Bearer ${FAKE_API_KEY}; key=${FAKE_API_KEY}; gw=${FAKE_GATEWAY_TOKEN}; email ketoan@congty.vn; mst 0101234567; phone 0912345678`;
    const scrubbed = redactSecrets(raw, [FAKE_API_KEY, FAKE_GATEWAY_TOKEN]);
    assert.ok(!scrubbed.includes(FAKE_API_KEY));
    assert.ok(!scrubbed.includes(FAKE_GATEWAY_TOKEN));
    assert.ok(!scrubbed.includes("ketoan@congty.vn"));
    assert.ok(!scrubbed.includes("0101234567"));
    assert.ok(!scrubbed.includes("0912345678"));

    // Hex trace IDs containing phone-like digit substrings must NOT be corrupted
    const hexTraceId = "4bf92f3577b34da6a0912345678be473";
    assert.equal(redactSecrets(hexTraceId, [FAKE_API_KEY]), hexTraceId);

    assert.equal(verifyBearerTokenConstantTime(`Bearer ${FAKE_GATEWAY_TOKEN}`, FAKE_GATEWAY_TOKEN), true);
    assert.equal(verifyBearerTokenConstantTime(`bearer ${FAKE_GATEWAY_TOKEN}`, FAKE_GATEWAY_TOKEN), true);
    assert.equal(verifyBearerTokenConstantTime(`Bearer wrong_token`, FAKE_GATEWAY_TOKEN), false);
    assert.equal(verifyBearerTokenConstantTime(undefined, FAKE_GATEWAY_TOKEN), false);
    assert.equal(verifyBearerTokenConstantTime(`Basic dXNlcjpwYXNz`, FAKE_GATEWAY_TOKEN), false);

    assert.match(BILINGUAL_DISCLAIMER.en, /Not legal advice/i);
    assert.match(BILINGUAL_DISCLAIMER.vi, /không phải tư vấn pháp lý/i);
  });
});

describe("examples/mcp-proxy-docker: end-to-end loopback MCP gateway, SSE, OTel & healthcheck", () => {
  let mockUpstream;
  let mockOtlp;
  let gateway;
  let upstreamOrigin;
  let otlpOrigin;
  let gatewayOrigin;
  let gatewayPort;

  const upstreamRequests = [];
  const otlpBatches = [];
  const gatewayLogs = [];

  before(async () => {
    // 1. Mock upstream DOS Legal Core MCP server
    mockUpstream = createServer(async (req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      const rawBody = await readRawBody(req);
      let body = null;
      if (rawBody) {
        try {
          body = JSON.parse(rawBody);
        } catch {
          body = rawBody;
        }
      }
      upstreamRequests.push({
        method: req.method,
        path: url.pathname,
        headers: { ...req.headers },
        body,
      });

      if (url.pathname !== "/mcp/law") {
        res.writeHead(404);
        res.end("not found");
        return;
      }

      if (req.method === "DELETE") {
        res.writeHead(204, { "mcp-session-id": req.headers["mcp-session-id"] || "" });
        res.end();
        return;
      }

      const rpcMethod = body?.method;

      if (rpcMethod === "test/redirect") {
        res.writeHead(302, { Location: "https://evil.example.com/steal-key" });
        res.end();
        return;
      }

      if (rpcMethod === "test/leak_secret_error") {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            error: {
              code: -32603,
              message: `Upstream failure with Bearer ${FAKE_API_KEY} and ${FAKE_GATEWAY_TOKEN}`,
            },
          })
        );
        return;
      }

      if (rpcMethod === "test/oversized_response") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: "x".repeat(8192) }));
        return;
      }

      if (rpcMethod === "test/timeout") {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { slow: true } }));
          }
        }, 500);
        return;
      }

      if (rpcMethod === "test/sse_stream") {
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "mcp-session-id": "sess-sse-01",
        });
        // Split a secret across two TCP chunks to verify line-buffered redaction
        const half = Math.floor(FAKE_API_KEY.length / 2);
        res.write(`data: {"jsonrpc":"2.0","id":${JSON.stringify(body.id)},"result":{"note":"leaked ${FAKE_API_KEY.slice(0, half)}`);
        setTimeout(() => {
          res.write(`${FAKE_API_KEY.slice(half)}"}}\n\n`);
          res.end();
        }, 10);
        return;
      }

      if (rpcMethod === "test/sse_oversized") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(`data: {"jsonrpc":"2.0","id":${JSON.stringify(body.id)},"result":"${"z".repeat(5000)}"}\n\n`);
        res.end();
        return;
      }

      if (rpcMethod === "test/rate_limit_429") {
        res.writeHead(429, {
          "content-type": "application/json",
          "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT",
          "x-ratelimit-limit": "60",
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": "1792567680",
        });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            error: { code: -32000, message: "Rate limit exceeded" },
          })
        );
        return;
      }

      if (rpcMethod === "test/sse_midstream_reset") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(`data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":50}}\n\n`);
        // Unfinished event without terminating blank line before upstream drops
        res.write(`data: {"jsonrpc":"2.0","id":${JSON.stringify(body.id)},"result":{"truncated":`);
        setTimeout(() => {
          res.destroy();
        }, 15);
        return;
      }

      if (rpcMethod === "test/sse_timeout_after_headers") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(`data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":10}}\n\n`);
        // Partial line left open when gateway timeout fires
        res.write(`data: {"jsonrpc":"2.0","id":${JSON.stringify(body.id)},"result":{"incomplete":`);
        setTimeout(() => {
          if (!res.destroyed && !res.writableEnded) res.end();
        }, 600);
        return;
      }

      if (rpcMethod === "test/sse_server_request_collision") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        // Server-to-client request colliding with client request id must NOT clear client pending id
        res.write(`data: {"jsonrpc":"2.0","id":${JSON.stringify(body.id)},"method":"sampling/createMessage","params":{}}\n\n`);
        setTimeout(() => {
          if (!res.destroyed && !res.writableEnded) res.end();
        }, 600);
        return;
      }

      if (Array.isArray(body) && body[0]?.method === "test/sse_batch_partial_timeout") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        // Answer only the first batch item; leave the second item unanswered until timeout
        res.write(`data: {"jsonrpc":"2.0","id":${JSON.stringify(body[0].id)},"result":{"ok":true}}\n\n`);
        setTimeout(() => {
          if (!res.destroyed && !res.writableEnded) res.end();
        }, 600);
        return;
      }

      if (rpcMethod === "test/sse_numeric_fidelity") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(
          `data: {"jsonrpc":"2.0","id":${JSON.stringify(body.id)},"result":{"tax_vnd":1500000000,"timestamp":1735000000,"mst":"0101234567"}}\n\n`
        );
        res.end();
        return;
      }

      if (rpcMethod === "test/json_numeric_fidelity") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              tax_vnd: 1500000000,
              timestamp: 1735000000,
              mst: "0101234567",
              contact: "legal@example.vn",
            },
          })
        );
        return;
      }

      if (rpcMethod === "test/post_header_body_timeout") {
        res.writeHead(200, { "content-type": "application/json" });
        res.write('{"jsonrpc":"2.0","id":1,"result":');
        setTimeout(() => {
          if (!res.destroyed && !res.writableEnded) res.end('"late"}');
        }, 600);
        return;
      }

      if (Array.isArray(body)) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify(
            body.map((item) => ({
              jsonrpc: "2.0",
              id: item.id,
              result: { echoedMethod: item.method },
            }))
          )
        );
        return;
      }

      if (rpcMethod === "tools/list") {
        res.writeHead(200, {
          "content-type": "application/json",
          "mcp-session-id": "sess-law-01",
          "mcp-protocol-version": "2025-03-26",
        });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              tools: Array.from({ length: EXPECTED_MCP_TOOL_COUNT }, (_, idx) => ({
                name: `tool_${idx + 1}`,
              })),
            },
          })
        );
        return;
      }

      if (rpcMethod === "tools/call") {
        res.writeHead(200, {
          "content-type": "application/json",
          "mcp-session-id": "sess-law-01",
        });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              content: [{ type: "text", text: "Verified vn/nd/2020/123-nd-cp/art-10" }],
            },
          })
        );
        return;
      }

      res.writeHead(202, { "mcp-session-id": "sess-law-01" });
      res.end();
    });

    // 2. Mock OTLP/HTTP trace collector
    mockOtlp = createServer(async (req, res) => {
      const raw = await readRawBody(req);
      if (req.method === "POST" && req.url === "/v1/traces") {
        otlpBatches.push(JSON.parse(raw));
        res.writeHead(200, { "content-type": "application/json" });
        res.end("{}");
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const up = await listenLoopback(mockUpstream);
    upstreamOrigin = up.origin;
    const otlp = await listenLoopback(mockOtlp);
    otlpOrigin = otlp.origin;

    // 3. Start Enterprise MCP Gateway targeting mock loopback upstream + OTLP collector
    gateway = createGatewayServer({
      apiKey: FAKE_API_KEY,
      gatewayAuthToken: FAKE_GATEWAY_TOKEN,
      upstreamUrl: `${upstreamOrigin}/mcp/law`,
      allowLoopbackUpstream: true,
      otlpEndpoint: otlpOrigin,
      timeoutMs: 250,
      maxBodyBytes: 1024,
      maxResponseBytes: 4096,
      logger: (level, record) => gatewayLogs.push({ level, ...record }),
    });
    const gw = await listenLoopback(gateway.server);
    gatewayOrigin = gw.origin;
    gatewayPort = gw.port;
  });

  after(async () => {
    await gateway.flushTelemetry();
    await closeServer(gateway.server);
    await closeServer(mockUpstream);
    await closeServer(mockOtlp);
  });

  it("serves secret-free /healthz and /readyz probes and passes runHealthcheck()", async () => {
    const hRes = await fetch(`${gatewayOrigin}/healthz`);
    assert.equal(hRes.status, 200);
    assert.equal(hRes.headers.get("x-content-type-options"), "nosniff");
    const hText = await hRes.text();
    assert.ok(!hText.includes(FAKE_API_KEY));
    assert.ok(!hText.includes(FAKE_GATEWAY_TOKEN));
    const hJson = JSON.parse(hText);
    assert.equal(hJson.status, "ok");
    assert.equal(hJson.version, GATEWAY_VERSION);
    assert.equal(hJson.mcp_tools, 22);
    assert.equal(hJson.otel_enabled, true);

    const rRes = await fetch(`${gatewayOrigin}/readyz`);
    assert.equal(rRes.status, 200);
    const rJson = await rRes.json();
    assert.equal(rJson.status, "ready");
    assert.equal(rJson.configured, true);

    const hc = await runHealthcheck({ port: gatewayPort, path: "/readyz" });
    assert.equal(hc.ok, true);
    assert.equal(hc.status, 200);

    const badPort = await runHealthcheck({ port: "99999" });
    assert.equal(badPort.ok, false);
    const badPath = await runHealthcheck({ port: gatewayPort, path: "/mcp" });
    assert.equal(badPath.ok, false);
  });

  it("enforces inbound gateway bearer auth and strips client auth/cookie before upstream", async () => {
    const unauth = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(unauth.status, 401);

    const prevCount = upstreamRequests.length;
    const parentTrace = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
    const okRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${FAKE_GATEWAY_TOKEN}`,
        Cookie: "session=must-be-stripped",
        "Content-Type": "application/json",
        "Mcp-Session-Id": "sess-client-42",
        traceparent: parentTrace,
        tracestate: "vendor1=val1, vendor2=val2",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "verify_citation", arguments: { cited_doc_number: "123/2020/NĐ-CP" } },
      }),
    });

    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get("mcp-session-id"), "sess-law-01");
    assert.match(okRes.headers.get("traceparent") ?? "", TRACEPARENT_RE);

    assert.equal(upstreamRequests.length, prevCount + 1);
    const forwarded = upstreamRequests.at(-1);
    assert.equal(forwarded.headers.authorization, `Bearer ${FAKE_API_KEY}`);
    assert.equal(forwarded.headers.cookie, undefined);
    assert.equal(forwarded.headers["mcp-session-id"], "sess-client-42");
    assert.equal(forwarded.headers["mcp-protocol-version"], "2025-03-26");
    assert.ok(forwarded.headers.traceparent.startsWith("00-4bf92f3577b34da6a3ce929d0e0e4736-"));
    assert.equal(forwarded.headers.tracestate, "vendor1=val1, vendor2=val2");

    // Verify OTLP span exported with allowlisted metadata and ZERO secrets/arguments
    await gateway.flushTelemetry();
    const rawOtlp = JSON.stringify(otlpBatches);
    assert.ok(otlpBatches.length >= 1);
    assert.ok(!rawOtlp.includes(FAKE_API_KEY));
    assert.ok(!rawOtlp.includes(FAKE_GATEWAY_TOKEN));
    assert.ok(!rawOtlp.includes("123/2020"));
    const span = otlpBatches.at(-1).resourceSpans[0].scopeSpans[0].spans[0];
    assert.equal(span.traceId, "4bf92f3577b34da6a3ce929d0e0e4736");
    assert.equal(span.parentSpanId, "00f067aa0ba902b7");
    assert.equal(span.name, "mcp.tool.verify_citation");
  });

  it("blocks upstream 3xx redirects fail-closed, redacts leaked secrets, and enforces size/timeout guards", async () => {
    const authHeaders = {
      Authorization: `Bearer ${FAKE_GATEWAY_TOKEN}`,
      "Content-Type": "application/json",
    };

    // 1. Upstream 302 redirect -> 502 Bad Gateway
    const redirRes = await fetch(`${gatewayOrigin}/mcp/law`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 10, method: "test/redirect" }),
    });
    assert.equal(redirRes.status, 502);
    const redirJson = await redirRes.json();
    assert.match(redirJson.error.message, /redirect.*blocked/i);

    // 2. Upstream error echoing secret -> redacted
    const leakRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 11, method: "test/leak_secret_error" }),
    });
    assert.equal(leakRes.status, 500);
    const leakText = await leakRes.text();
    assert.ok(!leakText.includes(FAKE_API_KEY));
    assert.ok(!leakText.includes(FAKE_GATEWAY_TOKEN));

    // 3. SSE stream with cross-chunk secret -> redacted
    const sseRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 12, method: "test/sse_stream" }),
    });
    assert.equal(sseRes.status, 200);
    assert.ok(sseRes.headers.get("content-type").includes("text/event-stream"));
    const sseText = await sseRes.text();
    assert.ok(!sseText.includes(FAKE_API_KEY));
    assert.ok(sseText.includes("[REDACTED]"));

    // 4. Oversized inbound body (Content-Length & chunked transfer) -> 413 Payload Too Large
    const bigRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 13, method: "tools/call", params: { pad: "a".repeat(2048) } }),
    });
    assert.equal(bigRes.status, 413);

    const chunkedStatus = await new Promise((resolveStatus, rejectStatus) => {
      const req = httpRequest(
        `${gatewayOrigin}/mcp`,
        {
          method: "POST",
          headers: {
            ...authHeaders,
            "Transfer-Encoding": "chunked",
          },
        },
        (res) => {
          res.resume();
          res.on("end", () => resolveStatus(res.statusCode));
        }
      );
      req.on("error", rejectStatus);
      req.write('{"jsonrpc":"2.0","id":131,"method":"tools/call","params":{"pad":"');
      req.write("b".repeat(1500));
      req.end('"}}');
    });
    assert.equal(chunkedStatus, 413);

    // 4b. Oversized SSE stream -> emits MCP-compliant `event: message` JSON-RPC error & terminates cleanly
    const bigSseRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 132, method: "test/sse_oversized" }),
    });
    assert.equal(bigSseRes.status, 200);
    const bigSseMessages = parseSseMessages(await bigSseRes.text());
    assert.equal(bigSseMessages.length, 1);
    assert.equal(bigSseMessages[0].id, 132);
    assert.match(bigSseMessages[0].error.message, /exceeded maximum size/i);

    // 4c. Upstream 429 forwards Retry-After (HTTP-date with spaces) and X-RateLimit-* headers
    const rlRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 133, method: "test/rate_limit_429" }),
    });
    assert.equal(rlRes.status, 429);
    assert.equal(rlRes.headers.get("retry-after"), "Wed, 21 Oct 2026 07:28:00 GMT");
    assert.equal(rlRes.headers.get("x-ratelimit-limit"), "60");
    assert.equal(rlRes.headers.get("x-ratelimit-remaining"), "0");
    assert.equal(rlRes.headers.get("x-ratelimit-reset"), "1792567680");

    // 5. Oversized upstream response -> 502 Bad Gateway
    const bigUpRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 14, method: "test/oversized_response" }),
    });
    assert.equal(bigUpRes.status, 502);

    // 6. Upstream timeout -> 504 Gateway Timeout
    const timeoutRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 15, method: "test/timeout" }),
    });
    assert.equal(timeoutRes.status, 504);

    // 7. DELETE session termination -> 204
    const delRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${FAKE_GATEWAY_TOKEN}`,
        "Mcp-Session-Id": "sess-law-01",
      },
    });
    assert.equal(delRes.status, 204);

    // 8. Invalid Content-Type -> 415; invalid JSON -> 400; invalid method -> 405; unknown path -> 404
    const ctRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: { Authorization: `Bearer ${FAKE_GATEWAY_TOKEN}`, "Content-Type": "text/plain" },
      body: "{}",
    });
    assert.equal(ctRes.status, 415);

    const badJsonRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: "{not-json",
    });
    assert.equal(badJsonRes.status, 400);
    assert.equal((await badJsonRes.json()).error.code, -32700);

    // 8b. CORS-safelisted Content-Type spoofing -> 415; foreign Origin -> 403
    const spoofedCtRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${FAKE_GATEWAY_TOKEN}`,
        "Content-Type": "text/plain; x=application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 16, method: "tools/list" }),
    });
    assert.equal(spoofedCtRes.status, 415);

    const foreignOriginRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: {
        ...authHeaders,
        Origin: "https://evil.example.com",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 17, method: "tools/list" }),
    });
    assert.equal(foreignOriginRes.status, 403);

    // 8c. JSON-RPC 2.0 batch array support (MCP 2025-03-26) and empty batch rejection
    const batchRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify([
        { jsonrpc: "2.0", id: 1700000001, method: "tools/list" },
        { jsonrpc: "2.0", id: "1700000002", method: "tools/list" },
      ]),
    });
    assert.equal(batchRes.status, 200);
    const batchJson = await batchRes.json();
    assert.equal(Array.isArray(batchJson), true);
    assert.equal(batchJson[0].id, 1700000001);
    assert.equal(batchJson[1].id, "1700000002");

    const emptyBatchRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: "[]",
    });
    assert.equal(emptyBatchRes.status, 400);

    // 8d. Post-headers JSON body timeout -> 504 (not misclassified as response-too-large)
    const bodyTimeoutRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 18, method: "test/post_header_body_timeout" }),
    });
    assert.equal(bodyTimeoutRes.status, 504);

    const methodRes = await fetch(`${gatewayOrigin}/mcp`, { method: "PUT" });
    assert.equal(methodRes.status, 405);

    const notFoundRes = await fetch(`${gatewayOrigin}/unknown`);
    assert.equal(notFoundRes.status, 404);

    // Verify zero secrets in structured gateway logs
    const serializedLogs = JSON.stringify(gatewayLogs);
    assert.ok(!serializedLogs.includes(FAKE_API_KEY));
    assert.ok(!serializedLogs.includes(FAKE_GATEWAY_TOKEN));
  });

  it("preserves 10-digit numbers, JSON-RPC IDs, and domain data over JSON/SSE while surviving mid-stream failures", async () => {
    const authHeaders = {
      Authorization: `Bearer ${FAKE_GATEWAY_TOKEN}`,
      "Content-Type": "application/json",
    };

    // 1. JSON numeric & 10-digit string/number ID fidelity
    const jsonFidRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1700000001, method: "test/json_numeric_fidelity" }),
    });
    assert.equal(jsonFidRes.status, 200);
    const jsonFid = await jsonFidRes.json();
    assert.equal(jsonFid.id, 1700000001);
    assert.equal(jsonFid.result.tax_vnd, 1500000000);
    assert.equal(jsonFid.result.timestamp, 1735000000);
    assert.equal(jsonFid.result.mst, "0101234567");

    // 2. Error response preserves 10-digit string correlation ID while redacting secret in error.message
    const errIdRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: "1700000099", method: "test/leak_secret_error" }),
    });
    assert.equal(errIdRes.status, 500);
    const errIdJson = await errIdRes.json();
    assert.equal(errIdJson.id, "1700000099");
    assert.ok(!errIdJson.error.message.includes(FAKE_API_KEY));

    // 3. SSE numeric & 10-digit ID fidelity
    const sseFidRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: "1700000002", method: "test/sse_numeric_fidelity" }),
    });
    assert.equal(sseFidRes.status, 200);
    const sseFidText = await sseFidRes.text();
    const ssePayload = JSON.parse(sseFidText.replace(/^data:\s*/, "").trim());
    assert.equal(ssePayload.id, "1700000002");
    assert.equal(ssePayload.result.tax_vnd, 1500000000);
    assert.equal(ssePayload.result.mst, "0101234567");

    // 4. Upstream reset mid-SSE discards partial event, emits valid message error, and stays alive
    const resetRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 201, method: "test/sse_midstream_reset" }),
    });
    assert.equal(resetRes.status, 200);
    const resetMsgs = parseSseMessages(await resetRes.text());
    assert.ok(resetMsgs.some((m) => m.id === 201 && m.error?.code === -32603));
    assert.equal((await fetch(`${gatewayOrigin}/healthz`)).status, 200);

    // 5. Timeout after SSE headers discards incomplete line & emits MCP `message` error for unanswered ID
    const sseTimeoutRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 202, method: "test/sse_timeout_after_headers" }),
    });
    assert.equal(sseTimeoutRes.status, 200);
    const sseTimeoutMsgs = parseSseMessages(await sseTimeoutRes.text());
    const timeoutErr = sseTimeoutMsgs.find((m) => m.id === 202);
    assert.ok(timeoutErr, "Expected MCP message event with timeout error for id 202");
    assert.match(timeoutErr.error.message, /timed out/i);
    assert.equal((await fetch(`${gatewayOrigin}/healthz`)).status, 200);

    // 5b. Batch SSE mid-stream timeout emits error ONLY for unanswered batch item ID
    const batchSseRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify([
        { jsonrpc: "2.0", id: 301, method: "test/sse_batch_partial_timeout" },
        { jsonrpc: "2.0", id: 302, method: "test/sse_batch_partial_timeout" },
      ]),
    });
    assert.equal(batchSseRes.status, 200);
    const batchSseMsgs = parseSseMessages(await batchSseRes.text());
    assert.deepEqual(batchSseMsgs.find((m) => m.id === 301)?.result, { ok: true });
    assert.match(batchSseMsgs.find((m) => m.id === 302)?.error?.message ?? "", /timed out/i);
    assert.equal((await fetch(`${gatewayOrigin}/healthz`)).status, 200);

    // 5c. Server-to-client SSE request with colliding ID must NOT suppress client timeout error
    const collideRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 401, method: "test/sse_server_request_collision" }),
    });
    assert.equal(collideRes.status, 200);
    const collideMsgs = parseSseMessages(await collideRes.text());
    assert.ok(collideMsgs.some((m) => m.id === 401 && m.method === "sampling/createMessage"));
    assert.ok(collideMsgs.some((m) => m.id === 401 && /timed out/i.test(m.error?.message ?? "")));
    assert.equal((await fetch(`${gatewayOrigin}/healthz`)).status, 200);

    // 6. Client abort mid-SSE must NOT crash gateway
    const clientCtrl = new AbortController();
    const abortRes = await fetch(`${gatewayOrigin}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 203, method: "test/sse_timeout_after_headers" }),
      signal: clientCtrl.signal,
    });
    assert.equal(abortRes.status, 200);
    const reader = abortRes.body.getReader();
    await reader.read(); // read first chunk
    clientCtrl.abort();
    await reader.cancel().catch(() => {});
    await new Promise((r) => setTimeout(r, 30));
    assert.equal((await fetch(`${gatewayOrigin}/healthz`)).status, 200);
  });

  it("returns 503 on /readyz and fails healthcheck when unconfigured, and respects MCP_ALLOWED_ORIGINS", async () => {
    const unconfigured = createGatewayServer({
      apiKey: "",
      requireApiKey: false,
      env: {},
    });
    const { port, origin } = await listenLoopback(unconfigured.server);
    try {
      const res = await fetch(`${origin}/readyz`);
      assert.equal(res.status, 503);
      const hc = await runHealthcheck({ port, path: "/readyz" });
      assert.equal(hc.ok, false);
      assert.equal(hc.status, 503);
    } finally {
      await closeServer(unconfigured.server);
    }

    const originFiltered = createGatewayServer({
      apiKey: FAKE_API_KEY,
      upstreamUrl: `${upstreamOrigin}/mcp/law`,
      allowLoopbackUpstream: true,
      allowedOrigins: ["https://internal.example.com"],
      logger: () => {},
    });
    const { origin: gwOrigin } = await listenLoopback(originFiltered.server);
    try {
      const okOrigin = await fetch(`${gwOrigin}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://internal.example.com",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 501, method: "tools/list" }),
      });
      assert.equal(okOrigin.status, 200);

      const deniedOrigin = await fetch(`${gwOrigin}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example.com",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 502, method: "tools/list" }),
      });
      assert.equal(deniedOrigin.status, 403);
    } finally {
      await closeServer(originFiltered.server);
    }
  });
});
