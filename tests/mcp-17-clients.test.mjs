import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parseSimpleYaml } from "../scripts/build-docs-site.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const CONFIGS_DIR = join(REPO_ROOT, "mcp", "configs");

const CANONICAL_MCP_ENDPOINT = "https://api.dos.ai/mcp/law";
const MCP_PROTOCOL_VERSION = "2025-03-26";
const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const REAL_SECRET_RE = /dos_sk_[A-Za-z0-9]{10,}/;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/i;

const EXPECTED_CLIENTS = [
  { client: "claude-desktop", fileName: "claude-desktop.json", format: "json", defaultPath: "claude_desktop_config.json", supportsMerge: true },
  { client: "claude-code", fileName: "claude-code.json", format: "json", defaultPath: ".mcp.json", supportsMerge: true },
  { client: "gemini-cli", fileName: "gemini-cli.json", format: "json", defaultPath: "~/.gemini/settings.json", supportsMerge: true },
  { client: "codex-cli", fileName: "codex-cli.toml", format: "toml", defaultPath: "~/.codex/config.toml", supportsMerge: false },
  { client: "vscode", fileName: "vscode.json", format: "json", defaultPath: ".vscode/mcp.json", supportsMerge: true },
  { client: "cursor", fileName: "cursor.json", format: "json", defaultPath: ".cursor/mcp.json", supportsMerge: true },
  { client: "antigravity", fileName: "antigravity.json", format: "json", defaultPath: "mcp_config.json", supportsMerge: true },
  { client: "dosclaw", fileName: "dosclaw.json", format: "json", defaultPath: "openclaw.json", supportsMerge: true },
  { client: "windsurf", fileName: "windsurf.json", format: "json", defaultPath: "~/.codeium/windsurf/mcp_config.json", supportsMerge: true },
  { client: "zed", fileName: "zed.json", format: "json", defaultPath: "~/.config/zed/settings.json", supportsMerge: true },
  { client: "cline", fileName: "cline.json", format: "json", defaultPath: "cline_mcp_settings.json", supportsMerge: true },
  { client: "jetbrains", fileName: "jetbrains.json", format: "json", defaultPath: "~/.jetbrains/mcp/mcp.json", supportsMerge: true },
  { client: "cherry-studio", fileName: "cherry-studio.json", format: "json", defaultPath: "cherry-studio-mcp.json", supportsMerge: true },
  { client: "opencode", fileName: "opencode.json", format: "json", defaultPath: "opencode.json", supportsMerge: true },
  { client: "goose", fileName: "goose.yaml", format: "yaml", defaultPath: "~/.config/goose/config.yaml", supportsMerge: false },
  { client: "continue", fileName: "continue.yaml", format: "yaml", defaultPath: ".continue/mcpServers/dos-law.yaml", supportsMerge: false },
  { client: "amazon-q", fileName: "amazon-q.json", format: "json", defaultPath: "~/.aws/amazonq/mcp.json", supportsMerge: true },
];

const PYTHON_BIN = process.env.PYTHON_BIN || "python3";
const TS_CLI_PATH = join(REPO_ROOT, "sdks/typescript/dist/cli.js");

function runPythonCli(args) {
  return spawnSync(PYTHON_BIN, ["-m", "dos_law.cli", ...args], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      PYTHONPATH: join(REPO_ROOT, "sdks/python/src"),
    },
    encoding: "utf8",
    timeout: 30_000,
  });
}

function runTsCli(args) {
  return spawnSync(process.execPath, [TS_CLI_PATH, ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 30_000,
  });
}

function extractClientIdsFromSource(sourceText, markerRegex) {
  const match = sourceText.match(markerRegex);
  assert.ok(match, `Could not locate SUPPORTED_INIT_CLIENTS using ${markerRegex}`);
  return [...match[1].matchAll(/"([a-z0-9-]+)"/g)].map((m) => m[1]);
}

describe("17 MCP Client Connectors & dos-law-check init Cross-SDK Parity (#625)", () => {
  it("contains exact 17 canonical config templates under mcp/configs/ with zero secrets and valid syntax", () => {
    const diskFiles = readdirSync(CONFIGS_DIR).sort();
    const expectedFiles = EXPECTED_CLIENTS.map((c) => c.fileName).sort();
    assert.deepEqual(diskFiles, expectedFiles);
    assert.equal(diskFiles.length, 17);

    for (const spec of EXPECTED_CLIENTS) {
      const fullPath = join(CONFIGS_DIR, spec.fileName);
      const raw = readFileSync(fullPath, "utf8");

      assert.ok(raw.endsWith("\n"), `mcp/configs/${spec.fileName} must end with a newline`);
      assert.ok(
        raw.includes(CANONICAL_MCP_ENDPOINT),
        `mcp/configs/${spec.fileName} must target ${CANONICAL_MCP_ENDPOINT}`
      );
      assert.ok(
        raw.includes(MCP_PROTOCOL_VERSION),
        `mcp/configs/${spec.fileName} must include MCP protocol version ${MCP_PROTOCOL_VERSION}`
      );
      assert.ok(
        !REAL_SECRET_RE.test(raw),
        `mcp/configs/${spec.fileName} must never embed a real dos_sk_ secret`
      );
      assert.ok(
        !RETIRED_HOST_RE.test(raw),
        `mcp/configs/${spec.fileName} must never reference retired law.dos.ai host`
      );
      assert.ok(
        !TENANT_ORG_ID_RE.test(raw),
        `mcp/configs/${spec.fileName} must never expose client-supplied tenant_org_id`
      );

      if (spec.format === "json") {
        const parsed = JSON.parse(raw);
        assert.equal(typeof parsed, "object");
        assert.ok(parsed !== null && !Array.isArray(parsed));
      } else if (spec.format === "yaml") {
        const parsed = parseSimpleYaml(raw);
        assert.equal(typeof parsed, "object");
        assert.ok(parsed !== null && !Array.isArray(parsed));
      } else if (spec.format === "toml") {
        assert.ok(raw.includes("[mcp_servers.dos_law]"));
        assert.ok(raw.includes('bearer_token_env_var = "DOS_API_KEY"'));
      }
    }

    // Specific structural assertions for the 4 newly added clients
    const opencode = JSON.parse(readFileSync(join(CONFIGS_DIR, "opencode.json"), "utf8"));
    assert.equal(opencode.mcp?.["dos-law"]?.type, "remote");
    assert.equal(opencode.mcp?.["dos-law"]?.url, CANONICAL_MCP_ENDPOINT);
    assert.equal(opencode.mcp?.["dos-law"]?.enabled, true);
    assert.equal(opencode.mcp?.["dos-law"]?.oauth, false);
    assert.equal(opencode.mcp?.["dos-law"]?.headers?.Authorization, "Bearer {env:DOS_API_KEY}");
    assert.equal(opencode.mcp?.["dos-law"]?.headers?.["MCP-Protocol-Version"], MCP_PROTOCOL_VERSION);

    const goose = parseSimpleYaml(readFileSync(join(CONFIGS_DIR, "goose.yaml"), "utf8"));
    assert.equal(goose.extensions?.["dos-law"]?.name, "dos-law");
    assert.equal(goose.extensions?.["dos-law"]?.type, "streamable_http");
    assert.equal(goose.extensions?.["dos-law"]?.uri, CANONICAL_MCP_ENDPOINT);
    assert.equal(goose.extensions?.["dos-law"]?.enabled, true);
    assert.equal(goose.extensions?.["dos-law"]?.headers?.Authorization, "Bearer ${DOS_API_KEY}");
    assert.equal(goose.extensions?.["dos-law"]?.headers?.["MCP-Protocol-Version"], MCP_PROTOCOL_VERSION);

    const cont = parseSimpleYaml(readFileSync(join(CONFIGS_DIR, "continue.yaml"), "utf8"));
    assert.equal(cont.schema, "v1");
    assert.ok(Array.isArray(cont.mcpServers) && cont.mcpServers.length === 1);
    assert.equal(cont.mcpServers[0].name, "dos-law");
    assert.equal(cont.mcpServers[0].type, "streamable-http");
    assert.equal(cont.mcpServers[0].url, CANONICAL_MCP_ENDPOINT);
    assert.equal(
      cont.mcpServers[0].requestOptions?.headers?.Authorization,
      "Bearer ${{ secrets.DOS_API_KEY }}"
    );
    assert.equal(
      cont.mcpServers[0].requestOptions?.headers?.["MCP-Protocol-Version"],
      MCP_PROTOCOL_VERSION
    );

    const amazonQ = JSON.parse(readFileSync(join(CONFIGS_DIR, "amazon-q.json"), "utf8"));
    assert.equal(amazonQ.mcpServers?.["dos-law"]?.type, "http");
    assert.equal(amazonQ.mcpServers?.["dos-law"]?.url, CANONICAL_MCP_ENDPOINT);
    assert.equal(amazonQ.mcpServers?.["dos-law"]?.disabled, false);
    assert.deepEqual(amazonQ.mcpServers?.["dos-law"]?.autoApprove, []);
    assert.equal(amazonQ.mcpServers?.["dos-law"]?.headers?.Authorization, "Bearer ${DOS_API_KEY}");
    assert.equal(
      amazonQ.mcpServers?.["dos-law"]?.headers?.["MCP-Protocol-Version"],
      MCP_PROTOCOL_VERSION
    );
  });

  it("documents all 17 clients and plain EN/VI non-legal/non-tax disclaimers in mcp/README.md", () => {
    const readme = readFileSync(join(REPO_ROOT, "mcp", "README.md"), "utf8");
    assert.ok(readme.includes("17 Local Clients"), "mcp/README.md must state 17 Local Clients");
    for (const spec of EXPECTED_CLIENTS) {
      assert.ok(
        readme.includes(`configs/${spec.fileName}`),
        `mcp/README.md missing config link for ${spec.fileName}`
      );
      assert.ok(
        readme.includes(`dos-law-check init ${spec.client}`),
        `mcp/README.md missing init command for ${spec.client}`
      );
    }
    assert.match(readme, /Not legal advice,\s*not tax advice/i);
    assert.match(readme, /Không phải tư vấn pháp lý,\s*không phải tư vấn thuế/i);
  });

  it("enforces exact 17-client registry parity in TS and Python source files", () => {
    const tsSrc = readFileSync(
      join(REPO_ROOT, "sdks/typescript/src/connector-templates.ts"),
      "utf8"
    );
    const pySrc = readFileSync(
      join(REPO_ROOT, "sdks/python/src/dos_law/connector_templates.py"),
      "utf8"
    );

    const tsClients = extractClientIdsFromSource(
      tsSrc,
      /export const SUPPORTED_INIT_CLIENTS = \[([\s\S]*?)\] as const;/
    );
    const pyClients = extractClientIdsFromSource(
      pySrc,
      /SUPPORTED_INIT_CLIENTS:\s*tuple\[str,\s*\.\.\.\]\s*=\s*\(([\s\S]*?)\)/
    );
    const expectedIds = EXPECTED_CLIENTS.map((c) => c.client);

    assert.deepEqual(tsClients, expectedIds);
    assert.deepEqual(pyClients, expectedIds);
  });

  it(
    "verifies Python CLI init parity (--list, --format, --dry-run, --write, --force) for all 17 clients",
    { skip: process.env.DOS_SKIP_CLI_PARITY === "1" },
    () => {
    const listJsonRes = runPythonCli(["init", "--list", "--format", "json"]);
    assert.equal(listJsonRes.status, 0, listJsonRes.stderr);
    const listPayload = JSON.parse(listJsonRes.stdout);
    assert.equal(listPayload.ok, true);
    assert.equal(listPayload.count, 17);
    assert.deepEqual(
      listPayload.clients.map((c) => ({
        client: c.client,
        fileName: c.config_file,
        format: c.format,
        defaultPath: c.default_path,
        supportsMerge: c.supports_merge,
      })),
      EXPECTED_CLIENTS
    );

    for (const spec of EXPECTED_CLIENTS) {
      const diskContent = readFileSync(join(CONFIGS_DIR, spec.fileName), "utf8");
      const rawRes = runPythonCli(["init", spec.client]);
      assert.equal(rawRes.status, 0, rawRes.stderr);
      assert.equal(rawRes.stdout, diskContent);

      const metaRes = runPythonCli(["init", spec.client, "--format", "json"]);
      assert.equal(metaRes.status, 0, metaRes.stderr);
      const meta = JSON.parse(metaRes.stdout);
      assert.equal(meta.ok, true);
      assert.equal(meta.client, spec.client);
      assert.equal(meta.format, spec.format);
      assert.equal(meta.default_path, spec.defaultPath);
      assert.equal(meta.supports_merge, spec.supportsMerge);
      assert.equal(meta.content, diskContent);
    }
  });

  it(
    "verifies 1:1 runtime CLI parity between TypeScript and Python dos-law-check init",
    { skip: process.env.DOS_SKIP_CLI_PARITY === "1" },
    () => {
      assert.ok(
        existsSync(TS_CLI_PATH),
        "sdks/typescript/dist/cli.js is missing — run `pnpm --dir sdks/typescript run build` first"
      );
      const tsListText = runTsCli(["init", "--list"]);
      const pyListText = runPythonCli(["init", "--list"]);
      assert.equal(tsListText.status, 0, tsListText.stderr);
      assert.equal(pyListText.status, 0, pyListText.stderr);
      assert.equal(tsListText.stdout, pyListText.stdout);

      const tsListJson = runTsCli(["init", "--list", "--format", "json"]);
      const pyListJson = runPythonCli(["init", "--list", "--format", "json"]);
      assert.equal(tsListJson.status, 0, tsListJson.stderr);
      assert.equal(pyListJson.status, 0, pyListJson.stderr);
      assert.deepEqual(JSON.parse(tsListJson.stdout), JSON.parse(pyListJson.stdout));

      for (const spec of EXPECTED_CLIENTS) {
        const tsRaw = runTsCli(["init", spec.client]);
        const pyRaw = runPythonCli(["init", spec.client]);
        assert.equal(tsRaw.status, 0, tsRaw.stderr);
        assert.equal(pyRaw.status, 0, pyRaw.stderr);
        assert.equal(tsRaw.stdout, pyRaw.stdout);

        const tsMeta = runTsCli(["init", spec.client, "--format", "json"]);
        const pyMeta = runPythonCli(["init", spec.client, "--format", "json"]);
        assert.equal(tsMeta.status, 0, tsMeta.stderr);
        assert.equal(pyMeta.status, 0, pyMeta.stderr);
        assert.deepEqual(JSON.parse(tsMeta.stdout), JSON.parse(pyMeta.stdout));

        const tsDry = runTsCli(["init", spec.client, "--dry-run"]);
        const pyDry = runPythonCli(["init", spec.client, "--dry-run"]);
        assert.equal(tsDry.status, 0, tsDry.stderr);
        assert.equal(pyDry.status, 0, pyDry.stderr);
        assert.deepEqual(JSON.parse(tsDry.stdout), JSON.parse(pyDry.stdout));
      }

      // Cross-SDK merge & YAML overwrite parity on temp files
      const dir = mkdtempSync(join(tmpdir(), "dos-law-17-clients-parity-"));
      try {
        for (const [client, initialObj] of [
          ["opencode", { model: "claude-sonnet-4-5", mcp: { other: { type: "remote", url: "https://example.com/mcp" } } }],
          ["amazon-q", { mcpServers: { other: { type: "http", url: "https://example.com/mcp" } } }],
        ]) {
          const tsPath = join(dir, `ts-${client}.json`);
          const pyPath = join(dir, `py-${client}.json`);
          const initialRaw = JSON.stringify(initialObj, null, 2);
          writeFileSync(tsPath, initialRaw, "utf8");
          writeFileSync(pyPath, initialRaw, "utf8");

          const tsDryMerge = runTsCli(["init", client, "--write", tsPath, "--force", "--dry-run"]);
          const pyDryMerge = runPythonCli(["init", client, "--write", pyPath, "--force", "--dry-run"]);
          assert.equal(tsDryMerge.status, 0, tsDryMerge.stderr);
          assert.equal(pyDryMerge.status, 0, pyDryMerge.stderr);
          assert.equal(JSON.parse(tsDryMerge.stdout).action, "would_merge");
          assert.equal(JSON.parse(pyDryMerge.stdout).action, "would_merge");
          assert.deepEqual(
            JSON.parse(JSON.parse(tsDryMerge.stdout).content),
            JSON.parse(JSON.parse(pyDryMerge.stdout).content)
          );
          assert.equal(readFileSync(tsPath, "utf8"), initialRaw);
          assert.equal(readFileSync(pyPath, "utf8"), initialRaw);

          const tsMerge = runTsCli(["init", client, "--write", tsPath, "--force"]);
          const pyMerge = runPythonCli(["init", client, "--write", pyPath, "--force"]);
          assert.equal(tsMerge.status, 0, tsMerge.stderr);
          assert.equal(pyMerge.status, 0, pyMerge.stderr);
          assert.deepEqual(
            JSON.parse(readFileSync(tsPath, "utf8")),
            JSON.parse(readFileSync(pyPath, "utf8"))
          );
        }

        for (const yamlClient of ["goose", "continue"]) {
          const tsPath = join(dir, `ts-${yamlClient}.yaml`);
          const pyPath = join(dir, `py-${yamlClient}.yaml`);
          writeFileSync(tsPath, "# existing\n", "utf8");
          writeFileSync(pyPath, "# existing\n", "utf8");

          assert.equal(runTsCli(["init", yamlClient, "--write", tsPath]).status, 1);
          assert.equal(runPythonCli(["init", yamlClient, "--write", pyPath]).status, 1);

          assert.equal(runTsCli(["init", yamlClient, "--write", tsPath, "--force"]).status, 0);
          assert.equal(runPythonCli(["init", yamlClient, "--write", pyPath, "--force"]).status, 0);
          assert.equal(readFileSync(tsPath, "utf8"), readFileSync(pyPath, "utf8"));
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  );
});
