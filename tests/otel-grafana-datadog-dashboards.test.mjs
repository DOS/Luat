/**
 * Repo-level contract & hygiene test suite for
 * `examples/otel-grafana-datadog-dashboards/` (Issue #626).
 *
 * Verifies:
 * 1. Exact required file layout and zero-dependency `package.json` @ `0.55.0`
 *    (matching `sdks/typescript/package.json`), `Apache-2.0`, Node.js >= 20 ESM.
 * 2. Zero retired `law.dos.ai` hosts, zero `tenant_org_id`, zero real
 *    `dos_sk_*` / `dos_ag_*` keys, zero obsolete TTHC codes (`1.007410`,
 *    `1.004567`, `1.004912`), and strict Closed-Core boundary hygiene.
 * 3. Bilingual `README.md` & `README.vi.md` parity with canonical EN & VI
 *    non-legal/non-tax/non-professional advice disclaimers and observability anchors.
 * 4. Exact 1:1 22-tool parity (17 Free Read + 5 Paid) against `mcp/tools.json`
 *    across Grafana dashboard, Prometheus SLO alerts, and Datadog dashboard.
 * 5. End-to-end offline validator + loopback OTLP GenAI SemConv emitter verification.
 *
 * Run: `node --test tests/otel-grafana-datadog-dashboards.test.mjs`
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildOtlpMetricsPayload,
  buildOtlpTracePayload,
  emitSyntheticTelemetry,
  parseTraceparent,
} from "../examples/otel-grafana-datadog-dashboards/src/otlp-emitter.mjs";
import {
  BILINGUAL_DISCLAIMER,
  FREE_MCP_TOOLS,
  PAID_MCP_TOOLS,
  redactSecrets,
  validateOtlpEndpoint,
} from "../examples/otel-grafana-datadog-dashboards/src/security.mjs";
import { validateObservabilityPack } from "../examples/otel-grafana-datadog-dashboards/src/validator.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const PACK_DIR = join(REPO_ROOT, "examples", "otel-grafana-datadog-dashboards");

const REQUIRED_FILES = [
  "package.json",
  ".env.example",
  "README.md",
  "README.vi.md",
  "otel/otel-collector-config.yaml",
  "grafana/dos-law-mcp-overview.dashboard.json",
  "grafana/prometheus-slo-alerts.yaml",
  "datadog/dos-law-mcp-dashboard.json",
  "datadog/monitors.json",
  "src/security.mjs",
  "src/validator.mjs",
  "src/otlp-emitter.mjs",
  "src/cli.mjs",
  "test/otel-observability-pack.test.mjs",
];

const EN_DISCLAIMER =
  "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.";

const VI_DISCLAIMER =
  "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.";

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const REAL_API_KEY_RE =
  /\b(?:dos_sk|dos_ag)_(?!\[REDACTED\]|replace_me\b|test_|mock_|loopback_|unconfigured_|example|placeholder|demo_)[A-Za-z0-9_.-]{12,}/i;
const OBSOLETE_TTHC_CODE_RE = /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/;
const CLOSED_CORE_INFRA_RE =
  /\b(?:supabase|cloud\s*run|drizzle-orm|CREATE\s+TABLE|gcloud\s+run|postgresql:\/\/|PGPASSWORD)\b/i;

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

describe("OpenTelemetry GenAI, Grafana & Datadog MCP Observability Pack — Repo Contract (Issue #626)", () => {
  it("ships all required files and zero-dependency package.json at 0.55.0 (Node.js >= 20 ESM)", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(PACK_DIR, rel)),
        `Missing required file: examples/otel-grafana-datadog-dashboards/${rel}`
      );
    }

    const tsPkg = JSON.parse(readFileSync(join(REPO_ROOT, "sdks/typescript/package.json"), "utf8"));
    const pkg = JSON.parse(readFileSync(join(PACK_DIR, "package.json"), "utf8"));

    assert.equal(pkg.version, tsPkg.version);
    assert.equal(pkg.version, "0.55.0");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(pkg.private, true);
    assert.equal(pkg.type, "module");
    assert.equal(pkg.engines?.node, ">=20.0.0");
    assert.deepEqual(pkg.dependencies, {});
    assert.deepEqual(pkg.devDependencies, {});

    const envExample = readFileSync(join(PACK_DIR, ".env.example"), "utf8");
    for (const key of [
      "DOS_MCP_UPSTREAM_URL=https://api.dos.ai/mcp/law",
      "MCP_PROTOCOL_VERSION=2025-03-26",
      "DOS_API_KEY=",
      "OTEL_EXPORTER_OTLP_ENDPOINT=",
      "OTEL_SERVICE_NAME=dos-law-mcp-gateway",
      "DD_API_KEY=",
    ]) {
      assert.ok(envExample.includes(key), `.env.example missing ${key}`);
    }
  });

  it("enforces zero retired hosts, zero tenant_org_id, zero real keys, zero obsolete TTHC codes, and Closed-Core boundary", () => {
    for (const fullPath of collectFiles(PACK_DIR)) {
      const rel = relative(REPO_ROOT, fullPath).replace(/\\/g, "/");
      const content = readFileSync(fullPath, "utf8");
      assert.ok(!RETIRED_HOST_RE.test(content), `Retired host law.dos.ai found in ${rel}`);
      assert.ok(!TENANT_ORG_ID_RE.test(content), `Server-bound tenant_org_id found in ${rel}`);
      assert.equal(content.match(REAL_API_KEY_RE), null, `Possible real secret key found in ${rel}`);
      assert.ok(!OBSOLETE_TTHC_CODE_RE.test(content), `Obsolete TTHC code found in ${rel}`);
      assert.ok(
        !CLOSED_CORE_INFRA_RE.test(content),
        `Closed-Core backend infrastructure reference found in ${rel}`
      );
    }
  });

  it("enforces bilingual README.md and README.vi.md parity with canonical EN & VI disclaimers and anchors", () => {
    const enReadme = readFileSync(join(PACK_DIR, "README.md"), "utf8");
    const viReadme = readFileSync(join(PACK_DIR, "README.vi.md"), "utf8");

    assert.ok(enReadme.includes("./README.vi.md"), "README.md missing switcher to ./README.vi.md");
    assert.ok(viReadme.includes("./README.md"), "README.vi.md missing switcher to ./README.md");

    for (const doc of [enReadme, viReadme]) {
      assert.ok(doc.includes(EN_DISCLAIMER), "Missing canonical EN disclaimer");
      assert.ok(doc.includes(VI_DISCLAIMER), "Missing canonical VI disclaimer");
      assert.ok(doc.includes("https://api.dos.ai/mcp/law"));
      assert.ok(doc.includes("2025-03-26"));
      assert.ok(doc.includes("gen_ai.operation.name"));
      assert.ok(doc.includes("mcp.tool.name"));
      assert.ok(doc.includes("dos.law.decision"));
      assert.ok(doc.includes("traceparent"));
      assert.ok(doc.includes("01/2021/NĐ-CP"));
      assert.ok(doc.includes("168/2025/NĐ-CP"));
      assert.ok(doc.includes("2025-07-01"));
      assert.ok(doc.includes("VBHN"));
      assert.ok(doc.includes("dos_sk_*"));
      assert.ok(doc.includes("dos_ag_*"));
    }

    assert.equal(BILINGUAL_DISCLAIMER.en, EN_DISCLAIMER);
    assert.equal(BILINGUAL_DISCLAIMER.vi, VI_DISCLAIMER);
  });

  it("verifies 1:1 25-tool parity (20 Free + 5 Paid) against mcp/tools.json, security guards, and offline OTLP roundtrip", async () => {
    const mcpManifest = JSON.parse(readFileSync(join(REPO_ROOT, "mcp/tools.json"), "utf8"));
    const manifestToolNames = mcpManifest.tools.map((t) => t.name);
    assert.equal(manifestToolNames.length, 25);
    assert.equal(FREE_MCP_TOOLS.length, 20);
    assert.equal(PAID_MCP_TOOLS.length, 5);
    assert.deepEqual(
      [...FREE_MCP_TOOLS, ...PAID_MCP_TOOLS].sort(),
      [...manifestToolNames].sort()
    );

    const validation = validateObservabilityPack({
      packDir: PACK_DIR,
      mcpToolsPath: join(REPO_ROOT, "mcp/tools.json"),
    });
    assert.equal(validation.ok, true, `Observability pack validation failed: ${validation.errors.join("; ")}`);
    assert.equal(validation.summary.assets_passed, 5);
    assert.equal(validation.tool_parity.total_tools, 25);

    // SSRF & secret redaction invariants
    assert.equal(
      validateOtlpEndpoint("https://otlp.datadoghq.com", { signal: "traces" }),
      "https://otlp.datadoghq.com/v1/traces"
    );
    assert.throws(() => validateOtlpEndpoint("https://169.254.169.254"), /SSRF guard/i);
    assert.throws(() => validateOtlpEndpoint("http://otel.example.com"), /SSRF guard/i);

    const scrubbed = redactSecrets(
      "Authorization: Bearer dos_sk_mock_001122334455 dos_ag_mock_667788990011 signing_secret_once=whsec_mock_abcdef"
    );
    assert.equal(scrubbed.includes("dos_sk_mock_001122334455"), false);
    assert.equal(scrubbed.includes("dos_ag_mock_667788990011"), false);
    assert.equal(scrubbed.includes("whsec_mock_abcdef"), false);

    // GenAI OTLP payloads + offline loopback verification
    const traces = buildOtlpTracePayload(undefined, { asOfDate: "2025-07-01" });
    assert.equal(traces.spanCount, 6);
    assert.ok(parseTraceparent(traces.traceparent));

    const metrics = buildOtlpMetricsPayload(undefined, { asOfDate: "2025-07-01" });
    assert.equal(metrics.metricCount, 7);

    const loopback = await emitSyntheticTelemetry({ offline: true, asOfDate: "2025-07-01" });
    assert.equal(loopback.ok, true);
    assert.equal(loopback.loopback_verified.trace_batches_received, 1);
    assert.equal(loopback.loopback_verified.metric_batches_received, 1);
    assert.equal(loopback.loopback_verified.traceparent_matched, true);
  });
});
