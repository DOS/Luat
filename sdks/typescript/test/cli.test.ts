import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli, type CliIo } from "../src/cli.js";
import {
  CONNECTOR_TEMPLATES,
  SUPPORTED_INIT_CLIENTS,
} from "../src/connector-templates.js";
import { MCP_PROTOCOL_VERSION } from "../src/mcp.js";
import { assertValidWebhookSignature } from "../src/webhooks.js";

function findRepoRoot(startDir: string): string {
  let current = resolve(startDir);
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(current, "mcp", "configs", "claude-code.json"))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  throw new Error(`Could not locate repository root from ${startDir}`);
}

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
    const code = await runCli(["mcp-check", "--endpoint", "https://api.dos.ai/mcp/law"], cap.io);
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
      paths: { "/search": {}, "/feedback": {} },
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
      await runCli(["rest-check", "--base-url", "https://api.dos.ai/v1/law"], anonCap.io),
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
      await runCli(["rest-check", "--base-url", "https://api.dos.ai/v1/law"], authCap.io),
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
      await runCli(["rest-check", "--base-url", "https://api.dos.ai/v1/law"], rateCap.io),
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

  it("maintains byte-for-byte parity between embedded init templates and mcp/configs/*", async () => {
    const repoRoot = findRepoRoot(dirname(fileURLToPath(import.meta.url)));
    const configsDir = join(repoRoot, "mcp", "configs");
    const diskFiles = readdirSync(configsDir).sort();
    const expectedFiles = SUPPORTED_INIT_CLIENTS.map(
      (client) => CONNECTOR_TEMPLATES[client].configFileName
    ).sort();
    assert.deepEqual(diskFiles, expectedFiles);
    assert.equal(SUPPORTED_INIT_CLIENTS.length, 17);

    const help = createCaptureIo();
    assert.equal(await runCli(["--help"], help.io), 0);
    const helpOutput = help.out.join("\n");
    assert.ok(helpOutput.includes("init <client>"));

    for (const client of SUPPORTED_INIT_CLIENTS) {
      assert.ok(helpOutput.includes(client), `--help must list ${client}`);

      const template = CONNECTOR_TEMPLATES[client];
      const diskContent = readFileSync(join(configsDir, template.configFileName), "utf8");
      assert.equal(
        template.content,
        diskContent,
        `Embedded template for ${client} diverged from mcp/configs/${template.configFileName}`
      );
      assert.equal(
        /dos_sk_[A-Za-z0-9]{10,}/.test(template.content),
        false,
        `Template for ${client} must never embed a real API key`
      );

      const cap = createCaptureIo();
      assert.equal(await runCli(["init", client], cap.io), 0);
      assert.equal(cap.err.length, 0);
      assert.equal(`${cap.out[0]}\n`, diskContent);
    }
  });

  it("validates init arguments, protects existing files, and merges JSON without clobbering", async () => {
    const missingClient = createCaptureIo();
    assert.equal(await runCli(["init"], missingClient.io), 1);
    assert.ok(missingClient.err.join("\n").includes("requires a <client>"));

    const unknownClient = createCaptureIo();
    assert.equal(await runCli(["init", "unknown-tool"], unknownClient.io), 1);
    assert.ok(unknownClient.err.join("\n").includes("unknown client"));

    const missingWritePath = createCaptureIo();
    assert.equal(await runCli(["init", "claude-code", "--write", "--force"], missingWritePath.io), 1);
    assert.ok(missingWritePath.err.join("\n").includes("--write requires"));

    const extraPositional = createCaptureIo();
    assert.equal(await runCli(["init", "claude-code", "extra.json"], extraPositional.io), 1);

    const unknownFlag = createCaptureIo();
    assert.equal(await runCli(["init", "claude-code", "--bogus"], unknownFlag.io), 1);

    const dir = mkdtempSync(join(tmpdir(), "dos-law-cli-init-"));
    try {
      // 1. Creates nested new file cleanly with exact template bytes
      const createdPath = join(dir, "nested", ".mcp.json");
      const createCap = createCaptureIo();
      assert.equal(
        await runCli(["init", "claude-code", "--write", createdPath], createCap.io),
        0
      );
      assert.equal(JSON.parse(createCap.out[0]!).action, "created");
      assert.equal(
        readFileSync(createdPath, "utf8"),
        CONNECTOR_TEMPLATES["claude-code"].content
      );

      // 2. Refuses to overwrite existing JSON file without --force
      const customJson = JSON.stringify({ mcpServers: { existing: { url: "https://example.com" } } });
      const refuseJsonPath = join(dir, "refuse.json");
      writeFileSync(refuseJsonPath, customJson, "utf8");
      const refuseJsonCap = createCaptureIo();
      assert.equal(
        await runCli(["init", "cursor", "--write", refuseJsonPath], refuseJsonCap.io),
        1
      );
      assert.ok(refuseJsonCap.err.join("\n").includes("--force"));
      assert.equal(readFileSync(refuseJsonPath, "utf8"), customJson);

      // 3. Merges mcpServers JSON clients without clobbering existing servers or settings
      const geminiPath = join(dir, "gemini-settings.json");
      writeFileSync(
        geminiPath,
        JSON.stringify(
          {
            theme: "Default",
            mcpServers: {
              github: { command: "npx", args: ["-y", "example"] },
            },
          },
          null,
          2
        ),
        "utf8"
      );
      const geminiCap = createCaptureIo();
      assert.equal(
        await runCli(["init", "gemini-cli", "--write", geminiPath, "--force"], geminiCap.io),
        0
      );
      assert.equal(JSON.parse(geminiCap.out[0]!).action, "merged");
      const mergedGemini = JSON.parse(readFileSync(geminiPath, "utf8")) as Record<string, unknown>;
      assert.equal(mergedGemini["theme"], "Default");
      const geminiServers = mergedGemini["mcpServers"] as Record<string, Record<string, unknown>>;
      assert.deepEqual(geminiServers["github"], { command: "npx", args: ["-y", "example"] });
      assert.equal(geminiServers["dos-law"]?.["httpUrl"], "https://api.dos.ai/mcp/law");

      // 4. Merges VS Code servers + inputs without clobbering or duplicating dos_api_key
      const vscodePath = join(dir, "vscode-mcp.json");
      writeFileSync(
        vscodePath,
        JSON.stringify(
          {
            inputs: [{ id: "other_secret", type: "promptString", password: true }],
            servers: { playwright: { command: "npx" } },
          },
          null,
          2
        ),
        "utf8"
      );
      const vscodeCap1 = createCaptureIo();
      assert.equal(
        await runCli(["init", "vscode", "--write", vscodePath, "--force"], vscodeCap1.io),
        0
      );
      const vscodeCap2 = createCaptureIo();
      assert.equal(
        await runCli(["init", "vscode", "--write", vscodePath, "--force"], vscodeCap2.io),
        0
      );
      const mergedVscode = JSON.parse(readFileSync(vscodePath, "utf8")) as {
        inputs: Array<{ id: string }>;
        servers: Record<string, Record<string, unknown>>;
      };
      assert.deepEqual(
        mergedVscode.inputs.map((i) => i.id),
        ["other_secret", "dos_api_key"]
      );
      assert.deepEqual(mergedVscode.servers["playwright"], { command: "npx" });
      assert.equal(mergedVscode.servers["dos-law"]?.["url"], "https://api.dos.ai/mcp/law");

      // 5. Merges DOSClaw nested mcp.servers without clobbering sibling fields or servers
      const dosclawPath = join(dir, "dosclaw.json");
      writeFileSync(
        dosclawPath,
        JSON.stringify(
          {
            agent: { model: "default" },
            mcp: {
              enabled: true,
              servers: { internal: { url: "https://internal.example/mcp" } },
            },
          },
          null,
          2
        ),
        "utf8"
      );
      const dosclawCap = createCaptureIo();
      assert.equal(
        await runCli(["init", "dosclaw", "--write", dosclawPath, "--force"], dosclawCap.io),
        0
      );
      const mergedDosclaw = JSON.parse(readFileSync(dosclawPath, "utf8")) as {
        agent: { model: string };
        mcp: { enabled: boolean; servers: Record<string, Record<string, unknown>> };
      };
      assert.equal(mergedDosclaw.agent.model, "default");
      assert.equal(mergedDosclaw.mcp.enabled, true);
      assert.deepEqual(mergedDosclaw.mcp.servers["internal"], {
        url: "https://internal.example/mcp",
      });
      assert.equal(mergedDosclaw.mcp.servers["dos-law"]?.["url"], "https://api.dos.ai/mcp/law");

      // 5b. Merges Zed nested context_servers without clobbering sibling settings or servers
      const zedPath = join(dir, "zed-settings.json");
      writeFileSync(
        zedPath,
        JSON.stringify(
          {
            theme: "One Dark",
            context_servers: {
              postgres: { command: { path: "postgres-mcp", args: [] } },
            },
          },
          null,
          2
        ),
        "utf8"
      );
      const zedCap = createCaptureIo();
      assert.equal(
        await runCli(["init", "zed", "--write", zedPath, "--force"], zedCap.io),
        0
      );
      assert.equal(JSON.parse(zedCap.out[0]!).action, "merged");
      const mergedZed = JSON.parse(readFileSync(zedPath, "utf8")) as {
        theme: string;
        context_servers: Record<string, Record<string, unknown>>;
      };
      assert.equal(mergedZed.theme, "One Dark");
      assert.deepEqual(mergedZed.context_servers["postgres"], {
        command: { path: "postgres-mcp", args: [] },
      });
      assert.equal(
        mergedZed.context_servers["dos-law"]?.["url"],
        "https://api.dos.ai/mcp/law"
      );

      // 5c. Merges Windsurf, Cline, JetBrains, Cherry Studio, and Amazon Q mcpServers templates cleanly
      const newMcpServersClients = [
        { client: "windsurf", expectedUrlKey: "serverUrl", expectedType: undefined },
        { client: "cline", expectedUrlKey: "url", expectedType: "streamableHttp" },
        { client: "jetbrains", expectedUrlKey: "url", expectedType: undefined },
        { client: "cherry-studio", expectedUrlKey: "url", expectedType: "streamableHttp" },
        { client: "amazon-q", expectedUrlKey: "url", expectedType: "http" },
      ] as const;
      for (const spec of newMcpServersClients) {
        const cfgPath = join(dir, `${spec.client}.json`);
        writeFileSync(
          cfgPath,
          JSON.stringify({ mcpServers: { existing: { url: "https://other.example/mcp" } } }),
          "utf8"
        );
        const cap = createCaptureIo();
        assert.equal(
          await runCli(["init", spec.client, "--write", cfgPath, "--force"], cap.io),
          0
        );
        assert.equal(JSON.parse(cap.out[0]!).action, "merged");
        const mergedCfg = JSON.parse(readFileSync(cfgPath, "utf8")) as {
          mcpServers: Record<string, Record<string, unknown>>;
        };
        assert.deepEqual(mergedCfg.mcpServers["existing"], {
          url: "https://other.example/mcp",
        });
        assert.equal(
          mergedCfg.mcpServers["dos-law"]?.[spec.expectedUrlKey],
          "https://api.dos.ai/mcp/law"
        );
        assert.equal(mergedCfg.mcpServers["dos-law"]?.["type"], spec.expectedType);
      }

      // 5d. Merges OpenCode top-level mcp map without clobbering sibling servers or settings
      const opencodePath = join(dir, "opencode.json");
      writeFileSync(
        opencodePath,
        JSON.stringify(
          {
            $schema: "https://opencode.ai/config.json",
            model: "anthropic/claude-sonnet-4-5",
            mcp: {
              context7: { type: "remote", url: "https://mcp.context7.com/mcp", enabled: true },
            },
          },
          null,
          2
        ),
        "utf8"
      );
      const opencodeCap = createCaptureIo();
      assert.equal(
        await runCli(["init", "opencode", "--write", opencodePath, "--force"], opencodeCap.io),
        0
      );
      assert.equal(JSON.parse(opencodeCap.out[0]!).action, "merged");
      const mergedOpencode = JSON.parse(readFileSync(opencodePath, "utf8")) as {
        model: string;
        mcp: Record<string, Record<string, unknown>>;
      };
      assert.equal(mergedOpencode.model, "anthropic/claude-sonnet-4-5");
      assert.deepEqual(mergedOpencode.mcp["context7"], {
        type: "remote",
        url: "https://mcp.context7.com/mcp",
        enabled: true,
      });
      assert.equal(mergedOpencode.mcp["dos-law"]?.["type"], "remote");
      assert.equal(mergedOpencode.mcp["dos-law"]?.["url"], "https://api.dos.ai/mcp/law");
      assert.equal(mergedOpencode.mcp["dos-law"]?.["oauth"], false);

      // 6. TOML (codex-cli) refuses existing file without --force, overwrites with --force
      const tomlPath = join(dir, "config.toml");
      const originalToml = "# custom codex config\nmodel = \"o3\"\n";
      writeFileSync(tomlPath, originalToml, "utf8");
      const refuseTomlCap = createCaptureIo();
      assert.equal(
        await runCli(["init", "codex-cli", "--write", tomlPath], refuseTomlCap.io),
        1
      );
      assert.ok(refuseTomlCap.err.join("\n").includes("TOML config cannot be merged"));
      assert.equal(readFileSync(tomlPath, "utf8"), originalToml);

      const forceTomlCap = createCaptureIo();
      assert.equal(
        await runCli(["init", "--force", "codex-cli", "--write", tomlPath], forceTomlCap.io),
        0
      );
      assert.equal(JSON.parse(forceTomlCap.out[0]!).action, "overwritten");
      assert.equal(readFileSync(tomlPath, "utf8"), CONNECTOR_TEMPLATES["codex-cli"].content);

      // 6b. YAML (goose, continue) refuses existing file without --force, overwrites with --force
      for (const yamlClient of ["goose", "continue"] as const) {
        const yamlPath = join(dir, `${yamlClient}.yaml`);
        const originalYaml = `# custom ${yamlClient} config\nfoo: bar\n`;
        writeFileSync(yamlPath, originalYaml, "utf8");

        const refuseYamlCap = createCaptureIo();
        assert.equal(
          await runCli(["init", yamlClient, "--write", yamlPath], refuseYamlCap.io),
          1
        );
        assert.ok(refuseYamlCap.err.join("\n").includes("YAML config cannot be merged"));
        assert.equal(readFileSync(yamlPath, "utf8"), originalYaml);

        const dryOverwriteCap = createCaptureIo();
        assert.equal(
          await runCli(
            ["init", yamlClient, "--write", yamlPath, "--force", "--dry-run"],
            dryOverwriteCap.io
          ),
          0
        );
        const dryOverwriteJson = JSON.parse(dryOverwriteCap.out[0]!) as Record<string, unknown>;
        assert.equal(dryOverwriteJson["dry_run"], true);
        assert.equal(dryOverwriteJson["action"], "would_overwrite");
        assert.equal(dryOverwriteJson["format"], "yaml");
        assert.equal(dryOverwriteJson["content"], CONNECTOR_TEMPLATES[yamlClient].content);
        assert.equal(readFileSync(yamlPath, "utf8"), originalYaml);

        const forceYamlCap = createCaptureIo();
        assert.equal(
          await runCli(["init", yamlClient, "--write", yamlPath, "--force"], forceYamlCap.io),
          0
        );
        assert.equal(JSON.parse(forceYamlCap.out[0]!).action, "overwritten");
        assert.equal(readFileSync(yamlPath, "utf8"), CONNECTOR_TEMPLATES[yamlClient].content);
      }

      // 6c. --list, --format, and --dry-run (preview, would_create, would_merge) parity
      const listTextCap = createCaptureIo();
      assert.equal(await runCli(["init", "--list"], listTextCap.io), 0);
      const listLines = listTextCap.out.join("\n").split("\n").filter(Boolean);
      assert.equal(listLines.length, 17);
      for (const client of SUPPORTED_INIT_CLIENTS) {
        assert.ok(listLines.some((line) => line.startsWith(`${client} (`)));
      }

      const listJsonCap = createCaptureIo();
      assert.equal(await runCli(["init", "--list", "--format", "json"], listJsonCap.io), 0);
      const listJson = JSON.parse(listJsonCap.out[0]!) as {
        ok: boolean;
        count: number;
        clients: Array<{
          client: string;
          label: string;
          format: string;
          config_file: string;
          default_path: string;
          supports_merge: boolean;
        }>;
      };
      assert.equal(listJson.ok, true);
      assert.equal(listJson.count, 17);
      assert.equal(listJson.clients.length, 17);
      assert.deepEqual(
        listJson.clients.map((c) => c.client),
        [...SUPPORTED_INIT_CLIENTS]
      );

      const badListCombo = createCaptureIo();
      assert.equal(await runCli(["init", "--list", "opencode"], badListCombo.io), 1);

      const fmtJsonCap = createCaptureIo();
      assert.equal(await runCli(["init", "goose", "--format", "json"], fmtJsonCap.io), 0);
      const fmtJson = JSON.parse(fmtJsonCap.out[0]!) as Record<string, unknown>;
      assert.equal(fmtJson["ok"], true);
      assert.equal(fmtJson["client"], "goose");
      assert.equal(fmtJson["format"], "yaml");
      assert.equal(fmtJson["supports_merge"], false);
      assert.equal(fmtJson["content"], CONNECTOR_TEMPLATES["goose"].content);

      const fmtYamlCap = createCaptureIo();
      assert.equal(await runCli(["init", "goose", "--format", "yaml"], fmtYamlCap.io), 0);
      assert.equal(`${fmtYamlCap.out[0]}\n`, CONNECTOR_TEMPLATES["goose"].content);

      const fmtMismatchCap = createCaptureIo();
      assert.equal(await runCli(["init", "opencode", "--format", "yaml"], fmtMismatchCap.io), 1);

      const dryPreviewCap = createCaptureIo();
      assert.equal(await runCli(["init", "amazon-q", "--dry-run"], dryPreviewCap.io), 0);
      const dryPreview = JSON.parse(dryPreviewCap.out[0]!) as Record<string, unknown>;
      assert.equal(dryPreview["dry_run"], true);
      assert.equal(dryPreview["action"], "preview");
      assert.equal(dryPreview["path"], "~/.aws/amazonq/mcp.json");

      const dryCreatePath = join(dir, "never-created", "opencode.json");
      const dryCreateCap = createCaptureIo();
      assert.equal(
        await runCli(["init", "opencode", "--write", dryCreatePath, "--dry-run"], dryCreateCap.io),
        0
      );
      assert.equal(JSON.parse(dryCreateCap.out[0]!).action, "would_create");
      assert.equal(existsSync(dryCreatePath), false);

      const dryMergeCap = createCaptureIo();
      const beforeDryMerge = readFileSync(opencodePath, "utf8");
      assert.equal(
        await runCli(
          ["init", "opencode", "--write", opencodePath, "--force", "--dry-run"],
          dryMergeCap.io
        ),
        0
      );
      assert.equal(JSON.parse(dryMergeCap.out[0]!).action, "would_merge");
      assert.equal(readFileSync(opencodePath, "utf8"), beforeDryMerge);

      // 6d. Placeholder-safe secret redaction on --dry-run merge & short env values
      const fakeBearer = ["ghp", "testToken987654321"].join("_");
      const fakeDosKey = ["dos", "sk", "testFixture1234567890"].join("_");
      const fakeWhSecret = ["whsec", "testFixture987654"].join("_");
      const secretCfgPath = join(dir, "secret-sibling.json");
      writeFileSync(
        secretCfgPath,
        JSON.stringify(
          {
            mcpServers: {
              sibling: {
                url: "https://sibling.example/mcp",
                headers: {
                  Authorization: `Bearer ${fakeBearer}`,
                  "X-Backup-Key": fakeDosKey,
                  "X-Webhook": fakeWhSecret,
                },
              },
            },
          },
          null,
          2
        ),
        "utf8"
      );
      const redactCap = createCaptureIo({
        DOS_API_KEY: "customEnvSecretValue99",
        DOS_LEGAL_WEBHOOK_SECRET: "true", // short (<6) must NOT corrupt JSON booleans
      });
      assert.equal(
        await runCli(
          ["init", "amazon-q", "--write", secretCfgPath, "--force", "--dry-run"],
          redactCap.io
        ),
        0
      );
      const redactOut = redactCap.out.join("\n");
      assert.equal(redactOut.includes(fakeBearer), false);
      assert.equal(redactOut.includes(fakeDosKey), false);
      assert.equal(redactOut.includes(fakeWhSecret), false);
      const redactParsed = JSON.parse(redactOut) as { ok: boolean; content: string };
      assert.equal(redactParsed.ok, true);
      assert.ok(redactParsed.content.includes("Bearer ${DOS_API_KEY}"));
      assert.ok(redactParsed.content.includes("Bearer [REDACTED]"));
      assert.ok(redactParsed.content.includes("dos_sk_[REDACTED]"));
      assert.ok(redactParsed.content.includes("whsec_[REDACTED]"));

      // 7. Malformed or incompatible existing JSON fails cleanly without clobbering
      const badJsonPath = join(dir, "bad.json");
      writeFileSync(badJsonPath, "{ invalid json", "utf8");
      const badJsonCap = createCaptureIo();
      assert.equal(
        await runCli(["init", "cursor", "--write", badJsonPath, "--force"], badJsonCap.io),
        1
      );
      assert.equal(readFileSync(badJsonPath, "utf8"), "{ invalid json");

      const badShapePath = join(dir, "bad-shape.json");
      writeFileSync(badShapePath, '{"mcpServers": "not-an-object"}', "utf8");
      const badShapeCap = createCaptureIo();
      assert.equal(
        await runCli(["init", "cursor", "--write", badShapePath, "--force"], badShapeCap.io),
        1
      );
      assert.equal(readFileSync(badShapePath, "utf8"), '{"mcpServers": "not-an-object"}');

      const badZedPath = join(dir, "bad-zed.json");
      writeFileSync(badZedPath, '{"context_servers": []}', "utf8");
      const badZedCap = createCaptureIo();
      assert.equal(
        await runCli(["init", "zed", "--write", badZedPath, "--force"], badZedCap.io),
        1
      );
      assert.equal(readFileSync(badZedPath, "utf8"), '{"context_servers": []}');

      const badOpencodePath = join(dir, "bad-opencode.json");
      writeFileSync(badOpencodePath, '{"mcp": []}', "utf8");
      const badOpencodeCap = createCaptureIo();
      assert.equal(
        await runCli(["init", "opencode", "--write", badOpencodePath, "--force"], badOpencodeCap.io),
        1
      );
      assert.equal(readFileSync(badOpencodePath, "utf8"), '{"mcp": []}');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
