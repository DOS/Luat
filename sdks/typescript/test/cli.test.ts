import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli, type CliIo } from "../src/cli.js";
import { MCP_PROTOCOL_VERSION } from "../src/mcp.js";
import { assertValidWebhookSignature } from "../src/webhooks.js";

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

describe("dos-law-check CLI", () => {
  it("prints help and validates Canonical URIs", async () => {
    const help = createCaptureIo();
    assert.equal(await runCli(["--help"], help.io), 0);
    assert.ok(help.out.join("\n").includes("dos-law-check"));

    const valid = createCaptureIo();
    assert.equal(
      await runCli(["uri-check", "vn/luat/2019/38-2019-qh14/art-10/cl-2"], valid.io),
      0
    );
    const parsed = JSON.parse(valid.out[0]!) as Record<string, unknown>;
    assert.equal(parsed["valid"], true);
    assert.equal(parsed["docType"], "luat");

    const invalid = createCaptureIo();
    assert.equal(await runCli(["uri-check", "vn/nd/2020/123/cl-2/art-10"], invalid.io), 1);
  });

  it("signs and verifies webhook payloads using env secret without printing secret", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dos-law-cli-"));
    try {
      const payloadPath = join(dir, "event.json");
      writeFileSync(payloadPath, JSON.stringify({ event_type: "legal.wiki.stale" }), "utf8");

      const secret = "whsec_cli_test_secret_1234567890";
      const now = 1_765_500_000;
      const deliveryId = "01950000-0000-7000-8000-000000000555";

      const signCap = createCaptureIo(
        { DOS_LEGAL_WEBHOOK_SECRET: secret },
        { nowSeconds: () => now }
      );
      const signCode = await runCli(
        ["webhook-sign", "--file", payloadPath, "--delivery-id", deliveryId],
        signCap.io
      );
      assert.equal(signCode, 0);
      assert.equal(signCap.out.join("\n").includes(secret), false);

      const signed = JSON.parse(signCap.out[0]!) as {
        headers: Record<string, string>;
      };

      const verifyCap = createCaptureIo(
        { DOS_LEGAL_WEBHOOK_SECRET: secret },
        { nowSeconds: () => now + 10 }
      );
      const verifyCode = await runCli(
        [
          "webhook-verify",
          "--file",
          payloadPath,
          "--timestamp",
          signed.headers["X-DOS-Legal-Timestamp"]!,
          "--delivery-id",
          signed.headers["X-DOS-Legal-Delivery-Id"]!,
          "--signature",
          signed.headers["X-DOS-Legal-Signature"]!,
        ],
        verifyCap.io
      );
      assert.equal(verifyCode, 0);
      assert.equal(JSON.parse(verifyCap.out[0]!).valid, true);

      // Invalid numeric flags rejected cleanly
      const badTsCap = createCaptureIo({ DOS_LEGAL_WEBHOOK_SECRET: secret });
      assert.equal(
        await runCli(["webhook-sign", "--file", payloadPath, "--timestamp", "123abc"], badTsCap.io),
        1
      );
      const badTolCap = createCaptureIo({ DOS_LEGAL_WEBHOOK_SECRET: secret });
      assert.equal(
        await runCli(
          [
            "webhook-verify",
            "--file",
            payloadPath,
            "--timestamp",
            signed.headers["X-DOS-Legal-Timestamp"]!,
            "--delivery-id",
            signed.headers["X-DOS-Legal-Delivery-Id"]!,
            "--signature",
            signed.headers["X-DOS-Legal-Signature"]!,
            "--tolerance",
            "10s",
          ],
          badTolCap.io
        ),
        1
      );

      // Missing file handled cleanly with exit code 1 (no throw)
      const missingFileCap = createCaptureIo({ DOS_LEGAL_WEBHOOK_SECRET: secret });
      assert.equal(
        await runCli(
          [
            "webhook-verify",
            "--file",
            join(dir, "does-not-exist.json"),
            "--timestamp",
            signed.headers["X-DOS-Legal-Timestamp"]!,
            "--delivery-id",
            signed.headers["X-DOS-Legal-Delivery-Id"]!,
            "--signature",
            signed.headers["X-DOS-Legal-Signature"]!,
          ],
          missingFileCap.io
        ),
        1
      );
      assert.ok(missingFileCap.err.join("\n").includes("webhook-verify failed"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("blocks cleartext remote URLs and sends signed webhook to loopback receiver", async () => {
    const secret = "whsec_cli_send_secret_1234567890";
    const blocked = createCaptureIo({ DOS_LEGAL_WEBHOOK_SECRET: secret });
    assert.equal(
      await runCli(["webhook-send", "--url", "http://example.com/hook"], blocked.io),
      1
    );

    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      const rawBody = Buffer.concat(chunks);
      assertValidWebhookSignature({ secret, rawBody, headers: req.headers });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");

    try {
      const sendCap = createCaptureIo({ DOS_LEGAL_WEBHOOK_SECRET: secret });
      const code = await runCli(
        ["webhook-send", "--url", `http://127.0.0.1:${addr.port}`],
        sendCap.io
      );
      assert.equal(code, 0);
      assert.equal(JSON.parse(sendCap.out[0]!).status, 200);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("runs mcp-check against a mock MCP 2025-03-26 endpoint", async () => {
    const mockFetch: typeof globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (body["method"] === "initialize") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body["id"],
            result: { protocolVersion: MCP_PROTOCOL_VERSION, serverInfo: { name: "mock" } },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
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
          result: { tools: [{ name: "search_laws" }, { name: "check_effectiveness" }] },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const cap = createCaptureIo(
      { DOS_API_KEY: "dos_sk_mock_cli_key" },
      { fetch: mockFetch }
    );
    const code = await runCli(["mcp-check", "--endpoint", "https://law.dos.ai/mcp"], cap.io);
    assert.equal(code, 0);
    const out = JSON.parse(cap.out[0]!) as Record<string, unknown>;
    assert.equal(out["ok"], true);
    assert.equal(out["toolCount"], 2);
    assert.equal(cap.out.join("\n").includes("dos_sk_mock_cli_key"), false);

    const missingEnv = createCaptureIo({});
    assert.equal(await runCli(["mcp-check"], missingEnv.io), 1);

    const cleartextMcp = createCaptureIo({ DOS_API_KEY: "dos_sk_mock_cli_key" });
    assert.equal(
      await runCli(["mcp-check", "--endpoint", "http://example.com/mcp"], cleartextMcp.io),
      1
    );
  });

  it("runs rest-check for OpenAPI discovery, authenticated search, and gateway 429/402 diagnostics", async () => {
    const cleartext = createCaptureIo();
    assert.equal(
      await runCli(["rest-check", "--base-url", "http://example.com"], cleartext.io),
      1
    );

    const openApiPayload = {
      openapi: "3.1.0",
      info: { title: "DOS Legal Core API", version: "1.0.0" },
      paths: { "/laws/search": {}, "/feedback": {} },
    };

    const mockOkFetch: typeof globalThis.fetch = async (url) => {
      if (String(url).endsWith("/openapi.json")) {
        return new Response(JSON.stringify(openApiPayload), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          query_as_of_date: "2026-12-11",
          answer_mode: "knowledge",
          confidence: "high",
          evidence: [{ node_uri: "vn/nd/2020/123-nd-cp/art-10" }],
          wiki_context: [],
          warnings: [],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    // Without API key: verifies OpenAPI and skips authenticated search cleanly
    const anonCap = createCaptureIo({}, { fetch: mockOkFetch });
    assert.equal(
      await runCli(["rest-check", "--base-url", "https://law.dos.ai"], anonCap.io),
      0
    );
    const anonOut = JSON.parse(anonCap.out[0]!) as Record<string, unknown>;
    assert.equal(anonOut["ok"], true);
    assert.equal((anonOut["openapi"] as Record<string, unknown>)["pathCount"], 2);
    assert.ok(String(anonOut["authenticatedSearch"]).startsWith("skipped"));

    // With API key: runs authenticated search and never prints secret
    const authSecret = "dos_sk_mock_rest_check_secret";
    const authCap = createCaptureIo(
      { DOS_API_KEY: authSecret },
      { fetch: mockOkFetch }
    );
    assert.equal(
      await runCli(["rest-check", "--base-url", "https://law.dos.ai"], authCap.io),
      0
    );
    const authOut = JSON.parse(authCap.out[0]!) as Record<string, unknown>;
    assert.equal(authOut["ok"], true);
    assert.equal(
      (authOut["authenticatedSearch"] as Record<string, unknown>)["evidenceCount"],
      1
    );
    assert.equal(authCap.out.join("\n").includes(authSecret), false);

    // Gateway 429 error surfaces structured Retry-After + X-Request-Id without leaking key
    const mock429Fetch: typeof globalThis.fetch = async (url) => {
      if (String(url).endsWith("/openapi.json")) {
        return new Response(JSON.stringify(openApiPayload), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          error: {
            type: "rate_limit_error",
            code: "rate_limit_exceeded",
            message: "Law API tier rate limit exceeded.",
          },
        }),
        {
          status: 429,
          headers: {
            "content-type": "application/json",
            "retry-after": "60",
            "x-request-id": "req-cli-429",
          },
        }
      );
    };

    const rateCap = createCaptureIo(
      { DOS_API_KEY: authSecret },
      { fetch: mock429Fetch }
    );
    assert.equal(
      await runCli(["rest-check", "--base-url", "https://law.dos.ai"], rateCap.io),
      1
    );
    const rateOut = JSON.parse(rateCap.out[0]!) as {
      ok: boolean;
      authenticatedSearch: Record<string, unknown>;
    };
    assert.equal(rateOut.ok, false);
    assert.equal(rateOut.authenticatedSearch["status"], 429);
    assert.equal(rateOut.authenticatedSearch["errorType"], "rate_limit_error");
    assert.equal(rateOut.authenticatedSearch["retryAfterSeconds"], 60);
    assert.equal(rateOut.authenticatedSearch["requestId"], "req-cli-429");
    assert.equal(rateCap.out.join("\n").includes(authSecret), false);
  });

  it("executes properly when invoked via a symlink (npm/pnpm bin layout)", () => {
    const dir = mkdtempSync(join(tmpdir(), "dos-law-cli-bin-"));
    try {
      const cliEntry = fileURLToPath(new URL("../src/cli.js", import.meta.url));
      const binLink = join(dir, "dos-law-check");
      symlinkSync(cliEntry, binLink);
      const output = execFileSync(process.execPath, [binLink, "--help"], {
        encoding: "utf8",
      });
      assert.ok(output.includes("dos-law-check"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
