import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  CANONICAL_22_TOOLS_FALLBACK,
  FREE_TOOL_NAMES,
  PAID_TOOL_NAMES,
  guardToolInvocation,
  loadCanonicalToolManifest,
  runConformanceSuite,
} from "../examples/mcp-conformance-harness/src/harness.mjs";
import { startMockMcpServer } from "../examples/mcp-conformance-harness/src/mock-mcp-server.mjs";
import {
  formatJsonReport,
  formatJunitXmlReport,
  formatMarkdownReport,
} from "../examples/mcp-conformance-harness/src/reporters.mjs";
import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_MCP_ENDPOINT,
  MCP_PROTOCOL_VERSION,
  validateMcpEndpointUrl,
  validateWebhookUrl,
} from "../examples/mcp-conformance-harness/src/security.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "mcp-conformance-harness");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const HARDCODED_SECRET_RE = /\bdos_sk_[A-Za-z0-9]{20,}\b/;
const UNSAFE_DOM_RE = /\.innerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b/;

const REQUIRED_FILES = [
  "package.json",
  ".env.example",
  "README.md",
  "README.vi.md",
  "src/canonical-tools-fallback.mjs",
  "src/security.mjs",
  "src/harness.mjs",
  "src/mock-mcp-server.mjs",
  "src/reporters.mjs",
  "src/cli.mjs",
  "test/mcp-conformance-harness.test.mjs",
];

function collectFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

describe("examples/mcp-conformance-harness repo-level contract (Issue #602)", () => {
  it("contains all required starter files and valid zero-dependency manifest pinned at 0.52.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/mcp-conformance-harness/${rel}`
      );
    }

    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.name, "dos-law-mcp-conformance-harness");
    assert.equal(pkg.version, "0.52.0");
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.match(pkg.engines?.node || "", />=20/);
    assert.equal(
      Object.keys(pkg.dependencies || {}).length,
      0,
      "Starter must have zero runtime dependencies"
    );
    assert.equal(
      Object.keys(pkg.devDependencies || {}).length,
      0,
      "Starter must have zero devDependencies"
    );
  });

  it("enforces hygiene (zero retired hosts, hardcoded secrets, or unsafe DOM sinks) and bilingual EN/VI disclaimers", () => {
    const files = collectFiles(STARTER_DIR);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      assert.ok(!RETIRED_HOST_RE.test(text), `Retired host found in ${file}`);
      assert.ok(!HARDCODED_SECRET_RE.test(text), `Possible hardcoded secret found in ${file}`);
      if (/\.(?:mjs|js|ts|html)$/i.test(file)) {
        assert.ok(!UNSAFE_DOM_RE.test(text), `Unsafe DOM HTML injection API found in ${file}`);
      }
    }

    const readmeEn = readFileSync(join(STARTER_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(STARTER_DIR, "README.vi.md"), "utf8");

    for (const token of [
      "https://api.dos.ai/mcp/law",
      "https://luat.app/",
      "https://dichvucong.gov.vn/",
      "2025-03-26",
      "168/2025/NĐ-CP",
      "1.001193",
      "1.004602",
    ]) {
      assert.ok(readmeEn.includes(token), `README.md missing ${token}`);
      assert.ok(readmeVi.includes(token), `README.vi.md missing ${token}`);
    }

    assert.match(readmeEn, /Not legal advice/i);
    assert.match(readmeEn, /not tax advice/i);
    assert.match(readmeEn, /not professional advice/i);
    assert.match(readmeVi, /Không phải tư vấn pháp lý/i);
    assert.match(readmeVi, /tư vấn thuế/i);
    assert.match(readmeVi, /tư vấn chuyên môn/i);
  });

  it("maintains exact 1:1 22-tool parity (17 Free + 5 Paid) with canonical mcp/tools.json", () => {
    const canonicalJson = JSON.parse(readFileSync(join(REPO_ROOT, "mcp", "tools.json"), "utf8"));
    assert.equal(canonicalJson.protocolVersion, MCP_PROTOCOL_VERSION);
    assert.equal(canonicalJson.endpoint, DEFAULT_MCP_ENDPOINT);
    assert.equal(canonicalJson.tools.length, 22);

    const loaded = loadCanonicalToolManifest();
    assert.equal(loaded.source, "mcp/tools.json");
    assert.equal(loaded.tools.length, 22);
    assert.equal(FREE_TOOL_NAMES.length, 17);
    assert.equal(PAID_TOOL_NAMES.length, 5);
    assert.equal(CANONICAL_22_TOOLS_FALLBACK.length, 22);

    assert.deepEqual(
      canonicalJson.tools.map((t) => t.name),
      CANONICAL_22_TOOLS_FALLBACK.map((t) => t.name)
    );

    const loadedFallback = loadCanonicalToolManifest({ forceFallback: true });
    assert.equal(loadedFallback.source, "built-in-fallback");
    assert.equal(loadedFallback.tools.length, 22);

    for (const tool of canonicalJson.tools) {
      const fb = CANONICAL_22_TOOLS_FALLBACK.find((t) => t.name === tool.name);
      const fbLoaded = loadedFallback.tools.find((t) => t.name === tool.name);
      assert.ok(fb, `Fallback missing tool ${tool.name}`);
      assert.deepEqual(
        fb.required,
        tool.inputSchema?.required ?? [],
        `Fallback required schema mismatch for ${tool.name}`
      );
      assert.deepEqual(
        fb.inputSchema,
        tool.inputSchema,
        `CANONICAL_22_TOOLS_FALLBACK inputSchema mismatch for ${tool.name}`
      );
      assert.deepEqual(
        fbLoaded.inputSchema,
        tool.inputSchema,
        `Standalone fallback loaded inputSchema mismatch for ${tool.name}`
      );
      assert.ok(
        !("tenant_org_id" in (tool.inputSchema?.properties ?? {})),
        `${tool.name} must never expose tenant_org_id`
      );
    }
  });

  it("passes end-to-end offline conformance (JSON + SSE), emits valid JUnit XML, and fails closed on injected faults", async () => {
    assert.equal(validateMcpEndpointUrl("https://api.dos.ai/mcp/law"), "https://api.dos.ai/mcp/law");
    assert.throws(() => validateWebhookUrl("http://169.254.169.254/latest/meta-data/"));
    assert.equal(
      guardToolInvocation("subscribe_changes", { domains: ["tax"] }, { ownerConfirmed: false }).allowed,
      false
    );

    const mock = await startMockMcpServer({ transportMode: "sse" });
    try {
      const report = await runConformanceSuite({
        endpoint: mock.url,
        allowLoopback: true,
        asOfDate: "2026-07-01",
        mode: "offline",
        transportMode: "sse",
      });
      assert.equal(report.passed, true);
      assert.equal(report.parity.discoveredCount, 22);
      assert.equal(report.parity.freeCount, 17);
      assert.equal(report.parity.paidCount, 5);
      assert.equal(report.disclaimer.en, BILINGUAL_DISCLAIMER.en);
      assert.equal(report.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);

      const jsonReport = JSON.parse(formatJsonReport(report));
      assert.equal(jsonReport.passed, true);
      const mdReport = formatMarkdownReport(report);
      assert.ok(mdReport.includes("MCP 2025-03-26 Conformance Report — PASS"));
      const junitReport = formatJunitXmlReport(report);
      assert.ok(junitReport.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
      assert.ok(junitReport.includes('failures="0"'));
    } finally {
      await mock.close();
    }

    // Prove fail-closed on dropped tool + tenant_org_id leak
    const broken = await startMockMcpServer({
      faults: { dropTools: ["get_hs_tariff"], acceptTenantOrgIdInArgs: true },
    });
    try {
      const failReport = await runConformanceSuite({
        endpoint: broken.url,
        allowLoopback: true,
        mode: "offline",
        asOfDate: "2026-07-01",
      });
      assert.equal(failReport.passed, false);
      assert.ok(failReport.summary.failed >= 2);
    } finally {
      await broken.close();
    }

    // Prove standalone fallback mode catches nested constraint drift (search_laws.year.maximum 2100 -> 2000)
    const drifted = await startMockMcpServer({
      faults: {
        mutateToolSchema: (name, schema) => {
          if (name === "search_laws") schema.properties.year.maximum = 2000;
        },
      },
    });
    try {
      const driftReport = await runConformanceSuite({
        endpoint: drifted.url,
        allowLoopback: true,
        mode: "offline",
        forceFallbackManifest: true,
        asOfDate: "2026-07-01",
      });
      assert.equal(driftReport.passed, false);
      assert.equal(
        driftReport.checks.find((c) => c.id === "mcp.tools_list.required_schemas").status,
        "fail"
      );
    } finally {
      await drifted.close();
    }

    // Prove SSE bidirectional server ping request with colliding id passes conformance
    const sseColliding = await startMockMcpServer({
      transportMode: "sse",
      faults: {
        prependServerRequestOnMethods: ["tools/list"],
        prependServerRequestMethod: "ping",
      },
    });
    try {
      const sseReport = await runConformanceSuite({
        endpoint: sseColliding.url,
        allowLoopback: true,
        mode: "offline",
        transportMode: "sse",
        asOfDate: "2026-07-01",
      });
      assert.equal(sseReport.passed, true);
      assert.equal(sseReport.parity.discoveredCount, 22);
    } finally {
      await sseColliding.close();
    }
  });
});
