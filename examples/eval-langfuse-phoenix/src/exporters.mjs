/**
 * Zero-dependency Langfuse Batch Ingestion API & Arize Phoenix (OpenInference
 * OTLP/HTTP JSON) exporters for `examples/eval-langfuse-phoenix/`.
 *
 * - Langfuse: `POST /api/public/ingestion`, HTTP Basic auth
 *   (`LANGFUSE_PUBLIC_KEY:LANGFUSE_SECRET_KEY`), `trace-create` + `score-create` events.
 * - Arize Phoenix: `POST /v1/traces`, OTLP/HTTP JSON `ExportTraceServiceRequest`,
 *   `openinference.span.kind: "EVALUATOR"`, `dos.law.eval.*` semantic attributes,
 *   and W3C `traceparent` header.
 *
 * All outbound requests enforce strict HTTPS/loopback allowlists, `redirect: "manual"`
 * fail-closed SSRF guards, bounded response reading, and deep secret redaction.
 *
 * @license Apache-2.0
 */

import { randomBytes, randomUUID } from "node:crypto";
import { AXIS_NAMES } from "./evaluator.mjs";
import {
  DEFAULT_LANGFUSE_BASE_URL,
  DEFAULT_PHOENIX_ENDPOINT,
  DEFAULT_TIMEOUT_MS,
  MAX_RESPONSE_BYTES,
  PACKAGE_VERSION,
  redactSecrets,
  safeFetchJson,
  validateLangfuseBaseUrl,
  validatePhoenixEndpoint,
} from "./security.mjs";

export const INSTRUMENTATION_SCOPE_NAME = "@dos.ai/law-eval-langfuse-phoenix";
export const INSTRUMENTATION_SCOPE_VERSION = PACKAGE_VERSION;
export const DEFAULT_PHOENIX_PROJECT_NAME = "dos-law-citation-eval";

const TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const ZERO_TRACE_ID = "0".repeat(32);
const ZERO_SPAN_ID = "0".repeat(16);

const OTLP_DOUBLE_ATTRIBUTE_KEYS = new Set([
  "dos.law.eval.overall_score",
  "dos.law.eval.citation_grounding",
  "dos.law.eval.superseded_decree",
  "dos.law.eval.vbhn_primary_source",
  "dos.law.eval.tthc_drift",
  "dos.law.eval.disclaimer_presence",
]);

// ============================================================================
// 1. W3C Trace Context Utilities
// ============================================================================

/**
 * Generates a W3C-compliant 16-byte (32 lowercase hex) trace ID.
 * @return {string}
 */
export function generateTraceId() {
  for (let i = 0; i < 5; i += 1) {
    const id = randomBytes(16).toString("hex");
    if (id !== ZERO_TRACE_ID) return id;
  }
  return "00000000000000000000000000000001";
}

/**
 * Generates a W3C-compliant 8-byte (16 lowercase hex) span ID.
 * @return {string}
 */
export function generateSpanId() {
  for (let i = 0; i < 5; i += 1) {
    const id = randomBytes(8).toString("hex");
    if (id !== ZERO_SPAN_ID) return id;
  }
  return "0000000000000001";
}

/**
 * Parses and validates a W3C `traceparent` header (`00-<32hex>-<16hex>-<2hex>`).
 * Returns `null` when invalid or all-zero.
 *
 * @param {unknown} header
 * @return {{ version: string, traceId: string, spanId: string, traceFlags: string } | null}
 */
export function parseTraceparent(header) {
  if (typeof header !== "string") return null;
  const match = TRACEPARENT_RE.exec(header.trim());
  if (!match) return null;
  const [, traceId, spanId, traceFlags] = match;
  if (traceId === ZERO_TRACE_ID || spanId === ZERO_SPAN_ID) return null;
  return { version: "00", traceId, spanId, traceFlags };
}

/**
 * Formats a W3C `traceparent` header value.
 *
 * @param {{ traceId: string, spanId: string, traceFlags?: string }} ctx
 * @return {string}
 */
export function formatTraceparent({ traceId, spanId, traceFlags = "01" }) {
  return `00-${traceId}-${spanId}-${traceFlags}`;
}

/**
 * Creates a W3C trace context, inheriting `traceId` and `parentSpanId` when a valid
 * `parentTraceparent` is provided.
 *
 * @param {{ parentTraceparent?: string, sampled?: boolean }=} opts
 */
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
// 2. Langfuse Ingestion API Exporter (POST /api/public/ingestion)
// ============================================================================

/**
 * Builds a Langfuse Batch Ingestion API payload (`trace-create` + `score-create`
 * events) from an `evaluateDataset` report, deeply redacting any secrets.
 *
 * @param {object} report
 * @param {{ extraSecrets?: string[], now?: Date }=} options
 * @return {{ batch: Array<object>, metadata: object }}
 */
export function buildLangfuseIngestionBatch(report, options = {}) {
  const extraSecrets = Array.isArray(options.extraSecrets) ? options.extraSecrets : [];
  const timestamp = (options.now instanceof Date ? options.now : new Date()).toISOString();
  const safeDatasetName = String(
    redactSecrets(String(report?.dataset_name || "unnamed-dataset"), extraSecrets)
  ).slice(0, 128);
  const batch = [];

  for (const item of report?.results ?? []) {
    const traceId = randomUUID();
    const safeCaseId = String(redactSecrets(String(item.case_id || "case"), extraSecrets)).slice(
      0,
      128
    );
    const safeQuestion = String(redactSecrets(String(item.question || ""), extraSecrets));
    const safeFindings = redactSecrets(
      (item.findings || []).map((f) => ({
        code: String(f.code || ""),
        severity: String(f.severity || ""),
        message: String(f.message || ""),
      })),
      extraSecrets
    );
    const safeTags = (item.tags || [])
      .slice(0, 8)
      .map((t) => String(redactSecrets(String(t), extraSecrets)).slice(0, 64));

    batch.push({
      id: randomUUID(),
      timestamp,
      type: "trace-create",
      body: {
        id: traceId,
        timestamp,
        name: "dos-law-citation-eval",
        input: {
          case_id: safeCaseId,
          question: safeQuestion,
          as_of_date: item.as_of_date,
        },
        output: {
          verdict: item.verdict,
          overall_score: item.overall_score,
          findings_count: safeFindings.length,
          findings: safeFindings,
        },
        metadata: {
          evaluator: "dos-law-eval-langfuse-phoenix",
          evaluator_version: PACKAGE_VERSION,
          dataset_name: safeDatasetName,
          mode: item.mode,
          as_of_date: item.as_of_date,
          verdict: item.verdict,
        },
        tags: [
          "dos-law",
          "vn-legal-eval",
          `mode:${item.mode}`,
          `verdict:${item.verdict}`,
          ...safeTags,
        ],
      },
    });

    // Overall composite score
    batch.push({
      id: randomUUID(),
      timestamp,
      type: "score-create",
      body: {
        id: randomUUID(),
        traceId,
        name: "dos.law.eval.overall",
        value: item.overall_score,
        dataType: "NUMERIC",
        comment: String(
          redactSecrets(
            `Verdict=${item.verdict}; findings=${safeFindings.length}; as_of=${item.as_of_date}`,
            extraSecrets
          )
        ),
      },
    });

    // 5 individual deterministic axis scores
    for (const axisName of AXIS_NAMES) {
      const axis = item.axes?.[axisName];
      if (!axis) continue;
      const axisFindingSummary = (axis.findings || [])
        .map((f) => f.code)
        .join(", ");
      batch.push({
        id: randomUUID(),
        timestamp,
        type: "score-create",
        body: {
          id: randomUUID(),
          traceId,
          name: `dos.law.eval.${axisName}`,
          value: axis.score,
          dataType: "NUMERIC",
          comment: String(
            redactSecrets(
              axisFindingSummary || `${axisName}: ${axis.passed ? "PASS" : "FAIL"}`,
              extraSecrets
            )
          ),
        },
      });
    }
  }

  return {
    batch,
    metadata: {
      sdk_name: "dos-law-eval-langfuse-phoenix",
      sdk_version: PACKAGE_VERSION,
      dataset_name: safeDatasetName,
      as_of_date: report?.as_of_date || "",
    },
  };
}

export class LangfuseExporter {
  /**
   * @param {{
   *   baseUrl?: string,
   *   publicKey: string,
   *   secretKey: string,
   *   extraSecrets?: string[],
   *   allowLoopbackHttp?: boolean,
   *   timeoutMs?: number,
   *   maxResponseBytes?: number,
   *   fetchImpl?: typeof fetch,
   * }} options
   */
  constructor(options = {}) {
    this.baseUrl = validateLangfuseBaseUrl(
      options.baseUrl || DEFAULT_LANGFUSE_BASE_URL,
      { allowLoopbackHttp: options.allowLoopbackHttp === true }
    );
    this.publicKey = String(options.publicKey || "").trim();
    this.secretKey = String(options.secretKey || "").trim();
    if (!this.publicKey || !this.secretKey) {
      throw new Error(
        "LangfuseExporter requires non-empty publicKey (LANGFUSE_PUBLIC_KEY) and secretKey (LANGFUSE_SECRET_KEY)."
      );
    }
    this.extraSecrets = Array.isArray(options.extraSecrets) ? options.extraSecrets : [];
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxResponseBytes = options.maxResponseBytes ?? MAX_RESPONSE_BYTES;
    this.fetchImpl = options.fetchImpl;
  }

  get ingestionUrl() {
    return `${this.baseUrl}/api/public/ingestion`;
  }

  /**
   * Exports an `evaluateDataset` report to Langfuse `POST /api/public/ingestion`.
   *
   * @param {object} report
   * @return {Promise<{ exporter: "langfuse", status: number, events_sent: number, traces_sent: number, scores_sent: number }>}
   */
  async exportReport(report) {
    const basicToken = Buffer.from(
      `${this.publicKey}:${this.secretKey}`,
      "utf8"
    ).toString("base64");
    const extraSecrets = [...this.extraSecrets, this.secretKey, this.publicKey, basicToken];
    const payload = buildLangfuseIngestionBatch(report, { extraSecrets });

    const res = await safeFetchJson(this.ingestionUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        authorization: `Basic ${basicToken}`,
      },
      body: JSON.stringify(payload),
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      extraSecrets,
      fetchImpl: this.fetchImpl,
    });

    if (res.status !== 200 && res.status !== 201 && res.status !== 207) {
      throw new Error(
        `Langfuse ingestion failed with HTTP ${res.status}: ${res.text.slice(0, 240)}`
      );
    }

    if (res.status === 207) {
      if (!res.json || typeof res.json !== "object") {
        throw new Error("Langfuse HTTP 207 ingestion response was not valid JSON.");
      }
      if (Array.isArray(res.json.errors) && res.json.errors.length > 0) {
        const redactedErrors = redactSecrets(res.json.errors, extraSecrets);
        throw new Error(
          `Langfuse ingestion returned partial errors (${res.json.errors.length}): ${JSON.stringify(redactedErrors).slice(0, 240)}`
        );
      }
    }

    const tracesSent = payload.batch.filter((e) => e.type === "trace-create").length;
    const scoresSent = payload.batch.filter((e) => e.type === "score-create").length;

    return {
      exporter: "langfuse",
      status: res.status,
      events_sent: payload.batch.length,
      traces_sent: tracesSent,
      scores_sent: scoresSent,
    };
  }
}

// ============================================================================
// 3. Arize Phoenix / OpenInference OTLP/HTTP JSON Exporter (POST /v1/traces)
// ============================================================================

function toOtlpAnyValue(key, value, extraSecrets = []) {
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number") {
    const safeNum = Number.isFinite(value) ? value : 0;
    if (OTLP_DOUBLE_ATTRIBUTE_KEYS.has(key)) {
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
    if (value === undefined || value === null) continue;
    attrs.push({ key, value: toOtlpAnyValue(key, value, extraSecrets) });
  }
  return attrs;
}

/**
 * Builds an Arize Phoenix / OpenInference OTLP/HTTP JSON `ExportTraceServiceRequest`
 * payload with `openinference.span.kind: "EVALUATOR"` and `dos.law.eval.*` semantic
 * attributes.
 *
 * @param {object} report
 * @param {{
 *   projectName?: string,
 *   parentTraceparent?: string,
 *   extraSecrets?: string[],
 *   nowMs?: number,
 * }=} options
 * @return {{ payload: object, traceparent: string, spanCount: number }}
 */
export function buildPhoenixOtlpPayload(report, options = {}) {
  const extraSecrets = Array.isArray(options.extraSecrets) ? options.extraSecrets : [];
  const projectName = String(
    redactSecrets(options.projectName || DEFAULT_PHOENIX_PROJECT_NAME, extraSecrets)
  ).slice(0, 128);
  const safeDatasetName = String(
    redactSecrets(String(report?.dataset_name || "unnamed-dataset"), extraSecrets)
  ).slice(0, 128);

  const rootCtx = createTraceContext({ parentTraceparent: options.parentTraceparent });
  const baseMs = Number.isFinite(options.nowMs) ? Math.trunc(options.nowMs) : Date.now();
  const spans = [];

  for (let i = 0; i < (report?.results ?? []).length; i += 1) {
    const item = report.results[i];
    const spanId = i === 0 ? rootCtx.spanId : generateSpanId();
    const startNano = (BigInt(baseMs + i * 2) * 1_000_000n).toString();
    const endNano = (BigInt(baseMs + i * 2 + 1) * 1_000_000n).toString();

    const safeCaseId = String(redactSecrets(String(item.case_id || "case"), extraSecrets)).slice(
      0,
      128
    );

    // Redact and bound structured objects BEFORE JSON.stringify so serialized
    // attributes are ALWAYS valid JSON and escaped quotes never bypass redaction
    const safeInputObj = redactSecrets(
      {
        case_id: safeCaseId,
        question: String(item.question || "").slice(0, 1500),
        as_of_date: String(item.as_of_date || ""),
      },
      extraSecrets
    );
    const safeOutputObj = redactSecrets(
      {
        verdict: String(item.verdict || ""),
        overall_score: Number(item.overall_score),
        findings: (item.findings || []).slice(0, 15).map((f) => ({
          code: String(f.code || "").slice(0, 80),
          severity: String(f.severity || "").slice(0, 16),
        })),
      },
      extraSecrets
    );

    const spanAttributes = {
      "openinference.span.kind": "EVALUATOR",
      "input.value": JSON.stringify(safeInputObj),
      "input.mime_type": "application/json",
      "output.value": JSON.stringify(safeOutputObj),
      "output.mime_type": "application/json",
      "dos.law.eval.dataset_name": safeDatasetName,
      "dos.law.eval.case_id": safeCaseId,
      "dos.law.eval.mode": String(item.mode),
      "dos.law.eval.as_of_date": String(item.as_of_date),
      "dos.law.eval.verdict": String(item.verdict),
      "dos.law.eval.overall_score": Number(item.overall_score),
      "dos.law.eval.citation_grounding": Number(item.axes.citation_grounding.score),
      "dos.law.eval.superseded_decree": Number(item.axes.superseded_decree.score),
      "dos.law.eval.vbhn_primary_source": Number(item.axes.vbhn_primary_source.score),
      "dos.law.eval.tthc_drift": Number(item.axes.tthc_drift.score),
      "dos.law.eval.disclaimer_presence": Number(item.axes.disclaimer_presence.score),
      "dos.law.eval.citations_checked": Math.trunc(item.axes.citation_grounding.citations_checked),
      "dos.law.eval.superseded_detected": Boolean(item.axes.superseded_decree.superseded_detected),
      "dos.law.eval.vbhn_detected": Boolean(item.axes.vbhn_primary_source.vbhn_detected),
      "dos.law.eval.tthc_drift_detected": Boolean(item.axes.tthc_drift.tthc_drift_detected),
      "dos.law.eval.disclaimer_present": Boolean(item.axes.disclaimer_presence.passed),
      "dos.law.eval.findings_count": Math.trunc((item.findings || []).length),
    };

    const span = {
      traceId: rootCtx.traceId,
      spanId,
      name: `dos.law.eval.${safeCaseId.slice(0, 64)}`,
      kind: 1, // SPAN_KIND_INTERNAL
      startTimeUnixNano: startNano,
      endTimeUnixNano: endNano,
      attributes: toOtlpAttributes(spanAttributes, extraSecrets),
      status: {
        code: item.verdict === "FAIL" ? 2 : 1, // 1=OK, 2=ERROR
        ...(item.verdict === "FAIL"
          ? {
              message: String(
                redactSecrets(
                  (item.findings || []).map((f) => f.code).join(", ") || "EVAL_FAILED",
                  extraSecrets
                )
              ).slice(0, 256),
            }
          : {}),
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
          attributes: toOtlpAttributes(
            {
              "service.name": "dos-law-eval-langfuse-phoenix",
              "service.version": PACKAGE_VERSION,
              "openinference.project.name": projectName,
            },
            extraSecrets
          ),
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

  return {
    payload,
    traceparent: rootCtx.traceparent,
    spanCount: spans.length,
  };
}

export class PhoenixOtlpExporter {
  /**
   * @param {{
   *   endpoint?: string,
   *   apiKey?: string,
   *   projectName?: string,
   *   parentTraceparent?: string,
   *   extraSecrets?: string[],
   *   allowLoopbackHttp?: boolean,
   *   timeoutMs?: number,
   *   maxResponseBytes?: number,
   *   fetchImpl?: typeof fetch,
   * }} options
   */
  constructor(options = {}) {
    this.endpoint = validatePhoenixEndpoint(
      options.endpoint || DEFAULT_PHOENIX_ENDPOINT,
      { allowLoopbackHttp: options.allowLoopbackHttp === true }
    );
    this.apiKey = String(options.apiKey || "").trim();
    this.projectName = String(options.projectName || DEFAULT_PHOENIX_PROJECT_NAME).trim();
    this.parentTraceparent = options.parentTraceparent;
    this.extraSecrets = Array.isArray(options.extraSecrets) ? options.extraSecrets : [];
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxResponseBytes = options.maxResponseBytes ?? MAX_RESPONSE_BYTES;
    this.fetchImpl = options.fetchImpl;
  }

  get tracesUrl() {
    return `${this.endpoint}/v1/traces`;
  }

  /**
   * Exports an `evaluateDataset` report to Arize Phoenix via OTLP/HTTP JSON (`POST /v1/traces`).
   *
   * @param {object} report
   * @return {Promise<{ exporter: "phoenix", status: number, spans_sent: number, traceparent: string }>}
   */
  async exportReport(report) {
    const extraSecrets = [
      ...this.extraSecrets,
      ...(this.apiKey ? [this.apiKey] : []),
    ];
    const { payload, traceparent, spanCount } = buildPhoenixOtlpPayload(report, {
      projectName: this.projectName,
      parentTraceparent: this.parentTraceparent,
      extraSecrets,
    });

    const headers = {
      "content-type": "application/json",
      accept: "application/json",
      traceparent,
    };
    if (this.apiKey) {
      headers.authorization = `Bearer ${this.apiKey}`;
    }

    const res = await safeFetchJson(this.tracesUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      extraSecrets,
      fetchImpl: this.fetchImpl,
    });

    if (!res.ok) {
      throw new Error(
        `Arize Phoenix OTLP export failed with HTTP ${res.status}: ${res.text.slice(0, 240)}`
      );
    }

    const rejectedSpans = Number(res.json?.partialSuccess?.rejectedSpans ?? 0);
    if (Number.isFinite(rejectedSpans) && rejectedSpans > 0) {
      const msg = String(res.json?.partialSuccess?.errorMessage || "unknown reason");
      throw new Error(
        `Arize Phoenix OTLP export rejected ${rejectedSpans} span(s): ${redactSecrets(msg, extraSecrets)}`
      );
    }

    return {
      exporter: "phoenix",
      status: res.status,
      spans_sent: spanCount,
      traceparent,
    };
  }
}
