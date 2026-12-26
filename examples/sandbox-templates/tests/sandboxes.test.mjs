import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const __dirname = dirname(fileURLToPath(import.meta.url));
const SANDBOX_ROOT = resolve(__dirname, "..");
const REPO_ROOT = resolve(SANDBOX_ROOT, "..", "..");

const EXPECTED_TEMPLATE_IDS = [
  "legal-search-ts",
  "webhook-verifier-ts",
  "mcp-agent-inspector",
  "templates-and-vbhn",
];

function walkFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

async function runTemplateProcess(templateId, args = [], extraEnv = {}) {
  const scriptPath = join(SANDBOX_ROOT, templateId, "index.mjs");
  const env = {
    ...process.env,
    ...extraEnv,
  };
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [scriptPath, ...args], {
      cwd: join(SANDBOX_ROOT, templateId),
      env,
      timeout: 15_000,
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    return {
      code: typeof err.code === "number" ? err.code : 1,
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? err.message ?? "",
    };
  }
}

test("catalog.json defines all 4 templates with canonical StackBlitz and CodeSandbox links", () => {
  const catalogPath = join(SANDBOX_ROOT, "catalog.json");
  assert.ok(existsSync(catalogPath), "catalog.json must exist");
  const catalog = JSON.parse(readFileSync(catalogPath, "utf8"));

  assert.equal(catalog.schema_version, "1.0.0");
  assert.equal(catalog.sdk_version, "0.52.0");
  assert.ok(Array.isArray(catalog.templates), "catalog.templates must be an array");
  assert.equal(catalog.templates.length, 4, "catalog must define exactly 4 templates");

  const ids = catalog.templates.map((t) => t.id);
  assert.deepEqual(ids, EXPECTED_TEMPLATE_IDS);

  catalog.templates.forEach((tpl, idx) => {
    const scenario = String(idx + 1).padStart(2, "0");
    assert.equal(tpl.playwright_scenario, scenario);
    assert.ok(typeof tpl.title_en === "string" && tpl.title_en.length > 0);
    assert.ok(typeof tpl.title_vi === "string" && tpl.title_vi.length > 0);
    assert.ok(typeof tpl.description_en === "string" && tpl.description_en.length > 0);
    assert.ok(typeof tpl.description_vi === "string" && tpl.description_vi.length > 0);
    assert.equal(tpl.entry, `examples/sandbox-templates/${tpl.id}/index.mjs`);
    assert.ok(existsSync(join(REPO_ROOT, tpl.entry)), `Entry file missing: ${tpl.entry}`);
    assert.equal(
      tpl.stackblitz_url,
      `https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/${tpl.id}`
    );
    assert.equal(
      tpl.codesandbox_url,
      `https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/${tpl.id}/index.mjs`
    );
  });
});

test("every template has valid package.json (zero 3P deps, v0.52.0), .stackblitzrc, and sandbox.config.json", () => {
  for (const id of EXPECTED_TEMPLATE_IDS) {
    const dir = join(SANDBOX_ROOT, id);

    // package.json
    const pkgPath = join(dir, "package.json");
    assert.ok(existsSync(pkgPath), `${id}/package.json missing`);
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    assert.equal(pkg.private, true, `${id}/package.json must be private: true`);
    assert.equal(pkg.version, "0.52.0", `${id}/package.json version must stay 0.52.0`);
    assert.equal(pkg.license, "Apache-2.0", `${id}/package.json license must be Apache-2.0`);
    assert.equal(pkg.type, "module", `${id}/package.json type must be module`);
    assert.deepEqual(
      pkg.dependencies,
      { "@dos.ai/law": "^0.52.0" },
      `${id}/package.json must depend ONLY on @dos.ai/law ^0.52.0`
    );
    assert.equal(pkg.devDependencies, undefined, `${id}/package.json must have zero devDependencies`);
    assert.equal(pkg.scripts?.start, "node index.mjs --mock");
    assert.equal(pkg.scripts?.["start:live"], "node index.mjs");

    // .stackblitzrc
    const sbPath = join(dir, ".stackblitzrc");
    assert.ok(existsSync(sbPath), `${id}/.stackblitzrc missing`);
    const sb = JSON.parse(readFileSync(sbPath, "utf8"));
    assert.equal(sb.installDependencies, true);
    assert.equal(sb.startCommand, "npm start");
    assert.equal(sb.env?.DOS_LAW_BASE_URL, "https://api.dos.ai/v1/law");

    // sandbox.config.json
    const csbPath = join(dir, "sandbox.config.json");
    assert.ok(existsSync(csbPath), `${id}/sandbox.config.json missing`);
    const csb = JSON.parse(readFileSync(csbPath, "utf8"));
    assert.equal(csb.template, "node");
    assert.equal(csb.container?.node, "22");
  }
});

test("bilingual READMEs exist and entire sandbox-templates directory passes hygiene checks", () => {
  const readmeEnPath = join(SANDBOX_ROOT, "README.md");
  const readmeViPath = join(SANDBOX_ROOT, "README.vi.md");
  assert.ok(existsSync(readmeEnPath), "README.md must exist");
  assert.ok(existsSync(readmeViPath), "README.vi.md must exist");

  const readmeEn = readFileSync(readmeEnPath, "utf8");
  const readmeVi = readFileSync(readmeViPath, "utf8");
  assert.ok(readmeEn.includes("./README.vi.md"), "README.md must link to ./README.vi.md");
  assert.ok(readmeVi.includes("./README.md"), "README.vi.md must link to ./README.md");

  assert.ok(readmeEn.includes("22-tool"), "README.md must reference 22-tool MCP discovery");
  assert.ok(readmeVi.includes("22 công cụ"), "README.vi.md must reference 22 công cụ MCP discovery");
  assert.ok(
    /not.*legal.*advice/i.test(readmeEn),
    "README.md must include an explicit EN non-professional-advice disclaimer"
  );
  assert.ok(
    readmeVi.includes("không") && readmeVi.includes("tư vấn pháp lý"),
    "README.vi.md must include an explicit VI non-professional-advice disclaimer"
  );

  for (const id of EXPECTED_TEMPLATE_IDS) {
    assert.ok(readmeEn.includes(id), `README.md must reference ${id}`);
    assert.ok(readmeVi.includes(id), `README.vi.md must reference ${id}`);
  }

  const retiredHost = ["law", "dos", "ai"].join(".");
  const forbiddenTenant = ["tenant", "org", "id"].join("_");
  const realKeyRe = new RegExp(`${["dos", "sk"].join("_")}_[A-Za-z0-9]{16,}`);

  for (const fullPath of walkFiles(SANDBOX_ROOT)) {
    const rel = relative(SANDBOX_ROOT, fullPath).replace(/\\/g, "/");
    assert.ok(!rel.includes("node_modules/"), `Forbidden node_modules artifact: ${rel}`);
    assert.ok(!rel.includes("dist/"), `Forbidden dist artifact: ${rel}`);
    const content = readFileSync(fullPath, "utf8");
    assert.ok(!content.includes(retiredHost), `Retired host found in ${rel}`);
    assert.ok(!content.includes(forbiddenTenant), `Forbidden tenant field found in ${rel}`);
    assert.ok(!realKeyRe.test(content), `Potential real API key found in ${rel}`);
  }
});

test("Template 01 (legal-search-ts) runs --mock end-to-end with EvidencePack, q guard, and degraded warning", async () => {
  const res = await runTemplateProcess("legal-search-ts", ["--mock"]);
  assert.equal(res.code, 0, `Expected exit 0, got ${res.code}: ${res.stderr}`);

  const output = JSON.parse(res.stdout);
  assert.equal(output.template, "legal-search-ts");
  assert.equal(output.mode, "mock");
  assert.equal(output.search_demo.answer_mode, "grounded_strict");
  assert.ok(output.search_demo.citation_count >= 2);
  assert.equal(output.catalog_q_validation.min_length, 1);
  assert.equal(output.catalog_q_validation.max_length, 160);
  assert.equal(output.catalog_q_validation.trimmed_query, "hóa đơn điện tử");
  assert.equal(output.catalog_q_validation.oversized_rejected_pre_http, true);
  assert.equal(output.catalog_degraded_demo.degraded, true);
  assert.equal(output.catalog_degraded_demo.no_store_header_present, true);
  assert.ok(output.catalog_degraded_demo.warnings.length >= 1);
});

test("Template 02 (webhook-verifier-ts) runs --mock end-to-end with valid, replay, tampered, and expired checks", async () => {
  const res = await runTemplateProcess("webhook-verifier-ts", ["--mock"]);
  assert.equal(res.code, 0, `Expected exit 0, got ${res.code}: ${res.stderr}`);

  const output = JSON.parse(res.stdout);
  assert.equal(output.template, "webhook-verifier-ts");
  assert.equal(output.mode, "mock");
  assert.equal(output.signature_prefix, "v1=");
  assert.equal(output.deliveries.valid.status, 200);
  assert.equal(output.deliveries.valid.body.accepted, true);
  assert.equal(output.deliveries.replay.status, 409);
  assert.equal(output.deliveries.replay.body.code, "WEBHOOK_REPLAY_DETECTED");
  assert.equal(output.deliveries.tampered.status, 401);
  assert.equal(output.deliveries.tampered.body.code, "WEBHOOK_SIGNATURE_INVALID");
  assert.equal(output.deliveries.expired.status, 401);
  assert.equal(output.deliveries.expired.body.code, "WEBHOOK_REPLAY_EXPIRED");
});

test("Template 03 (mcp-agent-inspector) runs --mock end-to-end with 22 tools, 10 safe calls (including HS/TTHC), EN/VI disclaimer, and never calls subscribe_changes", async () => {
  const res = await runTemplateProcess("mcp-agent-inspector", ["--mock"]);
  assert.equal(res.code, 0, `Expected exit 0, got ${res.code}: ${res.stderr}`);

  const output = JSON.parse(res.stdout);
  assert.equal(output.template, "mcp-agent-inspector");
  assert.equal(output.mode, "mock");
  assert.equal(output.protocol_version, "2025-03-26");
  assert.equal(output.tools_discovered_count, 22);
  for (const tool of ["search_hs_codes", "get_hs_tariff", "search_procedures", "get_procedure"]) {
    assert.ok(
      output.tools_discovered.includes(tool),
      `tools_discovered must include ${tool}`
    );
  }
  assert.equal(output.safe_read_only_calls_count, 10);
  const calledNames = output.safe_read_only_calls.map((c) => c.tool);
  for (const tool of ["search_hs_codes", "get_hs_tariff", "search_procedures", "get_procedure"]) {
    assert.ok(
      calledNames.includes(tool),
      `safe_read_only_calls must execute ${tool}`
    );
  }
  assert.ok(output.safe_read_only_calls.every((c) => c.ok === true && c.read_only === true));
  assert.equal(output.subscribe_changes_called, false);
  assert.ok(output.mutating_tools_blocked.includes("subscribe_changes"));
  assert.ok(typeof output.disclaimer?.en === "string" && /not legal/i.test(output.disclaimer.en));
  assert.ok(
    typeof output.disclaimer?.vi === "string" && output.disclaimer.vi.includes("tư vấn pháp lý")
  );
});

test("Template 04 (templates-and-vbhn) runs --mock end-to-end with .docx export, ELI/AKN URI validator, and VBHN walkthrough", async () => {
  const res = await runTemplateProcess("templates-and-vbhn", ["--mock"]);
  assert.equal(res.code, 0, `Expected exit 0, got ${res.code}: ${res.stderr}`);

  const output = JSON.parse(res.stdout);
  assert.equal(output.template, "templates-and-vbhn");
  assert.equal(output.mode, "mock");
  assert.equal(output.curated_template_demo.template_id_valid, true);
  assert.equal(output.curated_template_demo.docx_path_valid, true);
  assert.equal(output.curated_template_demo.docx_download_check.downloaded, true);
  assert.equal(output.curated_template_demo.docx_download_check.zip_magic_valid, true);

  const validUris = output.canonical_uri_validator.filter((u) => u.valid);
  const invalidUris = output.canonical_uri_validator.filter((u) => !u.valid);
  assert.equal(validUris.length, 3);
  assert.equal(invalidUris.length, 2);

  const vbhnEntry = output.vbhn_walkthrough.find((v) => v.doc_uri.startsWith("vn/vbhn/"));
  const operativeEntry = output.vbhn_walkthrough.find((v) => v.doc_uri.startsWith("vn/nd/"));
  assert.equal(vbhnEntry?.is_consolidated_vbhn, true);
  assert.equal(vbhnEntry?.classification, "editorial_consolidated_reference");
  assert.equal(operativeEntry?.is_consolidated_vbhn, false);
  assert.equal(operativeEntry?.classification, "operative_statute");
});

test("all 4 templates redact secrets from stdout and stderr", async () => {
  const syntheticApiKey = ["dos", "sk", "synthetic", "secret9876543210"].join("_");
  const syntheticWebhookSecret = ["whsec", "synthetic", "webhook", "9876543210"].join("_");

  for (const id of EXPECTED_TEMPLATE_IDS) {
    const res = await runTemplateProcess(id, ["--mock"], {
      DOS_API_KEY: syntheticApiKey,
      DOS_WEBHOOK_SECRET: syntheticWebhookSecret,
    });
    assert.equal(res.code, 0, `${id} failed with synthetic secrets: ${res.stderr}`);
    assert.ok(!res.stdout.includes(syntheticApiKey), `${id} leaked DOS_API_KEY to stdout`);
    assert.ok(!res.stderr.includes(syntheticApiKey), `${id} leaked DOS_API_KEY to stderr`);
    assert.ok(
      !res.stdout.includes(syntheticWebhookSecret),
      `${id} leaked DOS_WEBHOOK_SECRET to stdout`
    );
    assert.ok(
      !res.stderr.includes(syntheticWebhookSecret),
      `${id} leaked DOS_WEBHOOK_SECRET to stderr`
    );
  }
});

test("all 4 templates reject non-loopback http:// URLs before any network call", async () => {
  const syntheticApiKey = ["dos", "sk", "synthetic", "livecheck123456"].join("_");
  const syntheticWebhookSecret = ["whsec", "synthetic", "livecheck123456"].join("_");

  for (const id of EXPECTED_TEMPLATE_IDS) {
    const res = await runTemplateProcess(id, [], {
      DOS_API_KEY: syntheticApiKey,
      DOS_WEBHOOK_SECRET: syntheticWebhookSecret,
      DOS_LAW_BASE_URL: "http://api.example.com/v1/law",
      DOS_LAW_MCP_URL: "http://api.example.com/mcp/law",
    });
    assert.notEqual(res.code, 0, `${id} must reject non-loopback http:// URL`);
    assert.match(
      res.stderr,
      /Unsafe DOS_LAW_(?:BASE|MCP)_URL/i,
      `${id} stderr should report unsafe URL rejection`
    );
    assert.ok(!res.stderr.includes(syntheticApiKey), `${id} leaked API key in error output`);
  }
});

test("all 4 templates reject embedded credentials in configured URLs", async () => {
  const syntheticApiKey = ["dos", "sk", "synthetic", "livecheck123456"].join("_");
  const syntheticWebhookSecret = ["whsec", "synthetic", "livecheck123456"].join("_");

  for (const id of EXPECTED_TEMPLATE_IDS) {
    const res = await runTemplateProcess(id, [], {
      DOS_API_KEY: syntheticApiKey,
      DOS_WEBHOOK_SECRET: syntheticWebhookSecret,
      DOS_LAW_BASE_URL: "https://user:pass@api.dos.ai/v1/law",
      DOS_LAW_MCP_URL: "https://user:pass@api.dos.ai/mcp/law",
    });
    assert.notEqual(res.code, 0, `${id} must reject embedded credentials in URL`);
    assert.match(res.stderr, /embedded credentials/i);
  }
});

test("mcp-agent-inspector SDK branch handles DosLawMcpClient.listTools() returning { tools: [...] }", async () => {
  const mcpMod = await import(join(SANDBOX_ROOT, "mcp-agent-inspector", "index.mjs"));
  const calledTools = [];

  class FakeDosLawMcpClient {
    async initialize() {
      return { protocolVersion: "2025-03-26" };
    }
    async listTools() {
      // Matches sdks/typescript/src/mcp.ts DosLawMcpClient.listTools() return shape
      return {
        tools: mcpMod.CANONICAL_MCP_TOOLS.map((name) => ({ name })),
      };
    }
    async callTool(name) {
      calledTools.push(name);
      return { isError: false, content: [] };
    }
  }

  const report = await mcpMod.runSandbox({
    mock: true,
    sdkLoader: async () => ({
      source: "@dos.ai/law",
      DosLawMcpClient: FakeDosLawMcpClient,
    }),
  });

  assert.equal(report.sdk_source, "@dos.ai/law");
  assert.equal(report.protocol_version, "2025-03-26");
  assert.equal(report.tools_discovered_count, 22);
  assert.equal(report.safe_read_only_calls_count, 10);
  assert.equal(report.subscribe_changes_called, false);
  assert.equal(calledTools.length, 10);
  assert.ok(!calledTools.includes("subscribe_changes"));
});

test("BoundedReplayGuard fails closed when full of unexpired entries", async () => {
  const whMod = await import(join(SANDBOX_ROOT, "webhook-verifier-ts", "index.mjs"));
  const guard = new whMod.BoundedReplayGuard({ ttlSeconds: 300, maxEntries: 2 });
  const now = 1_700_000_000_000;

  assert.equal(guard.checkAndRemember("id-1", now).accepted, true);
  assert.equal(guard.checkAndRemember("id-2", now).accepted, true);
  const overflow = guard.checkAndRemember("id-3", now);
  assert.equal(overflow.accepted, false);
  assert.equal(overflow.reason, "replay_guard_capacity_exceeded");
  // Original unexpired entry must still be rejected if replayed
  assert.equal(guard.checkAndRemember("id-1", now + 1000).accepted, false);
});

