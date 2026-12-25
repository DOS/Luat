/**
 * Comprehensive unit, security, loopback OTLP, and CLI subprocess test suite
 * for `examples/otel-grafana-datadog-dashboards/`.
 *
 * Run: `node --test test/otel-observability-pack.test.mjs`
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { parseCliArgs, runCli, selectCredentialsForEndpoint } from "../src/cli.mjs";
import {
  GEN_AI_SYSTEM,
  OtlpEmitter,
  buildDefaultSyntheticScenarios,
  buildOtlpMetricsPayload,
  buildOtlpTracePayload,
  createLoopbackOtlpReceiver,
  createTraceContext,
  emitSyntheticTelemetry,
  parseTraceparent,
} from "../src/otlp-emitter.mjs";
import {
  BILINGUAL_DISCLAIMER,
  CANONICAL_MCP_TOOLS,
  FREE_MCP_TOOLS,
  HttpPayloadTooLargeError,
  MCP_PROTOCOL_VERSION,
  PACKAGE_VERSION,
  PAID_MCP_TOOLS,
  hasUnredactedSecret,
  isValidIsoDate,
  redactSecrets,
  resolveAsOfDate,
  safeFetchJson,
  validateOtlpEndpoint,
} from "../src/security.mjs";
import {
  DEFAULT_PACK_DIR,
  lintYamlStructure,
  loadCanonicalToolCatalog,
  validateDatadogDashboard,
  validateDatadogMonitors,
  validateGrafanaDashboard,
  validateObservabilityPack,
  validateOtelCollectorConfig,
  validatePrometheusSloAlerts,
} from "../src/validator.mjs";

const PACK_DIR = resolve(fileURLToPath(new URL("..", import.meta.url)));

function listenEphemeral(server) {
  return new Promise((resolvePort, rejectPort) => {
    server.once("error", rejectPort);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", rejectPort);
      resolvePort(server.address().port);
    });
  });
}

function closeServer(server) {
  return new Promise((resolveClose) => server.close(() => resolveClose()));
}

describe("1. Security — SSRF guards, secret redaction, redirect blocking & 413 body caps", () => {
  it("validates remote HTTPS OTLP endpoints and normalizes signal paths", () => {
    assert.equal(
      validateOtlpEndpoint("https://otel.example.com/otlp/", { signal: "base" }),
      "https://otel.example.com/otlp"
    );
    assert.equal(
      validateOtlpEndpoint("https://otel.example.com/otlp/v1/traces", { signal: "traces" }),
      "https://otel.example.com/otlp/v1/traces"
    );
    assert.equal(
      validateOtlpEndpoint("https://otel.example.com/otlp/v1/traces", { signal: "metrics" }),
      "https://otel.example.com/otlp/v1/metrics"
    );
    assert.equal(
      validateOtlpEndpoint("http://127.0.0.1:4318", { allowLoopbackHttp: true, signal: "traces" }),
      "http://127.0.0.1:4318/v1/traces"
    );
    assert.equal(
      validateOtlpEndpoint("http://otel.monitoring.svc.cluster.local:4318", {
        allowClusterLocalHttp: true,
        signal: "metrics",
      }),
      "http://otel.monitoring.svc.cluster.local:4318/v1/metrics"
    );
    assert.equal(
      validateOtlpEndpoint("https://otel.monitoring.svc.cluster.local:4318", {
        allowClusterLocalHttp: true,
        signal: "traces",
      }),
      "https://otel.monitoring.svc.cluster.local:4318/v1/traces"
    );
  });

  it("blocks private IPs, metadata hosts, single-label hosts, IDN traversal, port 0, loopback without opt-in, plaintext HTTP, and userinfo", () => {
    const blocked = [
      "",
      "http://127.0.0.1:4318",
      "https://127.0.0.1:4318",
      "http://localhost:4318",
      "http://[::1]:4318",
      "http://otel.example.com/v1/traces",
      "https://kubernetes/api/v1",
      "https://vault:8200/v1/sys/health",
      "https://otel.example.com:0/v1/traces",
      "https://bücher.example/a/../secret",
      "https://otel.example.com/%252e%252e/admin",
      "https://otel.example.com/v1/./traces",
      "https://10.0.0.1/v1/traces",
      "https://172.16.0.5/v1/traces",
      "https://192.168.1.10/v1/traces",
      "https://192.0.2.10/v1/traces",
      "https://198.18.0.1/v1/traces",
      "https://100.64.0.1/v1/traces",
      "https://169.254.169.254/latest/meta-data",
      "https://0.0.0.0/v1/traces",
      "https://[::ffff:169.254.169.254]/v1/traces",
      "https://[fe80::1]/v1/traces",
      "https://[fc00::1]/v1/traces",
      "https://[::]/v1/traces",
      "https://metadata.google.internal/computeMetadata/v1",
      "https://metadata.goog/",
      "https://metadata.azure.internal/",
      "https://collector.internal/v1/traces",
      "https://user:pass@otel.example.com/v1/traces",
      "https://otel.example.com/v1/traces?token=abc",
      "https://otel.example.com/v1/traces#frag",
      "https://otel.example.com/v1/../admin",
      "https://otel.example.com/%2e%2e/admin",
      "file:///etc/passwd",
      "ftp://otel.example.com/v1/traces",
      "https://otel.example.com/v1/traces\r\nX-Injected: 1",
    ];

    for (const url of blocked) {
      assert.throws(
        () => validateOtlpEndpoint(url),
        /SSRF guard/i,
        `Expected SSRF guard to block: ${JSON.stringify(url)}`
      );
    }

    assert.throws(
      () => validateOtlpEndpoint("http://otel.monitoring.svc.cluster.local:4318"),
      /SSRF guard/i
    );
    // Block non-OTLP ports on loopback (e.g., Redis 6379) and cluster-local (e.g., port 80)
    assert.throws(
      () => validateOtlpEndpoint("http://127.0.0.1:6379", { allowLoopbackHttp: true }),
      /SSRF guard/i
    );
    assert.throws(
      () =>
        validateOtlpEndpoint("http://attacker.svc.cluster.local:80", {
          allowClusterLocalHttp: true,
        }),
      /SSRF guard/i
    );
    // Refuse to transmit credentials over cleartext HTTP to cluster-local hosts
    assert.throws(
      () =>
        new OtlpEmitter({
          endpoint: "http://otel.monitoring.svc.cluster.local:4318",
          bearerToken: "secret_token_should_not_go_over_http",
          allowClusterLocalHttp: true,
        }),
      /cleartext HTTP/i
    );
  });

  it("deeply redacts dos_sk_*, dos_ag_*, Authorization, X-Api-Key, signing_secret_once, whsec_*, and taxpayer MST", () => {
    const sample = {
      headerLine: "Authorization: Bearer dos_sk_mock_alpha1234567890",
      nonBearerAuth: "Authorization: ApiKey custom_non_bearer_secret_98765",
      agentToken: "prefix_dos_ag_mock_agent9876543210",
      xApiKeyLine: "X-Api-Key: custom_api_secret_99999",
      signing_secret_once: "dos_whsec_AbCd+EfGh/IjKl==999",
      mst: "0109988776",
      "http.request.header.dd-api-key": "dd_header_secret_123456",
      nested: {
        authorization: "Basic dXNlcjpwYXNz",
        "x-api-key": "secret-header-value",
        uuidPreserved: "550e8400-e29b-41d4-a716-446655440000",
        escapedJson: '\\"signing_secret_once\\":\\"escaped_secret_1234567890\\"',
        note: 'json {"signing_secret_once":"super_secret_1234567890"} whsec_AbCd+EfGh/IjKl==999 MST-0101234567-001 email=legal@company.vn phone=+84912345678',
      },
      err: new Error("Failed with dos_ag_mock_errtoken12345 and custom_literal_xyz789"),
    };
    sample.self = sample; // circular reference safety

    const redacted = redactSecrets(sample, ["custom_literal_xyz789"]);
    assert.equal(redacted.self, "[Circular]");
    assert.equal(redacted.signing_secret_once, "[REDACTED]");
    assert.equal(redacted.mst, "[REDACTED]");
    assert.equal(redacted["http.request.header.dd-api-key"], "[REDACTED]");
    assert.equal(redacted.nested.authorization, "[REDACTED]");
    assert.equal(redacted.nested["x-api-key"], "[REDACTED]");
    assert.equal(redacted.nested.uuidPreserved, "550e8400-e29b-41d4-a716-446655440000");
    assert.equal(redacted.err.includes("dos_ag_mock_errtoken12345"), false);
    assert.equal(redacted.err.includes("custom_literal_xyz789"), false);

    const serialized = JSON.stringify(redacted);
    for (const leaked of [
      "dos_sk_mock_alpha1234567890",
      "custom_non_bearer_secret_98765",
      "dos_ag_mock_agent9876543210",
      "custom_api_secret_99999",
      "AbCd+EfGh/IjKl==999",
      "0109988776",
      "dd_header_secret_123456",
      "dXNlcjpwYXNz",
      "escaped_secret_1234567890",
      "super_secret_1234567890",
      "0101234567-001",
      "legal@company.vn",
      "+84912345678",
      "custom_literal_xyz789",
    ]) {
      assert.equal(serialized.includes(leaked), false, `Found leaked value: ${leaked}`);
    }
    assert.equal(hasUnredactedSecret(serialized, ["custom_literal_xyz789"]), false);
    assert.equal(hasUnredactedSecret("leaked prefix_dos_sk_mock_12345678"), true);
    assert.equal(hasUnredactedSecret("leaked dos_ag_mock_12345678"), true);
    assert.equal(hasUnredactedSecret("Basic dXNlcjpwYXNz"), true);
    assert.equal(hasUnredactedSecret("X-Api-Key: leaked_api_key_999"), true);
    assert.equal(hasUnredactedSecret("DD-API-KEY: leaked_dd_key_999"), true);
    assert.equal(hasUnredactedSecret('\\"signing_secret_once\\":\\"leaked_secret_12345\\"'), true);
    assert.equal(hasUnredactedSecret("Authorization: ApiKey leaked_token_123"), true);
  });

  it("blocks HTTP 3xx redirects fail-closed and enforces bounded request/response byte caps (413)", async () => {
    const redirectServer = createServer((req, res) => {
      if (req.url === "/redirect") {
        res.writeHead(307, { Location: "http://169.254.169.254/latest/meta-data" });
        res.end();
        return;
      }
      if (req.url === "/huge") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: "x".repeat(4096) }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
    const port = await listenEphemeral(redirectServer);

    try {
      await assert.rejects(
        () => safeFetchJson(`http://127.0.0.1:${port}/redirect`),
        /SSRF guard blocked HTTP redirect \(status 307\)/
      );

      await assert.rejects(
        () =>
          safeFetchJson(`http://127.0.0.1:${port}/ok`, {
            method: "POST",
            body: "a".repeat(2048),
            maxBodyBytes: 512,
          }),
        (err) => err instanceof HttpPayloadTooLargeError && err.status === 413
      );

      await assert.rejects(
        () => safeFetchJson(`http://127.0.0.1:${port}/huge`, { maxResponseBytes: 256 }),
        /exceeded maximum size cap/
      );
    } finally {
      await closeServer(redirectServer);
    }
  });

  it("enforces HTTP 413 Payload Too Large and 415 Media Type on the loopback OTLP receiver", async () => {
    const receiver = createLoopbackOtlpReceiver({ maxBodyBytes: 256 });
    const { baseUrl } = await receiver.start();
    try {
      const tooLargeRes = await fetch(`${baseUrl}/v1/traces`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resourceSpans: [{ pad: "x".repeat(512) }] }),
      });
      assert.equal(tooLargeRes.status, 413);
      const errJson = await tooLargeRes.json();
      assert.equal(errJson.error, "payload_too_large");

      const wrongMediaRes = await fetch(`${baseUrl}/v1/traces`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: "{}",
      });
      assert.equal(wrongMediaRes.status, 415);
    } finally {
      await receiver.close();
    }
  });

  it("validates strict calendar ISO dates and Asia/Ho_Chi_Minh defaults", () => {
    assert.equal(isValidIsoDate("2025-07-01"), true);
    assert.equal(isValidIsoDate("2025-02-30"), false);
    assert.equal(resolveAsOfDate("2025-07-01"), "2025-07-01");
    assert.match(resolveAsOfDate(undefined), /^\d{4}-\d{2}-\d{2}$/);
    assert.throws(() => resolveAsOfDate("2025-13-01"), /Invalid as_of_date/);
  });
});

describe("2. Offline Asset Validator — 22-tool parity, YAML/JSON structure, negative guards", () => {
  it("validates all 5 bundled observability assets against mcp/tools.json and built-in fallback", () => {
    const repoReport = validateObservabilityPack({ packDir: PACK_DIR });
    assert.equal(repoReport.ok, true, `Validation failed: ${repoReport.errors.join("; ")}`);
    assert.equal(repoReport.version, PACKAGE_VERSION);
    assert.equal(repoReport.tool_parity.source, "mcp/tools.json");
    assert.equal(repoReport.tool_parity.protocol_version, MCP_PROTOCOL_VERSION);
    assert.equal(repoReport.tool_parity.total_tools, 22);
    assert.equal(repoReport.tool_parity.free_tools, 17);
    assert.equal(repoReport.tool_parity.paid_tools, 5);
    assert.equal(repoReport.summary.assets_passed, 5);
    assert.equal(repoReport.hygiene.ok, true);

    // Built-in fallback mode (standalone without repo mcp/tools.json)
    const fallbackReport = validateObservabilityPack({
      packDir: PACK_DIR,
      mcpToolsPath: join(PACK_DIR, "__nonexistent_mcp_tools.json"),
    });
    assert.equal(fallbackReport.ok, true);
    assert.equal(fallbackReport.tool_parity.source, "built-in-fallback");
    assert.equal(fallbackReport.tool_parity.total_tools, 22);
    assert.equal(fallbackReport.warnings.length, 1);

    const catalog = loadCanonicalToolCatalog();
    assert.deepEqual(catalog.tools, CANONICAL_MCP_TOOLS);
    assert.equal(FREE_MCP_TOOLS.length, 17);
    assert.equal(PAID_MCP_TOOLS.length, 5);
  });

  it("rejects tab-indented YAML, missing redaction rules, missing tools, and leaked secrets", () => {
    const badYaml = lintYamlStructure("receivers:\n\totlp:\n", "bad.yaml");
    assert.equal(badYaml.valid, false);
    assert.match(badYaml.errors[0], /tab characters/);

    const otelRaw = readFileSync(join(PACK_DIR, "otel/otel-collector-config.yaml"), "utf8");
    const badOtel = validateOtelCollectorConfig(
      otelRaw
        .replace("[memory_limiter, attributes/dos_law_redact, transform/dos_law_redact, batch]", "[batch, memory_limiter]")
        .replaceAll("dos_ag_", "removed_")
    );
    assert.equal(badOtel.ok, false);
    assert.ok(badOtel.errors.some((e) => e.includes("memory_limiter FIRST")));
    assert.ok(badOtel.errors.some((e) => e.includes("dos_ag_")));

    // Reject Go RE2-incompatible PCRE lookarounds & unescaped confmap $1 in OTTL
    const badRe2Otel = validateOtelCollectorConfig(
      otelRaw.replace(
        '"(^|[^0-9a-fA-F])\\\\d{10}(?:-\\\\d{3})?($|[^0-9a-fA-F])"',
        '"(?<![0-9])\\\\d{10}"'
      )
    );
    assert.equal(badRe2Otel.ok, false);
    assert.ok(badRe2Otel.errors.some((e) => e.includes("RE2-compatible")));

    const badConfmapOtel = validateOtelCollectorConfig(
      otelRaw.replace('"$$1=[REDACTED]"', '"$1=[REDACTED]"')
    );
    assert.equal(badConfmapOtel.ok, false);
    assert.ok(badConfmapOtel.errors.some((e) => e.includes("escape '$' as '$$'")));

    // Reject Datadog monitor query vs critical threshold mismatch
    const ddMonRaw = readFileSync(join(PACK_DIR, "datadog/monitors.json"), "utf8");
    const badDdMon = validateDatadogMonitors(ddMonRaw.replace("dos.law.mcp.redaction.failures", "other"));
    assert.equal(badDdMon.ok, false);
    const badDdThresh = validateDatadogMonitors(ddMonRaw.replace("> 0.0144", "> 0.006"));
    assert.equal(badDdThresh.ok, false);
    assert.ok(badDdThresh.errors.some((e) => e.includes("must strictly match options.thresholds.critical")));

    const catalog = loadCanonicalToolCatalog();
    const grafanaRaw = readFileSync(
      join(PACK_DIR, "grafana/dos-law-mcp-overview.dashboard.json"),
      "utf8"
    );
    const badGrafana = validateGrafanaDashboard(
      grafanaRaw.replaceAll("check_invoice_vendor_risk", "removed_tool"),
      catalog
    );
    assert.equal(badGrafana.ok, false);
    assert.ok(badGrafana.errors.some((e) => e.includes("22-tool parity")));

    const promRaw = readFileSync(join(PACK_DIR, "grafana/prometheus-slo-alerts.yaml"), "utf8");
    const badProm = validatePrometheusSloAlerts(
      promRaw.replace("DosLawMcpRedactionFailureCritical", "RenamedAlert"),
      catalog
    );
    assert.equal(badProm.ok, false);
    assert.ok(badProm.errors.some((e) => e.includes("DosLawMcpRedactionFailureCritical")));

    const ddDashRaw = readFileSync(join(PACK_DIR, "datadog/dos-law-mcp-dashboard.json"), "utf8");
    const badDdDash = validateDatadogDashboard(
      ddDashRaw.replaceAll("search_procedures", "removed_proc"),
      catalog
    );
    assert.equal(badDdDash.ok, false);

    // Full pack hygiene failure on leaked secret in a temp copy
    const tempDir = mkdtempSync(join(tmpdir(), "dos-obs-pack-"));
    try {
      cpSync(PACK_DIR, tempDir, { recursive: true });
      writeFileSync(
        join(tempDir, ".env.example"),
        `DOS_API_KEY=${["dos_sk", "live", "abcdefghijkl123456"].join("_")}\n`,
        "utf8"
      );
      const leakedReport = validateObservabilityPack({ packDir: tempDir });
      assert.equal(leakedReport.ok, false);
      assert.equal(leakedReport.hygiene.ok, false);
      assert.ok(leakedReport.errors.some((e) => e.includes("Possible leaked real")));
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe("3. OTLP/HTTP JSON GenAI Emitter — Trace/Metric contracts, W3C traceparent & Loopback", () => {
  it("builds OpenTelemetry GenAI SemConv spans & metrics with zero secret leakage", () => {
    const parentTp = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
    const ctx = createTraceContext({ parentTraceparent: parentTp });
    assert.equal(ctx.traceId, "4bf92f3577b34da6a3ce929d0e0e4736");
    assert.equal(ctx.parentSpanId, "00f067aa0ba902b7");
    assert.ok(parseTraceparent(ctx.traceparent));
    assert.equal(parseTraceparent("00-00000000000000000000000000000000-00f067aa0ba902b7-01"), null);

    const scenarios = buildDefaultSyntheticScenarios({ asOfDate: "2025-07-01" });
    scenarios[0].note =
      "Authorization: Bearer dos_sk_mock_999888777666 dos_ag_mock_111222333444 signing_secret_once=whsec_abcdef123456";

    const traceOut = buildOtlpTracePayload(scenarios, {
      asOfDate: "2025-07-01",
      parentTraceparent: parentTp,
      extraSecrets: ["dos_sk_mock_999888777666", "dos_ag_mock_111222333444"],
    });
    assert.equal(traceOut.spanCount, 6);
    assert.equal(traceOut.redactionVerified, true);

    const traceStr = JSON.stringify(traceOut.payload);
    assert.equal(traceStr.includes("dos_sk_mock_999888777666"), false);
    assert.equal(traceStr.includes("dos_ag_mock_111222333444"), false);
    assert.equal(traceStr.includes("whsec_abcdef123456"), false);

    const spans = traceOut.payload.resourceSpans[0].scopeSpans[0].spans;
    for (const span of spans) {
      assert.equal(span.traceId, "4bf92f3577b34da6a3ce929d0e0e4736");
      assert.equal(span.parentSpanId, "00f067aa0ba902b7");
      const attrMap = Object.fromEntries(span.attributes.map((a) => [a.key, a.value]));
      assert.equal(attrMap["gen_ai.operation.name"].stringValue, "execute_tool");
      assert.equal(attrMap["gen_ai.system"].stringValue, GEN_AI_SYSTEM);
      assert.equal(attrMap["mcp.protocol.version"].stringValue, "2025-03-26");
      assert.ok(attrMap["mcp.tool.name"].stringValue);
      assert.ok(["free", "paid"].includes(attrMap["dos.law.tier"].stringValue));
      assert.ok(["ALLOW", "WARN", "HOLD"].includes(attrMap["dos.law.decision"].stringValue));
      assert.equal(attrMap["dos.law.as_of_date"].stringValue, "2025-07-01");
    }

    const metricOut = buildOtlpMetricsPayload(
      [
        ...scenarios,
        {
          tool_name: "get_procedure",
          tier: "free",
          decision: "WARN",
          confidence: "medium",
          http_status: 200,
          latency_ms: 210,
          decree_drift_alert: true,
          superseded_decree: "01/2021|legacy",
          replacement_decree: "168/2025/NĐ-CP",
        },
      ],
      { asOfDate: "2025-07-01" }
    );
    assert.equal(metricOut.metricCount, 7);
    assert.equal(metricOut.redactionVerified, true);
    const driftMetric = metricOut.payload.resourceMetrics[0].scopeMetrics[0].metrics.find(
      (m) => m.name === "dos.law.mcp.decree.drift.alerts"
    );
    assert.ok(
      driftMetric.sum.dataPoints.some((dp) =>
        dp.attributes.some(
          (a) => a.key === "superseded_decree" && a.value.stringValue === "01/2021|legacy"
        )
      ),
      "Pipe characters in attributes must not corrupt metric Map keys"
    );
    const metricNames = metricOut.payload.resourceMetrics[0].scopeMetrics[0].metrics.map((m) => m.name);
    for (const expectedMetric of [
      "dos.law.mcp.requests",
      "dos.law.mcp.duration.milliseconds",
      "dos.law.mcp.gate.decisions",
      "dos.law.mcp.vbhn.warnings",
      "dos.law.mcp.decree.drift.alerts",
      "dos.law.mcp.redaction.events",
      "dos.law.mcp.redaction.failures",
    ]) {
      assert.ok(metricNames.includes(expectedMetric), `Missing OTLP metric ${expectedMetric}`);
    }
  });

  it("completes end-to-end --offline loopback OTLP verification cleanly", async () => {
    const res = await emitSyntheticTelemetry({
      offline: true,
      asOfDate: "2025-07-01",
    });
    assert.equal(res.ok, true);
    assert.equal(res.mode, "offline-loopback");
    assert.equal(res.traces.status, 200);
    assert.equal(res.traces.spans_sent, 6);
    assert.equal(res.metrics.status, 200);
    assert.equal(res.metrics.metrics_sent, 7);
    assert.equal(res.loopback_verified.trace_batches_received, 1);
    assert.equal(res.loopback_verified.metric_batches_received, 1);
    assert.equal(res.loopback_verified.traceparent_matched, true);
    assert.equal(res.disclaimer.en, BILINGUAL_DISCLAIMER.en);
  });

  it("sends auth headers on live OTLP push and fails closed when collector reports partialSuccess rejections", async () => {
    const seenHeaders = [];
    let rejectNext = false;

    const mockCollector = createServer(async (req, res) => {
      seenHeaders.push({
        url: req.url,
        auth: req.headers.authorization,
        ddKey: req.headers["dd-api-key"],
        tp: req.headers.traceparent,
      });
      for await (const _chunk of req) {
        // drain
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      if (rejectNext) {
        res.end(
          JSON.stringify({
            partialSuccess: {
              rejectedSpans: 2,
              errorMessage: "dropped token=dos_sk_mock_leak12345678",
            },
          })
        );
        return;
      }
      res.end(JSON.stringify({ partialSuccess: {} }));
    });
    const port = await listenEphemeral(mockCollector);

    try {
      const emitter = new OtlpEmitter({
        endpoint: `http://127.0.0.1:${port}`,
        bearerToken: "otel_mock_bearer_token_12345",
        datadogApiKey: "dd_mock_api_key_67890",
        allowLoopbackHttp: true,
        allowedLoopbackPorts: [port],
      });
      const okRes = await emitter.emit(undefined, { asOfDate: "2025-07-01" });
      assert.equal(okRes.ok, true);
      assert.equal(seenHeaders.length, 2);
      assert.equal(seenHeaders[0].auth, "Bearer otel_mock_bearer_token_12345");
      assert.equal(seenHeaders[0].ddKey, "dd_mock_api_key_67890");
      assert.ok(parseTraceparent(seenHeaders[0].tp));

      rejectNext = true;
      await assert.rejects(
        () => emitter.emit(undefined, { asOfDate: "2025-07-01" }),
        (err) =>
          err.message.includes("rejected 2 span(s)") &&
          !err.message.includes("dos_sk_mock_leak12345678")
      );
    } finally {
      await closeServer(mockCollector);
    }
  });
});

describe("4. CLI Argument Parsing & Subprocess Execution", () => {
  it("parses valid args and rejects unknown flags or inline boolean values", () => {
    const parsed = parseCliArgs(["emit", "--offline", "--as-of=2025-07-01", "--json"]);
    assert.equal(parsed.command, "emit");
    assert.equal(parsed.offline, true);
    assert.equal(parsed.asOfDate, "2025-07-01");
    assert.equal(parsed.json, true);

    assert.throws(() => parseCliArgs(["unknown-cmd"]), /Unknown subcommand/);
    assert.throws(() => parseCliArgs(["validate", "--offline=true"]), /Boolean flag/);
    assert.throws(() => parseCliArgs(["emit", "--as-of", "2025-02-30"]), /Invalid --as-of/);
    assert.throws(() => parseCliArgs(["emit", "--traceparent", "bad"]), /Invalid --traceparent/);
    assert.throws(() => parseCliArgs(["validate", "--bogus"]), /Unknown CLI argument/);

    // Verify destination-scoped credential selection prevents cross-backend secret leakage
    const envWithBoth = {
      OTEL_BACKEND_TOKEN: "otel_backend_secret_123",
      DD_API_KEY: "dd_api_secret_456",
    };
    assert.deepEqual(selectCredentialsForEndpoint("https://otlp.datadoghq.com", envWithBoth), {
      datadogApiKey: "dd_api_secret_456",
    });
    assert.deepEqual(selectCredentialsForEndpoint("https://otlp.example.com", envWithBoth), {
      bearerToken: "otel_backend_secret_123",
    });
    assert.deepEqual(selectCredentialsForEndpoint("http://127.0.0.1:4318", envWithBoth), {});
  });

  it("executes CLI validate, emit --offline, all --offline, and --help via subprocess", async () => {
    const cliPath = join(PACK_DIR, "src/cli.mjs");

    const valProc = spawnSync(process.execPath, [cliPath, "validate", "--json"], {
      cwd: PACK_DIR,
      encoding: "utf8",
    });
    assert.equal(valProc.status, 0, valProc.stderr);
    const valJson = JSON.parse(valProc.stdout);
    assert.equal(valJson.ok, true);
    assert.equal(valJson.tool_parity.total_tools, 22);

    const allProc = spawnSync(
      process.execPath,
      [cliPath, "all", "--offline", "--as-of", "2025-07-01", "--json"],
      {
        cwd: PACK_DIR,
        encoding: "utf8",
      }
    );
    assert.equal(allProc.status, 0, allProc.stderr);
    const allJson = JSON.parse(allProc.stdout);
    assert.equal(allJson.ok, true);
    assert.equal(allJson.validation.ok, true);
    assert.equal(allJson.emission.loopback_verified.traceparent_matched, true);

    const badProc = spawnSync(process.execPath, [cliPath, "emit", "--endpoint", "http://169.254.169.254"], {
      cwd: PACK_DIR,
      encoding: "utf8",
    });
    assert.equal(badProc.status, 2);
    assert.match(badProc.stderr, /SSRF guard/i);

    const helpResult = await runCli(["--help"], {});
    assert.equal(helpResult.exitCode, 0);
    assert.ok(helpResult.output.includes("DOS Legal MCP Gateway Observability Pack CLI"));
  });
});
