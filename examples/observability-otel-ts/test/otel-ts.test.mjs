import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, describe, it } from "node:test";
import {
  createInstrumentedLawClient,
  createTraceContext,
  parseTraceparent,
  redactHeaders,
  redactSensitiveString,
  validateSafeEndpoint,
} from "../src/otel-law-wrapper.mjs";

const TRACEPARENT_RE = /^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$/;

// Build synthetic secret tokens dynamically so static scanners never flag a literal key.
const FAKE_API_KEY = ["dos", "sk", "test", "redacted9876543210"].join("_");
const FAKE_WEBHOOK_SECRET = ["dos", "whsec", "secret", "abcdef123456"].join("_");
const FAKE_TAX_CODE = "0101234567";
const FAKE_EMAIL = "ketoan@congty-mau.vn";
const FAKE_PHONE = "0912345678";
const FAKE_CONTRACT_CLAUSE =
  "Dieu 8 Hop dong bi mat: ben A thanh toan 500 trieu cho MST 0101234567";

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve(undefined);
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function listenLoopback(server) {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

function attrMap(otlpSpan) {
  const map = {};
  for (const attr of otlpSpan.attributes ?? []) {
    const v = attr.value;
    if ("stringValue" in v) map[attr.key] = v.stringValue;
    else if ("intValue" in v) map[attr.key] = Number(v.intValue);
    else if ("doubleValue" in v) map[attr.key] = v.doubleValue;
    else if ("boolValue" in v) map[attr.key] = v.boolValue;
  }
  return map;
}

describe("observability-otel-ts: zero-dep OTLP/HTTP + W3C Traceparent starter", () => {
  let mockLawServer;
  let mockOtlpServer;
  let lawOrigin;
  let otlpOrigin;

  const lawRequests = [];
  const otlpTraceBatches = [];
  const otlpMetricBatches = [];

  before(async () => {
    // 1. Loopback mock DOS Legal Core API + MCP server
    mockLawServer = createServer(async (req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      const body = await readJsonBody(req);
      lawRequests.push({
        method: req.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams.entries()),
        headers: { ...req.headers },
        body,
      });

      const sendJson = (status, payload) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
      };

      if (req.method === "POST" && url.pathname === "/v1/law/search") {
        if (body?.query?.includes("khong-co-du-lieu")) {
          return sendJson(200, {
            query_as_of_date: "2026-12-20",
            answer_mode: "knowledge",
            confidence: "insufficient_evidence",
            evidence: [],
            wiki_context: [],
            warnings: ["No matching statutory clause found"],
          });
        }
        return sendJson(200, {
          query_as_of_date: "2026-12-20",
          answer_mode: "execution",
          confidence: "high",
          evidence: [
            {
              node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
              version_id: "00000000-0000-4000-8000-000000000001",
            },
          ],
          wiki_context: [],
          warnings: [],
        });
      }

      if (req.method === "POST" && url.pathname === "/v1/law/citations/verify") {
        return sendJson(200, {
          verdict: "supported",
          citation_exists: true,
          effective_on_date: true,
          evidence_pack: {
            query_as_of_date: "2026-12-20",
            answer_mode: "execution",
            confidence: "high",
            evidence: [
              {
                node_uri: "vn/nd/2020/123-nd-cp/art-10",
                version_id: "00000000-0000-4000-8000-000000000002",
              },
            ],
            wiki_context: [],
            warnings: [],
          },
        });
      }

      if (req.method === "POST" && url.pathname === "/v1/law/risk/lookup") {
        return sendJson(200, {
          tax_code: FAKE_TAX_CODE,
          evaluated_at: "2026-12-20T04:00:00Z",
          entity_profile: {
            entity_kind: "enterprise",
            official_name: "CONG TY TNHH MAU",
            official_address: "123 Nguyen Hue, Q1, TP.HCM",
            tax_department: "Chi cuc Thue Q1",
            tax_status_code: "06",
            tax_status_verbatim: "NNT khong hoat dong tai dia chi da dang ky",
            primary_industry: null,
            industries: [],
            provider: "gdt",
            degraded: false,
            fetched_at: "2026-12-20T04:00:00Z",
          },
          overall_status: "adverse_bulletin_recorded",
          confirmed_signals: [],
          fuzzy_candidates: [],
          official_deep_links: {},
          coverage_disclaimers: ["Verify directly on GDT portal"],
        });
      }

      if (req.method === "POST" && url.pathname === "/v1/law/risk/invoice-check") {
        return sendJson(200, {
          tax_code: FAKE_TAX_CODE,
          invoice_date: "2026-11-15",
          temporal_verdict: "issued_during_adverse_notice_window",
          applicable_regime: null,
          earliest_subsequent_adverse_notice_date: "2026-11-01",
          triggering_notices: [],
          statutory_citations: [
            {
              node_uri: "vn/nd/2020/123-nd-cp/art-10",
              doc_number: "123/2020/ND-CP",
              heading: "Noi dung cua hoa don",
            },
          ],
          explanatory_dossier_checklist: [],
          warnings: [],
          business_risk_summary: {
            tax_code: FAKE_TAX_CODE,
            overall_status: "adverse_bulletin_recorded",
          },
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/case-law") {
        return sendJson(200, {
          items: [{ slug: "an-le-08-2016-al", title: "An le so 08/2016/AL" }],
          total: 1,
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/hs-codes/09011110") {
        // Authentic HsCodeDetail OpenAPI shape (code, level, rates[])
        return sendJson(200, {
          code: "09011110",
          code_formatted: "0901.11.10",
          level: 8,
          rates: [
            { regime: "MFN", rate_pct: 15, co_form: null },
            { regime: "EVFTA", rate_pct: 0, co_form: "EUR.1" },
          ],
        });
      }

      if (req.method === "POST" && url.pathname === "/v1/law/hs-codes/calculate") {
        // Authentic HsTariffCalculateResponse OpenAPI shape (no top-level level)
        return sendJson(200, {
          hs_code: body?.hs_code ?? "09011110",
          code_formatted: "0901.11.10",
          regime: body?.regime ?? "EVFTA",
          co_form: "EUR.1",
          cif_value: 250000000,
          cif_value_vnd: 250000000,
          landed_cost_vnd: 275000000,
          source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/procedures/1.001234") {
        // Mixed-severity legal_bases: amended comes first, expired must win
        return sendJson(200, {
          procedure_code: "1.001234",
          is_ministry: true,
          is_full_process: true,
          has_drift_alert: true,
          applicant_name: "Nguyen Van A",
          legal_bases: [{ drift_severity: "amended" }, { drift_severity: "expired" }],
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/templates") {
        // Authentic TemplateItem shape includes nullable procedure_code (must NOT count as procedure call)
        return sendJson(200, {
          items: [
            {
              id: "curated:hdld-01",
              procedure_code: null,
              source_type: "curated_contract",
              effectiveness_status: "valid",
              file_type: "docx",
            },
          ],
          total: 1,
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/templates/proc%3A12345") {
        return sendJson(200, {
          id: "proc:12345",
          form_code: "M-01",
          source_type: "curated_contract",
          effectiveness_status: "valid",
          file_type: "docx",
          template_body: "Confidential filled contract clause for Nguyen Van A",
        });
      }

      if (req.method === "POST" && url.pathname === "/v1/law/simulate-error") {
        return sendJson(503, {
          error: {
            code: "SERVICE_UNAVAILABLE",
            message: `Upstream timeout with token ${FAKE_API_KEY} for ${FAKE_EMAIL}`,
          },
        });
      }

      if (req.method === "POST" && url.pathname === "/v1/law/simulate-redirect") {
        res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" });
        res.end();
        return;
      }

      if (req.method === "POST" && url.pathname === "/mcp/law") {
        const toolName = body?.params?.name;
        if (toolName === "mcp_rpc_error") {
          return sendJson(200, {
            jsonrpc: "2.0",
            id: body?.id ?? "1",
            error: { code: -32602, message: "Invalid params" },
          });
        }
        if (toolName === "mcp_tool_is_error") {
          return sendJson(200, {
            jsonrpc: "2.0",
            id: body?.id ?? "1",
            result: { isError: true, content: [{ type: "text", text: "Tool failed" }] },
          });
        }
        if (toolName === "mcp_html_502") {
          res.writeHead(502, { "content-type": "text/html" });
          res.end("<html><body>502 Bad Gateway</body></html>");
          return;
        }
        return sendJson(200, {
          jsonrpc: "2.0",
          id: body?.id ?? "1",
          result: {
            structuredContent: {
              confidence: "high",
              evidence: [{ node_uri: "vn/qh/2024/48-2024-qh15/art-14" }],
            },
          },
        });
      }

      return sendJson(404, { error: { code: "NOT_FOUND", message: "Unknown mock path" } });
    });

    // 2. Loopback mock OTLP/HTTP JSON Collector (/v1/traces & /v1/metrics)
    mockOtlpServer = createServer(async (req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      assert.match(
        String(req.headers["content-type"] ?? ""),
        /^application\/json/i,
        "OTLP collector must receive application/json"
      );
      const body = await readJsonBody(req);
      if (req.method === "POST" && url.pathname === "/v1/traces") {
        otlpTraceBatches.push(body);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ partialSuccess: {} }));
        return;
      }
      if (req.method === "POST" && url.pathname === "/v1/metrics") {
        otlpMetricBatches.push(body);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ partialSuccess: {} }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    lawOrigin = await listenLoopback(mockLawServer);
    otlpOrigin = await listenLoopback(mockOtlpServer);
  });

  after(async () => {
    await closeServer(mockLawServer);
    await closeServer(mockOtlpServer);
  });

  it("propagates W3C traceparent & tracestate on REST and MCP calls and inherits parent traceId", async () => {
    const parentTraceId = "4bf92f3577b34da6a3ce929d0e0e4736";
    const parentSpanId = "00f067aa0ba902b7";
    const parentTraceparent = `00-${parentTraceId}-${parentSpanId}-01`;

    const client = createInstrumentedLawClient({
      apiKey: FAKE_API_KEY,
      baseUrl: `${lawOrigin}/v1/law`,
      mcpUrl: `${lawOrigin}/mcp/law`,
      otlpEndpoint: otlpOrigin,
      serviceName: "luat-test-service",
    });

    const restRes = await client.searchLaws(
      { query: "dieu kien khau tru VAT", as_of_date: "2026-12-20" },
      { parentTraceparent, tracestate: "dos=prod,vendor=erp" }
    );
    assert.equal(restRes.status, 200);
    assert.match(restRes.traceparent, TRACEPARENT_RE);

    const parsedChild = parseTraceparent(restRes.traceparent);
    assert.ok(parsedChild);
    assert.equal(parsedChild.traceId, parentTraceId);
    assert.notEqual(parsedChild.spanId, parentSpanId);

    const lastRestReq = lawRequests[lawRequests.length - 1];
    assert.equal(lastRestReq.headers.traceparent, restRes.traceparent);
    assert.equal(lastRestReq.headers.tracestate, "dos=prod,vendor=erp");

    const mcpRes = await client.callMcpTool({
      toolName: "search_laws",
      args: { query: "thue GTGT 2025", doc_uri: "vn/qh/2024/48-2024-qh15" },
      parentTraceparent: restRes.traceparent,
    });
    assert.equal(mcpRes.status, 200);
    assert.match(mcpRes.traceparent, TRACEPARENT_RE);

    const lastMcpReq = lawRequests[lawRequests.length - 1];
    assert.equal(lastMcpReq.path, "/mcp/law");
    assert.equal(lastMcpReq.headers.traceparent, mcpRes.traceparent);
    assert.equal(parseTraceparent(mcpRes.traceparent).traceId, parentTraceId);

    const exportRes = await client.flushTraces();
    assert.equal(exportRes.exported, 2);

    const batch = otlpTraceBatches[otlpTraceBatches.length - 1];
    const spans = batch.resourceSpans[0].scopeSpans[0].spans;
    assert.equal(spans.length, 2);

    const restAttrs = attrMap(spans[0]);
    assert.equal(spans[0].traceId, parentTraceId);
    assert.equal(spans[0].parentSpanId, parentSpanId);
    assert.equal(restAttrs["dos.law.operation"], "searchLaws");
    assert.equal(restAttrs["dos.law.transport"], "rest");
    assert.equal(restAttrs["dos.law.doc_uri"], "vn/nd/2020/123-nd-cp/art-10/cl-2");
    assert.equal(restAttrs["dos.law.confidence"], "high");
    assert.equal(restAttrs["http.response.status_code"], 200);
    assert.equal(typeof restAttrs["dos.law.latency_ms"], "number");

    const mcpAttrs = attrMap(spans[1]);
    assert.equal(mcpAttrs["dos.law.operation"], "search_laws");
    assert.equal(mcpAttrs["dos.law.transport"], "mcp");
    assert.equal(mcpAttrs["dos.law.doc_uri"], "vn/qh/2024/48-2024-qh15");
    assert.equal(mcpAttrs["mcp.tool.name"], "search_laws");
  });

  it("exports valid OTLP JSON for citations, risk lookup, invoice check, case-law & metrics with zero secret/PII leakage", async () => {
    const startTraceCount = otlpTraceBatches.length;
    const startMetricCount = otlpMetricBatches.length;

    const client = createInstrumentedLawClient({
      apiKey: FAKE_API_KEY,
      baseUrl: `${lawOrigin}/v1/law`,
      mcpUrl: `${lawOrigin}/mcp/law`,
      otlpEndpoint: otlpOrigin,
      otlpHeaders: { "x-webhook-secret": FAKE_WEBHOOK_SECRET },
      serviceName: "erp-tax-compliance",
    });

    // 1. Citation verify (verdict=supported, confidence=high)
    await client.verifyCitation({
      cited_doc_number: "123/2020/ND-CP",
      cited_article: "Dieu 10",
      as_of_date: "2026-12-20",
      claim_text: FAKE_CONTRACT_CLAUSE,
    });

    // 2. Search returning insufficient_evidence
    await client.searchLaws({
      query: `khong-co-du-lieu ${FAKE_EMAIL} ${FAKE_PHONE}`,
    });

    // 3. Risk lookup (overall_status=adverse_bulletin_recorded -> CRITICAL risk_hold)
    await client.checkBusinessRisk({
      tax_code: FAKE_TAX_CODE,
    });

    // 4. Invoice check (temporal_verdict=issued_during_adverse_notice_window -> CRITICAL risk_hold)
    await client.checkInvoiceVendorRisk({
      tax_code: FAKE_TAX_CODE,
      invoice_date: "2026-11-15",
    });

    // 5. Case law GET /v1/law/case-law
    await client.searchCaseLawPrecedents({ q: "hop dong tin dung" });

    // 6. Simulated HTTP 503 error (should increment errorCount & NOT leak API key/email)
    await assert.rejects(
      () =>
        client.requestRest({
          operation: "simulateError",
          method: "POST",
          path: "/simulate-error",
          body: { secret_hint: FAKE_WEBHOOK_SECRET },
        }),
      /HTTP 503/
    );

    const flushResult = await client.flush();
    assert.equal(flushResult.traces.exported, 6);
    assert.equal(flushResult.metrics.exported, true);
    assert.equal(otlpTraceBatches.length, startTraceCount + 1);
    assert.equal(otlpMetricBatches.length, startMetricCount + 1);

    // Verify in-memory metrics snapshot
    const snap = client.getMetricsSnapshot();
    assert.equal(snap.totalCalls, 6);
    assert.equal(snap.errorCount, 1);
    assert.equal(snap.errorRate, Number((1 / 6).toFixed(4)));
    assert.equal(snap.insufficientEvidenceCount, 1);
    assert.equal(snap.insufficientEvidenceRate, Number((1 / 6).toFixed(4)));
    assert.equal(snap.riskHoldCount, 2);
    assert.equal(snap.riskHoldRate, Number((2 / 6).toFixed(4)));
    assert.ok(snap.p50LatencyMs >= 0);
    assert.ok(snap.p95LatencyMs >= snap.p50LatencyMs);

    // Verify exported OTLP /v1/metrics payload
    const metricPayload = otlpMetricBatches[otlpMetricBatches.length - 1];
    const metricsList = metricPayload.resourceMetrics[0].scopeMetrics[0].metrics;
    const metricByName = Object.fromEntries(metricsList.map((m) => [m.name, m]));
    assert.equal(metricByName["dos.law.client.calls"].sum.dataPoints[0].asInt, "6");
    assert.equal(metricByName["dos.law.client.errors"].sum.dataPoints[0].asInt, "1");
    assert.equal(
      metricByName["dos.law.client.insufficient_evidence_rate"].gauge.dataPoints[0].asDouble,
      Number((1 / 6).toFixed(4))
    );
    assert.equal(
      metricByName["dos.law.client.risk_hold_rate"].gauge.dataPoints[0].asDouble,
      Number((2 / 6).toFixed(4))
    );

    // Verify span semantic attributes for citation & risk calls
    const tracePayload = otlpTraceBatches[otlpTraceBatches.length - 1];
    const exportedSpans = tracePayload.resourceSpans[0].scopeSpans[0].spans;
    const verifyAttrs = attrMap(exportedSpans[0]);
    assert.equal(verifyAttrs["dos.law.verdict"], "supported");
    assert.equal(verifyAttrs["dos.law.confidence"], "high");

    const riskAttrs = attrMap(exportedSpans[2]);
    assert.equal(riskAttrs["dos.law.verdict"], "adverse_bulletin_recorded");
    assert.equal(riskAttrs["dos.law.risk_level"], "CRITICAL");
    assert.equal(riskAttrs["dos.law.risk_hold"], true);

    const errSpan = exportedSpans[5];
    assert.equal(errSpan.status.code, 2);

    // STRICT ZERO-LEAKAGE CHECK across entire serialized OTLP traces & metrics payloads
    const serializedAll = JSON.stringify({ tracePayload, metricPayload });
    for (const forbidden of [
      FAKE_API_KEY,
      FAKE_WEBHOOK_SECRET,
      FAKE_TAX_CODE,
      FAKE_EMAIL,
      FAKE_PHONE,
      FAKE_CONTRACT_CLAUSE,
      "CONG TY TNHH MAU",
      "Authorization",
      "Bearer ",
    ]) {
      assert.equal(
        serializedAll.includes(forbidden),
        false,
        `Exported OTLP payload must never contain sensitive string: ${forbidden}`
      );
    }
  });

  it("enforces strict HTTPS / loopback SSRF guard on endpoints", () => {
    // Allowed
    assert.equal(
      validateSafeEndpoint("https://api.dos.ai/v1/law").hostname,
      "api.dos.ai"
    );
    assert.equal(
      validateSafeEndpoint("http://127.0.0.1:4318/v1/traces").hostname,
      "127.0.0.1"
    );
    assert.equal(
      validateSafeEndpoint("http://localhost:4318").hostname,
      "localhost"
    );

    // Blocked SSRF / insecure targets (IPv4, trailing-dot FQDN, IPv6, credentials, schemes)
    const blockedUrls = [
      "http://169.254.169.254/latest/meta-data/",
      "https://169.254.169.254/latest/meta-data/",
      "http://10.0.0.5:4318/v1/traces",
      "https://10.0.0.5:4318/v1/traces",
      "https://192.168.1.10/v1/traces",
      "https://172.16.0.1/v1/traces",
      "http://collector.example.com:4318/v1/traces",
      "https://metadata.google.internal/computeMetadata/v1/",
      "https://metadata.google.internal./computeMetadata/v1/",
      "https://collector.internal./v1/traces",
      "https://service.local./v1/traces",
      "https://user:pass@api.dos.ai/v1/law",
      "file:///etc/passwd",
      "http://[::ffff:169.254.169.254]/v1/traces",
      "https://[::ffff:127.0.0.1]/v1/traces",
      "https://[fe90::1]/v1/traces",
      "https://[ff02::1]/v1/traces",
      "https://[::a9fe:a9fe]/v1/traces",
      "https://[64:ff9b::169.254.169.254]/v1/traces",
      "https://[2002:a9fe:a9fe::1]/v1/traces",
    ];
    for (const url of blockedUrls) {
      assert.throws(() => validateSafeEndpoint(url), /SSRF guard/, `Must block ${url}`);
    }

    // Trailing-dot localhost is normalized to loopback
    assert.equal(validateSafeEndpoint("http://localhost.:4318").hostname, "localhost.");

    // Loopback HTTP can be explicitly disabled in strict production mode
    assert.throws(
      () => validateSafeEndpoint("http://127.0.0.1:4318", { allowLoopbackHttp: false }),
      /SSRF guard/
    );
  });

  it("isolates autoExport collector failures, caps pendingSpans, and deduplicates full-path OTLP endpoints", async () => {
    const exportErrors = [];
    // Port 1 on loopback is guaranteed closed / refuses connections quickly
    const deadClient = createInstrumentedLawClient({
      apiKey: FAKE_API_KEY,
      baseUrl: `${lawOrigin}/v1/law`,
      mcpUrl: `${lawOrigin}/mcp/law`,
      otlpEndpoint: "http://127.0.0.1:1",
      autoExport: true,
      maxPendingSpans: 2,
      timeoutMs: 1500,
      onExportError: (err) => exportErrors.push(err),
    });

    // Business API call MUST still succeed even when OTLP collector is unreachable
    const r1 = await deadClient.searchLaws({ query: "VAT 1" });
    const r2 = await deadClient.searchLaws({ query: "VAT 2" });
    const r3 = await deadClient.searchLaws({ query: "VAT 3" });
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 200);
    assert.equal(exportErrors.length, 3);
    assert.equal(deadClient.getPendingSpanCount(), 2, "pendingSpans must be capped at maxPendingSpans");

    // Full-path endpoint ending in /v1/traces must still export metrics to /v1/metrics
    const beforeTraces = otlpTraceBatches.length;
    const beforeMetrics = otlpMetricBatches.length;
    const fullPathClient = createInstrumentedLawClient({
      apiKey: FAKE_API_KEY,
      baseUrl: `${lawOrigin}/v1/law`,
      mcpUrl: `${lawOrigin}/mcp/law`,
      otlpEndpoint: `${otlpOrigin}/v1/traces`,
    });
    await fullPathClient.searchLaws({ query: "VAT full-path" });
    await fullPathClient.flush();
    assert.equal(otlpTraceBatches.length, beforeTraces + 1);
    assert.equal(otlpMetricBatches.length, beforeMetrics + 1);
  });

  it("handles MCP JSON-RPC errors, isError=true, non-JSON 502, redirects, and invalid traceparents", async () => {
    // Invalid traceparents must be rejected
    assert.equal(parseTraceparent(`00-${"0".repeat(32)}-00f067aa0ba902b7-01`), null);
    assert.equal(parseTraceparent(`00-4bf92f3577b34da6a3ce929d0e0e4736-${"0".repeat(16)}-01`), null);
    assert.equal(parseTraceparent("00-4BF92F3577B34DA6A3CE929D0E0E4736-00f067aa0ba902b7-01"), null);
    assert.equal(parseTraceparent("ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"), null);

    const client = createInstrumentedLawClient({
      apiKey: FAKE_API_KEY,
      baseUrl: `${lawOrigin}/v1/law`,
      mcpUrl: `${lawOrigin}/mcp/law`,
      otlpEndpoint: otlpOrigin,
    });

    // HTTP 302 redirect must fail closed (redirect: "error")
    await assert.rejects(
      () =>
        client.requestRest({
          operation: "simulateRedirect",
          method: "POST",
          path: "/simulate-redirect",
          body: {},
        })
    );

    // MCP JSON-RPC error
    await assert.rejects(
      () => client.callMcpTool({ toolName: "mcp_rpc_error", args: {} }),
      /JSON-RPC error -32602/
    );

    // MCP tool result.isError === true
    await assert.rejects(
      () => client.callMcpTool({ toolName: "mcp_tool_is_error", args: {} }),
      /isError=true/
    );

    // MCP non-JSON HTML 502 response (must NOT throw SyntaxError)
    await assert.rejects(
      () => client.callMcpTool({ toolName: "mcp_html_502", args: {} }),
      /DOS MCP HTTP 502/
    );

    const snap = client.getMetricsSnapshot();
    assert.equal(snap.totalCalls, 4);
    assert.equal(snap.errorCount, 4);
  });

  it("redacts headers, secrets, Basic auth, and taxpayer PII in helper utilities", () => {
    const safeHeaders = redactHeaders({
      Authorization: `Bearer ${FAKE_API_KEY}`,
      "X-Webhook-Secret": FAKE_WEBHOOK_SECRET,
      traceparent: createTraceContext().traceparent,
    });
    assert.equal(safeHeaders.Authorization, "[REDACTED]");
    assert.equal(safeHeaders["X-Webhook-Secret"], "[REDACTED]");
    assert.match(safeHeaders.traceparent, TRACEPARENT_RE);

    // Regression: W3C traceparent whose hex traceId embeds a 10-digit 0[35789]... sequence must stay intact,
    // while Vietnamese phone numbers adjacent to letters (e.g. phone0912345678) remain strictly redacted.
    const hexPhoneTraceparent = "00-2c97931784b9d0912345678d79980559-97dbd9dc46985751-01";
    assert.equal(redactSensitiveString(hexPhoneTraceparent), hexPhoneTraceparent);
    assert.equal(redactHeaders({ traceparent: hexPhoneTraceparent }).traceparent, hexPhoneTraceparent);
    assert.equal(redactSensitiveString("phone0912345678").includes("0912345678"), false);

    const redacted = redactSensitiveString(
      `Bearer ${FAKE_API_KEY} Basic dXNlcjpwYXNz mst=${FAKE_TAX_CODE} email=${FAKE_EMAIL} tel=0912-345-678 wh=${FAKE_WEBHOOK_SECRET} cif_value=250000000 applicant_name=NguyenVanA`
    );
    assert.equal(redacted.includes(FAKE_API_KEY), false);
    assert.equal(redacted.includes("dXNlcjpwYXNz"), false);
    assert.equal(redacted.includes(FAKE_TAX_CODE), false);
    assert.equal(redacted.includes(FAKE_EMAIL), false);
    assert.equal(redacted.includes("0912-345-678"), false);
    assert.equal(redacted.includes(FAKE_WEBHOOK_SECRET), false);
    assert.equal(redacted.includes("250000000"), false);
    assert.equal(redacted.includes("NguyenVanA"), false);
  });

  it("extracts dos.law.hs.*, dos.law.procedure.*, and dos.law.template.* attributes with zero domain PII leakage", async () => {
    const client = createInstrumentedLawClient({
      apiKey: FAKE_API_KEY,
      baseUrl: `${lawOrigin}/v1/law`,
      mcpUrl: `${lawOrigin}/mcp/law`,
      otlpEndpoint: otlpOrigin,
      serviceName: "domain-37-rest-22-mcp-svc",
    });

    await client.getHsCodeDetail("09011110", { regime: "EVFTA", as_of: "2026-07-01" });
    await client.calculateHsTariff({
      hs_code: "09011110",
      cif_value: 250000000,
      currency: "VND",
      regime: "EVFTA",
    });
    await client.getProcedure("1.001234", { as_of_date: "2026-07-01" });
    await client.getTemplateById("proc:12345", { as_of_date: "2026-07-01" });
    await client.listTemplates({ q: "hop dong" });

    const flushRes = await client.flush();
    assert.equal(flushRes.traces.exported, 5);
    assert.equal(flushRes.metrics.exported, true);

    const traceBatch = otlpTraceBatches[otlpTraceBatches.length - 1];
    const spans = traceBatch.resourceSpans[0].scopeSpans[0].spans;
    const hsDetailAttrs = attrMap(spans[0]);
    assert.equal(hsDetailAttrs["dos.law.hs.code"], "09011110");
    assert.equal(hsDetailAttrs["dos.law.hs.level"], 8);
    assert.equal(hsDetailAttrs["dos.law.hs.regime"], "EVFTA");
    assert.equal(hsDetailAttrs["dos.law.hs.co_form"], "EUR.1");

    const hsAttrs = attrMap(spans[1]);
    assert.equal(hsAttrs["dos.law.hs.code"], "09011110");
    assert.equal(hsAttrs["dos.law.hs.level"], 8);
    assert.equal(hsAttrs["dos.law.hs.regime"], "EVFTA");
    assert.equal(hsAttrs["dos.law.hs.co_form"], "EUR.1");

    const procAttrs = attrMap(spans[2]);
    assert.equal(procAttrs["dos.law.procedure.code"], "1.001234");
    assert.equal(procAttrs["dos.law.procedure.level"], "ministry");
    assert.equal(procAttrs["dos.law.procedure.full_process"], true);
    assert.equal(procAttrs["dos.law.procedure.drift_alert"], true);
    assert.equal(procAttrs["dos.law.procedure.drift_severity"], "expired");

    const tmplAttrs = attrMap(spans[3]);
    assert.equal(tmplAttrs["dos.law.template.source_type"], "curated_contract");
    assert.equal(tmplAttrs["dos.law.template.effectiveness_status"], "valid");
    assert.equal(tmplAttrs["dos.law.template.file_type"], "docx");

    // Span 4: listTemplates (with procedure_code: null) must NOT emit dos.law.procedure.drift_alert
    const tmplListAttrs = attrMap(spans[4]);
    assert.equal("dos.law.procedure.drift_alert" in tmplListAttrs, false);

    const snap = client.getMetricsSnapshot();
    assert.equal(snap.procedureCallCount, 1);
    assert.equal(snap.procedureDriftAlertCount, 1);
    assert.equal(snap.procedureDriftAlertRate, 1);

    const metricBatch = otlpMetricBatches[otlpMetricBatches.length - 1];
    const metricList = metricBatch.resourceMetrics[0].scopeMetrics[0].metrics;
    const byName = Object.fromEntries(metricList.map((m) => [m.name, m]));
    assert.equal(
      byName["dos.law.client.procedure_drift_alert_rate"].gauge.dataPoints[0].asDouble,
      1
    );

    // Zero leakage of CIF values, applicant names, or filled contract bodies
    const serialized = JSON.stringify({ traceBatch, metricBatch });
    for (const forbidden of ["250000000", "275000000", "Nguyen Van A", "Confidential filled contract"]) {
      assert.equal(serialized.includes(forbidden), false, `Must not leak ${forbidden}`);
    }
  });
});
