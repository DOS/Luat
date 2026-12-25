/**
 * Zero-dependency OpenTelemetry GenAI Semantic Conventions OTLP/HTTP JSON
 * synthetic trace & metric emitter + hardened loopback OTLP receiver for
 * DOS Legal MCP Gateways (`https://api.dos.ai/mcp/law`, MCP `2025-03-26`).
 *
 * Emits:
 * - `POST /v1/traces` (`ExportTraceServiceRequest`) with W3C `traceparent`
 * - `POST /v1/metrics` (`ExportMetricsServiceRequest`) matching Grafana/Prometheus/Datadog panels
 *
 * Attributes aligned with OpenTelemetry GenAI SemConv + `examples/mcp-proxy-docker/`
 * + `examples/eval-langfuse-phoenix/`:
 * - `gen_ai.operation.name`, `gen_ai.system`, `gen_ai.tool.name`
 * - `mcp.tool.name`, `mcp.method.name`, `mcp.protocol.version="2025-03-26"`
 * - `dos.law.tier` (`free` | `paid`), `dos.law.decision` (`ALLOW` | `WARN` | `HOLD`),
 *   `dos.law.confidence` (`high` | `medium` | `insufficient_evidence`), `dos.law.as_of_date`
 *
 * @license Apache-2.0
 */

import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_DEPLOYMENT_ENV,
  DEFAULT_MAX_BODY_BYTES,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_SERVICE_NAME,
  DEFAULT_TIMEOUT_MS,
  HttpBadRequestError,
  HttpPayloadTooLargeError,
  MCP_PROTOCOL_VERSION,
  PACKAGE_VERSION,
  TOOL_TIER_MAP,
  hasUnredactedSecret,
  readRequestBodyBounded,
  redactSecrets,
  resolveAsOfDate,
  safeFetchJson,
  validateOtlpEndpoint,
} from "./security.mjs";

export const INSTRUMENTATION_SCOPE_NAME = "@dos.ai/law-otel-observability-pack";
export const INSTRUMENTATION_SCOPE_VERSION = PACKAGE_VERSION;
export const GEN_AI_SYSTEM = "dos.law.mcp";
export const HISTOGRAM_BOUNDS_MS = Object.freeze([50, 100, 250, 400, 750, 1500, 2500, 5000]);

const TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const ZERO_TRACE_ID = "0".repeat(32);
const ZERO_SPAN_ID = "0".repeat(16);

const OTLP_DOUBLE_ATTR_KEYS = new Set(["dos.law.latency_ms"]);

// ============================================================================
// 1. W3C Trace Context Utilities
// ============================================================================

export function generateTraceId() {
  for (let i = 0; i < 5; i += 1) {
    const id = randomBytes(16).toString("hex");
    if (id !== ZERO_TRACE_ID) return id;
  }
  return "00000000000000000000000000000001";
}

export function generateSpanId() {
  for (let i = 0; i < 5; i += 1) {
    const id = randomBytes(8).toString("hex");
    if (id !== ZERO_SPAN_ID) return id;
  }
  return "0000000000000001";
}

export function parseTraceparent(header) {
  if (typeof header !== "string") return null;
  const match = TRACEPARENT_RE.exec(header.trim());
  if (!match) return null;
  const [, traceId, spanId, traceFlags] = match;
  if (traceId === ZERO_TRACE_ID || spanId === ZERO_SPAN_ID) return null;
  return { version: "00", traceId, spanId, traceFlags };
}

export function formatTraceparent({ traceId, spanId, traceFlags = "01" }) {
  return `00-${traceId}-${spanId}-${traceFlags}`;
}

export function createTraceContext(opts = {}) {
  const parent = parseTraceparent(opts.parentTraceparent);
  const traceId = parent ? parent.traceId : generateTraceId();
  const parentSpanId = parent ? parent.spanId : undefined;
  const spanId = generateSpanId();
  const traceFlags = parent ? parent.traceFlags : opts.sampled === false ? "00" : "01";
  return {
    traceId,
    spanId,
    parentSpanId,
    traceFlags,
    traceparent: formatTraceparent({ traceId, spanId, traceFlags }),
  };
}

// ============================================================================
// 2. Deterministic Synthetic Scenarios (Free vs Paid, ALLOW/WARN/HOLD, VBHN, #545)
// ============================================================================

/**
 * Generates deterministic synthetic MCP gateway execution scenarios covering
 * Free & Paid tools, `ALLOW`/`WARN`/`HOLD` decisions, `insufficient_evidence`,
 * VBHN primary-source warnings, and `#545` Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP`
 * drift alerts.
 *
 * @param {{ asOfDate?: string }=} options
 */
export function buildDefaultSyntheticScenarios(options = {}) {
  const asOfDate = resolveAsOfDate(options.asOfDate);
  return [
    {
      scenario_id: "free-search-laws-allow",
      tool_name: "search_laws",
      tier: TOOL_TIER_MAP.search_laws,
      decision: "ALLOW",
      confidence: "high",
      http_status: 200,
      latency_ms: 185.4,
      as_of_date: asOfDate,
      vbhn_warning: false,
      decree_drift_alert: false,
      note: "Grounded primary statute retrieval (Law 48/2024/QH15 VAT).",
    },
    {
      scenario_id: "free-verify-citation-vbhn-warn",
      tool_name: "verify_citation",
      tier: TOOL_TIER_MAP.verify_citation,
      decision: "WARN",
      confidence: "medium",
      http_status: 200,
      latency_ms: 342.1,
      as_of_date: asOfDate,
      vbhn_warning: true,
      decree_drift_alert: false,
      note: "VBHN (Văn bản hợp nhất) editorial reference cited; primary operative statute required.",
    },
    {
      scenario_id: "free-get-procedure-545-drift-warn",
      tool_name: "get_procedure",
      tier: TOOL_TIER_MAP.get_procedure,
      decision: "WARN",
      confidence: "medium",
      http_status: 200,
      latency_ms: 298.6,
      as_of_date: asOfDate,
      vbhn_warning: false,
      decree_drift_alert: true,
      superseded_decree: "01/2021/NĐ-CP",
      replacement_decree: "168/2025/NĐ-CP",
      procedure_code: "2.002043",
      note: "#545 drift: DVCQG TTHC 2.002043 still references expired Decree 01/2021/NĐ-CP (replaced by 168/2025/NĐ-CP effective 2025-07-01).",
    },
    {
      scenario_id: "free-get-article-insufficient-evidence-hold",
      tool_name: "get_article",
      tier: TOOL_TIER_MAP.get_article,
      decision: "HOLD",
      confidence: "insufficient_evidence",
      http_status: 200,
      latency_ms: 142.0,
      as_of_date: asOfDate,
      vbhn_warning: false,
      decree_drift_alert: false,
      note: "Fail-closed HOLD due to insufficient_evidence for requested clause.",
    },
    {
      scenario_id: "paid-check-obligations-allow",
      tool_name: "check_obligations",
      tier: TOOL_TIER_MAP.check_obligations,
      decision: "ALLOW",
      confidence: "high",
      http_status: 200,
      latency_ms: 612.8,
      as_of_date: asOfDate,
      vbhn_warning: false,
      decree_drift_alert: false,
      note: "Deterministic human_approved SME tax obligation schedule.",
    },
    {
      scenario_id: "paid-check-invoice-vendor-risk-hold",
      tool_name: "check_invoice_vendor_risk",
      tier: TOOL_TIER_MAP.check_invoice_vendor_risk,
      decision: "HOLD",
      confidence: "high",
      http_status: 200,
      latency_ms: 918.5,
      as_of_date: asOfDate,
      vbhn_warning: false,
      decree_drift_alert: false,
      note: "Execution gate HOLD triggered on high-risk invoice counterparty.",
    },
  ];
}

// ============================================================================
// 3. OTLP/HTTP JSON Trace & Metric Payload Builders (GenAI SemConv)
// ============================================================================

function toOtlpAnyValue(key, value, extraSecrets = []) {
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number") {
    const safeNum = Number.isFinite(value) ? value : 0;
    if (OTLP_DOUBLE_ATTR_KEYS.has(key)) {
      return { doubleValue: safeNum };
    }
    if (Number.isInteger(safeNum)) return { intValue: String(safeNum) };
    return { doubleValue: safeNum };
  }
  return { stringValue: String(redactSecrets(String(value), extraSecrets)) };
}

function toOtlpAttributes(record, extraSecrets = []) {
  const attrs = [];
  for (const [key, value] of Object.entries(record || {})) {
    if (value === undefined || value === null || value === "") continue;
    attrs.push({ key, value: toOtlpAnyValue(key, value, extraSecrets) });
  }
  return attrs;
}

function buildResourceAttributes(options, extraSecrets) {
  const serviceName = String(
    redactSecrets(options.serviceName || DEFAULT_SERVICE_NAME, extraSecrets)
  ).slice(0, 128);
  const environment = String(
    redactSecrets(options.environment || DEFAULT_DEPLOYMENT_ENV, extraSecrets)
  ).slice(0, 64);

  return toOtlpAttributes(
    {
      "service.name": serviceName,
      "service.version": PACKAGE_VERSION,
      "deployment.environment.name": environment,
      "dos.law.sdk.name": "dos-law-otel-observability-pack",
      "dos.law.sdk.version": PACKAGE_VERSION,
      "mcp.protocol.version": MCP_PROTOCOL_VERSION,
    },
    extraSecrets
  );
}

/**
 * Builds an OTLP/HTTP JSON `ExportTraceServiceRequest` (`POST /v1/traces`) using
 * OpenTelemetry GenAI Semantic Conventions + DOS Legal MCP attributes.
 * Deeply redacts all secrets before serialization and verifies zero leakage.
 *
 * @param {Array<object>=} scenarios
 * @param {{
 *   serviceName?: string,
 *   environment?: string,
 *   asOfDate?: string,
 *   parentTraceparent?: string,
 *   extraSecrets?: string[],
 *   nowMs?: number,
 * }=} options
 * @return {{ payload: object, traceparent: string, spanCount: number, redactionVerified: boolean }}
 */
export function buildOtlpTracePayload(scenarios, options = {}) {
  const extraSecrets = Array.isArray(options.extraSecrets) ? options.extraSecrets : [];
  const items =
    Array.isArray(scenarios) && scenarios.length > 0
      ? scenarios
      : buildDefaultSyntheticScenarios({ asOfDate: options.asOfDate });
  const rootCtx = createTraceContext({ parentTraceparent: options.parentTraceparent });
  const baseMs = Number.isFinite(options.nowMs) ? Math.trunc(options.nowMs) : Date.now();

  const spans = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const toolName = String(item.tool_name || "search_laws");
    const tier = item.tier || TOOL_TIER_MAP[toolName] || "free";
    const decision = String(item.decision || "ALLOW");
    const confidence = String(item.confidence || "high");
    const asOfDate = resolveAsOfDate(item.as_of_date || options.asOfDate);
    const httpStatus = Number.isInteger(item.http_status) ? item.http_status : 200;
    const latencyMs = Number.isFinite(item.latency_ms) && item.latency_ms >= 0 ? item.latency_ms : 100;

    const spanId = i === 0 ? rootCtx.spanId : generateSpanId();
    const startMs = baseMs + i * 10;
    const startNano = (BigInt(startMs) * 1_000_000n).toString();
    const endNano = (
      BigInt(startMs) * 1_000_000n +
      BigInt(Math.max(1, Math.round(latencyMs * 1_000_000)))
    ).toString();

    const attrs = {
      "gen_ai.operation.name": "execute_tool",
      "gen_ai.system": GEN_AI_SYSTEM,
      "gen_ai.tool.name": toolName,
      "mcp.method.name": "tools/call",
      "mcp.tool.name": toolName,
      "mcp.protocol.version": MCP_PROTOCOL_VERSION,
      "dos.law.surface": "mcp",
      "dos.law.transport": "mcp",
      "dos.law.operation": toolName,
      "dos.law.tier": tier,
      "dos.law.decision": decision,
      "dos.law.confidence": confidence,
      "dos.law.as_of_date": asOfDate,
      "dos.law.vbhn_warning": Boolean(item.vbhn_warning),
      "dos.law.decree_drift_alert": Boolean(item.decree_drift_alert),
      "dos.law.gate.blocked": decision === "HOLD",
      "dos.law.latency_ms": latencyMs,
      "dos.law.outcome": httpStatus >= 500 ? "http_5xx" : httpStatus >= 400 ? "http_4xx" : "ok",
      "http.request.method": "POST",
      "http.route": "/mcp/law",
      "http.response.status_code": httpStatus,
      ...(item.superseded_decree ? { "dos.law.superseded_decree": item.superseded_decree } : {}),
      ...(item.replacement_decree ? { "dos.law.replacement_decree": item.replacement_decree } : {}),
      ...(item.procedure_code ? { "dos.law.procedure.code": item.procedure_code } : {}),
      ...(item.note ? { "dos.law.scenario.note": String(item.note).slice(0, 256) } : {}),
    };

    const span = {
      traceId: rootCtx.traceId,
      spanId,
      name: `mcp.tool.${toolName}`,
      kind: 3, // SPAN_KIND_CLIENT
      startTimeUnixNano: startNano,
      endTimeUnixNano: endNano,
      attributes: toOtlpAttributes(attrs, extraSecrets),
      status: {
        code: httpStatus >= 500 || decision === "HOLD" ? 2 : 1,
        ...(decision === "HOLD" ? { message: `dos.law.decision=HOLD (${confidence})` } : {}),
      },
    };
    if (rootCtx.parentSpanId) {
      span.parentSpanId = rootCtx.parentSpanId;
    }
    spans.push(span);
  }

  const payload = {
    resourceSpans: [
      {
        resource: {
          attributes: buildResourceAttributes(options, extraSecrets),
        },
        scopeSpans: [
          {
            scope: {
              name: INSTRUMENTATION_SCOPE_NAME,
              version: INSTRUMENTATION_SCOPE_VERSION,
            },
            spans,
          },
        ],
      },
    ],
  };

  const serialized = JSON.stringify(payload);
  const redactionVerified = !hasUnredactedSecret(serialized, extraSecrets);
  if (!redactionVerified) {
    throw new Error("Redaction guard blocked OTLP trace export: unredacted secret detected.");
  }

  return {
    payload,
    traceparent: rootCtx.traceparent,
    spanCount: spans.length,
    redactionVerified,
  };
}

function buildHistogramBuckets(values, explicitBounds) {
  const counts = new Array(explicitBounds.length + 1).fill(0);
  let sum = 0;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;

  for (const v of values) {
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
    let placed = false;
    for (let i = 0; i < explicitBounds.length; i += 1) {
      if (v <= explicitBounds[i]) {
        counts[i] += 1;
        placed = true;
        break;
      }
    }
    if (!placed) {
      counts[explicitBounds.length] += 1;
    }
  }

  return {
    count: String(values.length),
    sum: Number(sum.toFixed(2)),
    min: values.length ? min : 0,
    max: values.length ? max : 0,
    bucketCounts: counts.map(String),
    explicitBounds: [...explicitBounds],
  };
}

/**
 * Builds an OTLP/HTTP JSON `ExportMetricsServiceRequest` (`POST /v1/metrics`)
 * aligned with Grafana, Prometheus SLO alerts, and Datadog dashboard queries.
 *
 * @param {Array<object>=} scenarios
 * @param {{
 *   serviceName?: string,
 *   environment?: string,
 *   asOfDate?: string,
 *   extraSecrets?: string[],
 *   nowMs?: number,
 *   redactionEventsCount?: number,
 * }=} options
 * @return {{ payload: object, metricCount: number, dataPointCount: number, redactionVerified: boolean }}
 */
export function buildOtlpMetricsPayload(scenarios, options = {}) {
  const extraSecrets = Array.isArray(options.extraSecrets) ? options.extraSecrets : [];
  const items =
    Array.isArray(scenarios) && scenarios.length > 0
      ? scenarios
      : buildDefaultSyntheticScenarios({ asOfDate: options.asOfDate });

  const nowMs = Number.isFinite(options.nowMs) ? Math.trunc(options.nowMs) : Date.now();
  const startTimeUnixNano = (BigInt(nowMs - 60_000) * 1_000_000n).toString();
  const timeUnixNano = (BigInt(nowMs) * 1_000_000n).toString();

  const requestGroups = new Map();
  const latencyGroups = new Map();
  const decisionGroups = new Map();
  let vbhnCount = 0;
  const driftGroups = new Map();

  for (const item of items) {
    const toolName = String(item.tool_name || "search_laws");
    const tier = item.tier || TOOL_TIER_MAP[toolName] || "free";
    const decision = String(item.decision || "ALLOW");
    const confidence = String(item.confidence || "high");
    const httpStatus = Number.isInteger(item.http_status) ? item.http_status : 200;
    const outcome = httpStatus >= 500 ? "http_5xx" : httpStatus >= 400 ? "http_4xx" : "ok";
    const latencyMs = Number.isFinite(item.latency_ms) && item.latency_ms >= 0 ? item.latency_ms : 100;

    const reqKey = JSON.stringify([toolName, tier, httpStatus, outcome]);
    if (!requestGroups.has(reqKey)) {
      requestGroups.set(reqKey, { toolName, tier, httpStatus, outcome, count: 0 });
    }
    requestGroups.get(reqKey).count += 1;

    const latKey = JSON.stringify([toolName, tier]);
    if (!latencyGroups.has(latKey)) {
      latencyGroups.set(latKey, { toolName, tier, values: [] });
    }
    latencyGroups.get(latKey).values.push(latencyMs);

    const decKey = JSON.stringify([toolName, tier, decision, confidence]);
    if (!decisionGroups.has(decKey)) {
      decisionGroups.set(decKey, { toolName, tier, decision, confidence, count: 0 });
    }
    decisionGroups.get(decKey).count += 1;

    if (item.vbhn_warning) vbhnCount += 1;

    if (item.decree_drift_alert) {
      const superseded = String(item.superseded_decree || "01/2021/NĐ-CP");
      const replacement = String(item.replacement_decree || "168/2025/NĐ-CP");
      const dKey = JSON.stringify([superseded, replacement]);
      if (!driftGroups.has(dKey)) {
        driftGroups.set(dKey, { superseded, replacement, count: 0 });
      }
      driftGroups.get(dKey).count += 1;
    }
  }

  const makeCounterMetric = (name, description, dataPoints) => ({
    name,
    description,
    unit: "1",
    sum: {
      aggregationTemporality: 2, // CUMULATIVE
      isMonotonic: true,
      dataPoints,
    },
  });

  const requestDataPoints = Array.from(requestGroups.values()).map(
    ({ toolName, tier, httpStatus, outcome, count }) => ({
      attributes: toOtlpAttributes(
        {
          "mcp.tool.name": toolName,
          "dos.law.tier": tier,
          "http.response.status_code": httpStatus,
          "dos.law.outcome": outcome,
        },
        extraSecrets
      ),
      startTimeUnixNano,
      timeUnixNano,
      asInt: String(count),
    })
  );

  const latencyDataPoints = Array.from(latencyGroups.values()).map(
    ({ toolName, tier, values }) => ({
      attributes: toOtlpAttributes(
        {
          "mcp.tool.name": toolName,
          "dos.law.tier": tier,
        },
        extraSecrets
      ),
      startTimeUnixNano,
      timeUnixNano,
      ...buildHistogramBuckets(values, HISTOGRAM_BOUNDS_MS),
    })
  );

  const decisionDataPoints = Array.from(decisionGroups.values()).map(
    ({ toolName, tier, decision, confidence, count }) => ({
      attributes: toOtlpAttributes(
        {
          "mcp.tool.name": toolName,
          "dos.law.tier": tier,
          "dos.law.decision": decision,
          "dos.law.confidence": confidence,
        },
        extraSecrets
      ),
      startTimeUnixNano,
      timeUnixNano,
      asInt: String(count),
    })
  );

  const vbhnDataPoints = [
    {
      attributes: toOtlpAttributes({ "dos.law.surface": "mcp" }, extraSecrets),
      startTimeUnixNano,
      timeUnixNano,
      asInt: String(vbhnCount),
    },
  ];

  const driftDataPoints =
    driftGroups.size > 0
      ? Array.from(driftGroups.values()).map(({ superseded, replacement, count }) => ({
          attributes: toOtlpAttributes(
            {
              superseded_decree: superseded,
              replacement_decree: replacement,
            },
            extraSecrets
          ),
          startTimeUnixNano,
          timeUnixNano,
          asInt: String(count),
        }))
      : [
          {
            attributes: toOtlpAttributes(
              {
                superseded_decree: "01/2021/NĐ-CP",
                replacement_decree: "168/2025/NĐ-CP",
              },
              extraSecrets
            ),
            startTimeUnixNano,
            timeUnixNano,
            asInt: "0",
          },
        ];

  const redactionEventsCount = Number.isInteger(options.redactionEventsCount)
    ? options.redactionEventsCount
    : 1;

  const metrics = [
    makeCounterMetric(
      "dos.law.mcp.requests",
      "Total Streamable HTTP MCP 2025-03-26 tool requests.",
      requestDataPoints
    ),
    {
      name: "dos.law.mcp.duration.milliseconds",
      description: "MCP tool execution latency histogram in milliseconds.",
      unit: "ms",
      histogram: {
        aggregationTemporality: 2, // CUMULATIVE
        dataPoints: latencyDataPoints,
      },
    },
    makeCounterMetric(
      "dos.law.mcp.gate.decisions",
      "Legal citation and execution gate decisions (ALLOW/WARN/HOLD) and confidence.",
      decisionDataPoints
    ),
    makeCounterMetric(
      "dos.law.mcp.vbhn.warnings",
      "VBHN (Văn bản hợp nhất) primary-source citation warnings.",
      vbhnDataPoints
    ),
    makeCounterMetric(
      "dos.law.mcp.decree.drift.alerts",
      "Superseded decree drift alerts (including #545 01/2021/NĐ-CP -> 168/2025/NĐ-CP).",
      driftDataPoints
    ),
    makeCounterMetric(
      "dos.law.mcp.redaction.events",
      "Successful secret redaction events across telemetry payloads.",
      [
        {
          attributes: toOtlpAttributes({ "dos.law.surface": "mcp" }, extraSecrets),
          startTimeUnixNano,
          timeUnixNano,
          asInt: String(redactionEventsCount),
        },
      ]
    ),
    makeCounterMetric(
      "dos.law.mcp.redaction.failures",
      "Zero-tolerance telemetry secret redaction failures (must stay 0).",
      [
        {
          attributes: toOtlpAttributes({ "dos.law.surface": "mcp" }, extraSecrets),
          startTimeUnixNano,
          timeUnixNano,
          asInt: "0",
        },
      ]
    ),
  ];

  const payload = {
    resourceMetrics: [
      {
        resource: {
          attributes: buildResourceAttributes(options, extraSecrets),
        },
        scopeMetrics: [
          {
            scope: {
              name: INSTRUMENTATION_SCOPE_NAME,
              version: INSTRUMENTATION_SCOPE_VERSION,
            },
            metrics,
          },
        ],
      },
    ],
  };

  const serialized = JSON.stringify(payload);
  const redactionVerified = !hasUnredactedSecret(serialized, extraSecrets);
  if (!redactionVerified) {
    throw new Error("Redaction guard blocked OTLP metrics export: unredacted secret detected.");
  }

  const dataPointCount =
    requestDataPoints.length +
    latencyDataPoints.length +
    decisionDataPoints.length +
    vbhnDataPoints.length +
    driftDataPoints.length +
    2;

  return {
    payload,
    metricCount: metrics.length,
    dataPointCount,
    redactionVerified,
  };
}

// ============================================================================
// 4. Hardened Loopback OTLP Receiver (for `--offline` & Unit Verification)
// ============================================================================

function sendJson(res, status, body, extraHeaders = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text, "utf8"),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(text);
}

/**
 * Creates a hardened loopback-only (`127.0.0.1`) OTLP/HTTP JSON receiver supporting
 * `POST /v1/traces` and `POST /v1/metrics`, enforcing `application/json` (`415`) and
 * strict byte caps (`413 Payload Too Large`).
 *
 * @param {{ maxBodyBytes?: number }=} options
 */
export function createLoopbackOtlpReceiver(options = {}) {
  const maxBodyBytes =
    Number.isInteger(options.maxBodyBytes) && options.maxBodyBytes > 0
      ? options.maxBodyBytes
      : DEFAULT_MAX_BODY_BYTES;

  const received = {
    traces: [],
    metrics: [],
  };

  const server = createServer(async (req, res) => {
    let pathname = "/";
    try {
      pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
    } catch {
      sendJson(res, 400, { error: "malformed_url" });
      return;
    }

    if (pathname !== "/v1/traces" && pathname !== "/v1/metrics") {
      sendJson(res, 404, { error: "not_found" });
      return;
    }

    if ((req.method || "").toUpperCase() !== "POST") {
      sendJson(res, 405, { error: "method_not_allowed" }, { Allow: "POST" });
      return;
    }

    const contentType = String(req.headers["content-type"] || "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    if (contentType !== "application/json") {
      sendJson(res, 415, { error: "unsupported_media_type" });
      return;
    }

    let rawBody;
    try {
      rawBody = await readRequestBodyBounded(req, maxBodyBytes);
    } catch (err) {
      if (err instanceof HttpPayloadTooLargeError) {
        sendJson(res, 413, { error: "payload_too_large", max_body_bytes: maxBodyBytes }, { Connection: "close" });
        return;
      }
      if (err instanceof HttpBadRequestError) {
        sendJson(res, 400, { error: "bad_request" });
        return;
      }
      sendJson(res, 400, { error: "invalid_body" });
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      sendJson(res, 400, { error: "invalid_json" });
      return;
    }

    const traceparent = Array.isArray(req.headers.traceparent)
      ? req.headers.traceparent[0]
      : req.headers.traceparent;

    if (pathname === "/v1/traces") {
      if (!Array.isArray(parsed?.resourceSpans)) {
        sendJson(res, 400, { error: "missing_resourceSpans" });
        return;
      }
      received.traces.push({
        traceparent: traceparent || null,
        bytes: Buffer.byteLength(rawBody, "utf8"),
        payload: parsed,
      });
      sendJson(res, 200, { partialSuccess: {} });
      return;
    }

    if (!Array.isArray(parsed?.resourceMetrics)) {
      sendJson(res, 400, { error: "missing_resourceMetrics" });
      return;
    }
    received.metrics.push({
      traceparent: traceparent || null,
      bytes: Buffer.byteLength(rawBody, "utf8"),
      payload: parsed,
    });
    sendJson(res, 200, { partialSuccess: {} });
  });

  server.requestTimeout = 15_000;
  server.headersTimeout = 5_000;

  return {
    server,
    received,
    start: () =>
      new Promise((resolveStart, rejectStart) => {
        server.once("error", rejectStart);
        server.listen(0, "127.0.0.1", () => {
          server.off("error", rejectStart);
          const addr = server.address();
          resolveStart({
            port: addr.port,
            baseUrl: `http://127.0.0.1:${addr.port}`,
          });
        });
      }),
    close: () =>
      new Promise((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}

// ============================================================================
// 5. OTLP/HTTP JSON Emitter (Live & Offline Loopback Verification)
// ============================================================================

export class OtlpEmitter {
  /**
   * @param {{
   *   endpoint: string,
   *   bearerToken?: string,
   *   datadogApiKey?: string,
   *   serviceName?: string,
   *   environment?: string,
   *   parentTraceparent?: string,
   *   extraSecrets?: string[],
   *   allowLoopbackHttp?: boolean,
   *   allowClusterLocalHttp?: boolean,
   *   allowedLoopbackPorts?: number[],
   *   timeoutMs?: number,
   *   maxBodyBytes?: number,
   *   maxResponseBytes?: number,
   *   fetchImpl?: typeof fetch,
   * }} options
   */
  constructor(options = {}) {
    const urlOpts = {
      allowLoopbackHttp: options.allowLoopbackHttp === true,
      allowClusterLocalHttp: options.allowClusterLocalHttp === true,
      allowedLoopbackPorts: options.allowedLoopbackPorts,
    };
    this.baseUrl = validateOtlpEndpoint(options.endpoint, { ...urlOpts, signal: "base" });
    this.tracesUrl = validateOtlpEndpoint(options.endpoint, { ...urlOpts, signal: "traces" });
    this.metricsUrl = validateOtlpEndpoint(options.endpoint, { ...urlOpts, signal: "metrics" });
    this.bearerToken = String(options.bearerToken || "").trim();
    this.datadogApiKey = String(options.datadogApiKey || "").trim();

    // Never transmit authentication credentials over cleartext HTTP to non-loopback hosts
    const parsedBase = new URL(this.baseUrl);
    const isLoopback = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]).has(
      parsedBase.hostname.toLowerCase()
    );
    if (parsedBase.protocol === "http:" && !isLoopback && (this.bearerToken || this.datadogApiKey)) {
      throw new Error(
        "SSRF/Transport guard: refusing to send OTLP credentials over cleartext HTTP to a non-loopback host."
      );
    }
    this.serviceName = String(options.serviceName || DEFAULT_SERVICE_NAME).trim();
    this.environment = String(options.environment || DEFAULT_DEPLOYMENT_ENV).trim();
    this.parentTraceparent = options.parentTraceparent;
    this.extraSecrets = Array.isArray(options.extraSecrets) ? options.extraSecrets : [];
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
    this.maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    this.fetchImpl = options.fetchImpl;
  }

  #buildHeaders(traceparent) {
    const headers = {
      "content-type": "application/json",
      accept: "application/json",
      traceparent,
    };
    if (this.bearerToken) {
      headers.authorization = `Bearer ${this.bearerToken}`;
    }
    if (this.datadogApiKey) {
      headers["dd-api-key"] = this.datadogApiKey;
    }
    return headers;
  }

  #allSecrets() {
    return [
      ...this.extraSecrets,
      ...(this.bearerToken ? [this.bearerToken] : []),
      ...(this.datadogApiKey ? [this.datadogApiKey] : []),
    ];
  }

  /**
   * Emits both traces (`/v1/traces`) and metrics (`/v1/metrics`) for the provided scenarios.
   *
   * @param {Array<object>=} scenarios
   * @param {{ asOfDate?: string, nowMs?: number }=} opts
   */
  async emit(scenarios, opts = {}) {
    const allSecrets = this.#allSecrets();
    const asOfDate = resolveAsOfDate(opts.asOfDate);

    const traceBundle = buildOtlpTracePayload(scenarios, {
      serviceName: this.serviceName,
      environment: this.environment,
      asOfDate,
      parentTraceparent: this.parentTraceparent,
      extraSecrets: allSecrets,
      nowMs: opts.nowMs,
    });

    const metricBundle = buildOtlpMetricsPayload(scenarios, {
      serviceName: this.serviceName,
      environment: this.environment,
      asOfDate,
      extraSecrets: allSecrets,
      nowMs: opts.nowMs,
    });

    const headers = this.#buildHeaders(traceBundle.traceparent);

    const traceRes = await safeFetchJson(this.tracesUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(traceBundle.payload),
      timeoutMs: this.timeoutMs,
      maxBodyBytes: this.maxBodyBytes,
      maxResponseBytes: this.maxResponseBytes,
      extraSecrets: allSecrets,
      fetchImpl: this.fetchImpl,
    });

    if (!traceRes.ok) {
      throw new Error(
        `OTLP trace export failed with HTTP ${traceRes.status}: ${traceRes.text.slice(0, 240)}`
      );
    }
    const rejectedSpans = Number(traceRes.json?.partialSuccess?.rejectedSpans ?? 0);
    if (Number.isFinite(rejectedSpans) && rejectedSpans > 0) {
      const msg = String(traceRes.json?.partialSuccess?.errorMessage || "unknown reason");
      throw new Error(
        `OTLP trace export rejected ${rejectedSpans} span(s): ${redactSecrets(msg, allSecrets)}`
      );
    }

    const metricRes = await safeFetchJson(this.metricsUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(metricBundle.payload),
      timeoutMs: this.timeoutMs,
      maxBodyBytes: this.maxBodyBytes,
      maxResponseBytes: this.maxResponseBytes,
      extraSecrets: allSecrets,
      fetchImpl: this.fetchImpl,
    });

    if (!metricRes.ok) {
      throw new Error(
        `OTLP metrics export failed with HTTP ${metricRes.status}: ${metricRes.text.slice(0, 240)}`
      );
    }
    const rejectedDataPoints = Number(metricRes.json?.partialSuccess?.rejectedDataPoints ?? 0);
    if (Number.isFinite(rejectedDataPoints) && rejectedDataPoints > 0) {
      const msg = String(metricRes.json?.partialSuccess?.errorMessage || "unknown reason");
      throw new Error(
        `OTLP metrics export rejected ${rejectedDataPoints} data point(s): ${redactSecrets(msg, allSecrets)}`
      );
    }

    return {
      ok: true,
      version: PACKAGE_VERSION,
      as_of_date: asOfDate,
      service_name: this.serviceName,
      environment: this.environment,
      mcp_protocol_version: MCP_PROTOCOL_VERSION,
      traceparent: traceBundle.traceparent,
      traces: {
        endpoint: this.tracesUrl,
        status: traceRes.status,
        spans_sent: traceBundle.spanCount,
        redaction_verified: traceBundle.redactionVerified,
      },
      metrics: {
        endpoint: this.metricsUrl,
        status: metricRes.status,
        metrics_sent: metricBundle.metricCount,
        datapoints_sent: metricBundle.dataPointCount,
        redaction_verified: metricBundle.redactionVerified,
      },
      disclaimer: BILINGUAL_DISCLAIMER,
    };
  }
}

/**
 * Convenience runner supporting both `--offline` loopback roundtrip verification
 * (spins up an ephemeral `127.0.0.1` OTLP receiver, sends GenAI spans & metrics,
 * verifies zero leaked secrets on the wire, and tears down cleanly) and live OTLP push.
 *
 * @param {{
 *   offline?: boolean,
 *   endpoint?: string,
 *   bearerToken?: string,
 *   datadogApiKey?: string,
 *   serviceName?: string,
 *   environment?: string,
 *   asOfDate?: string,
 *   parentTraceparent?: string,
 *   scenarios?: Array<object>,
 *   extraSecrets?: string[],
 *   allowLoopbackHttp?: boolean,
 *   allowClusterLocalHttp?: boolean,
 *   maxBodyBytes?: number,
 * }=} options
 */
export async function emitSyntheticTelemetry(options = {}) {
  const scenarios =
    Array.isArray(options.scenarios) && options.scenarios.length > 0
      ? options.scenarios
      : buildDefaultSyntheticScenarios({ asOfDate: options.asOfDate });

  if (options.offline) {
    const receiver = createLoopbackOtlpReceiver({ maxBodyBytes: options.maxBodyBytes });
    const { baseUrl, port } = await receiver.start();
    try {
      const emitter = new OtlpEmitter({
        endpoint: baseUrl,
        serviceName: options.serviceName,
        environment: options.environment,
        parentTraceparent: options.parentTraceparent,
        extraSecrets: options.extraSecrets,
        allowLoopbackHttp: true,
        allowedLoopbackPorts: [port],
        maxBodyBytes: options.maxBodyBytes,
      });
      const result = await emitter.emit(scenarios, { asOfDate: options.asOfDate });
      return {
        ...result,
        mode: "offline-loopback",
        loopback_verified: {
          trace_batches_received: receiver.received.traces.length,
          metric_batches_received: receiver.received.metrics.length,
          traceparent_matched:
            receiver.received.traces[0]?.traceparent === result.traceparent &&
            receiver.received.metrics[0]?.traceparent === result.traceparent,
        },
      };
    } finally {
      await receiver.close();
    }
  }

  if (!options.endpoint || !String(options.endpoint).trim()) {
    throw new Error(
      "Live OTLP emit requires --endpoint or OTEL_EXPORTER_OTLP_ENDPOINT (or pass --offline for loopback verification)."
    );
  }

  const emitter = new OtlpEmitter({
    endpoint: options.endpoint,
    bearerToken: options.bearerToken,
    datadogApiKey: options.datadogApiKey,
    serviceName: options.serviceName,
    environment: options.environment,
    parentTraceparent: options.parentTraceparent,
    extraSecrets: options.extraSecrets,
    allowLoopbackHttp: options.allowLoopbackHttp === true,
    allowClusterLocalHttp: options.allowClusterLocalHttp === true,
    maxBodyBytes: options.maxBodyBytes,
  });
  const result = await emitter.emit(scenarios, { asOfDate: options.asOfDate });
  return {
    ...result,
    mode: "live",
  };
}
