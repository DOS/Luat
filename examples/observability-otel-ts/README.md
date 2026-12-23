# OpenTelemetry Observability Starter for `@dos.ai/law` (TypeScript / Node.js)

> [Tiếng Việt](./README.vi.md)

Zero-dependency OpenTelemetry (**OTLP/HTTP JSON** + **W3C Trace Context**) starter for instrumenting calls to the **DOS Legal Core API** (`https://api.dos.ai/v1/law`, **37 REST operations**) and **Streamable HTTP MCP** (`https://api.dos.ai/mcp/law`, **22 MCP tools**).

## Features

- **Zero third-party runtime dependencies:** Uses only Node.js built-ins (`node:crypto`, `fetch`, `process.hrtime.bigint`). No `node_modules/` required.
- **W3C Trace Context (`traceparent` & `tracestate`):** Generates and propagates `00-<32hex>-<16hex>-01` across REST (`/v1/law/*`) and MCP (`/mcp/law`) calls, inheriting `traceId` and `parentSpanId` from upstream services.
- **Standard `dos.law.*` Semantic Attributes:**
  - `dos.law.operation` (`searchLaws`, `verifyCitation`, `checkBusinessRisk`, `checkInvoiceVendorRisk`, `searchCaseLawPrecedents`, `listTemplates`, `getTemplateById`, `downloadTemplateDocx`, `searchHsCodes`, `getHsCodeDetail`, `calculateHsTariff`, `searchProcedures`, `getProcedure`, or any of the 22 MCP tool names)
  - `dos.law.transport` (`rest` | `mcp`)
  - `dos.law.doc_uri` (canonical Vietnamese legal URI, e.g. `vn/nd/2020/123-nd-cp/art-10/cl-2`)
  - `dos.law.verdict` (`supported`, `expired`, `adverse_bulletin_recorded`, `issued_during_adverse_notice_window`, etc.)
  - `dos.law.confidence` (`high` | `medium` | `insufficient_evidence`)
  - `dos.law.risk_level` (`NONE` | `LOW` | `MEDIUM` | `HIGH` | `CRITICAL`)
  - `dos.law.hs.*` (`dos.law.hs.code`, `dos.law.hs.level`, `dos.law.hs.regime`, `dos.law.hs.co_form`)
  - `dos.law.procedure.*` (`dos.law.procedure.code`, `dos.law.procedure.level`, `dos.law.procedure.full_process`, `dos.law.procedure.drift_alert`, `dos.law.procedure.drift_severity`)
  - `dos.law.template.*` (`dos.law.template.source_type`, `dos.law.template.effectiveness_status`, `dos.law.template.file_type`)
  - `dos.law.latency_ms`, `dos.law.insufficient_evidence`, `dos.law.risk_hold`, `http.response.status_code`
- **Strict Secret & Taxpayer PII Redaction:** Allowlist-only span attributes plus regex scrubbing of `Authorization`, `dos_sk_*` API keys, webhook secrets, taxpayer MST codes, emails, phone numbers, and raw contract clauses before any OTLP export.
- **In-Memory Metrics Aggregator & OTLP/HTTP JSON Exporter:** Exports `POST /v1/traces` and `POST /v1/metrics` (total calls, error rate, p50/p95 latency, `insufficient_evidence` rate, and `HIGH`/`CRITICAL` risk hold rate) to `OTEL_EXPORTER_OTLP_ENDPOINT`.
- **Strict HTTPS / Loopback SSRF Guard:** Blocks cloud metadata IPs (`169.254.169.254`), RFC1918 private ranges, embedded URL credentials, non-HTTPS remote endpoints, and HTTP redirects (`redirect: "error"`).
- **Drop-in `@opentelemetry/api` Adapter:** Includes [`src/otel-api-adapter.ts.example`](./src/otel-api-adapter.ts.example) for teams already running `@opentelemetry/api` + `@opentelemetry/sdk-node`.

## Files

| File | Purpose |
| --- | --- |
| [`package.json`](./package.json) | Zero-dependency ESM package manifest (`node >= 22.0.0`) |
| [`src/otel-law-wrapper.mjs`](./src/otel-law-wrapper.mjs) | W3C `traceparent` wrapper, redactor, SSRF guard, metrics aggregator, and OTLP/HTTP JSON exporter |
| [`src/otel-api-adapter.ts.example`](./src/otel-api-adapter.ts.example) | Drop-in adapter for existing `@opentelemetry/api` pipelines |
| [`test/otel-ts.test.mjs`](./test/otel-ts.test.mjs) | Offline `node:test` suite with two loopback mock HTTP servers (mock DOS Legal Core API + mock OTLP collector) |

## Quickstart

```bash
export DOS_LAW_API_KEY="<YOUR_API_KEY>"
export OTEL_EXPORTER_OTLP_ENDPOINT="http://127.0.0.1:4318"
```

```js
import { createInstrumentedLawClient } from "./src/otel-law-wrapper.mjs";

const client = createInstrumentedLawClient({
  apiKey: process.env.DOS_LAW_API_KEY,
  baseUrl: "https://api.dos.ai/v1/law",
  mcpUrl: "https://api.dos.ai/mcp/law",
  otlpEndpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
  serviceName: "erp-legal-assistant",
});

const search = await client.searchLaws({
  query: "Điều kiện khấu trừ thuế GTGT đầu vào hóa đơn điện tử",
  as_of_date: "2026-12-20",
});

const citation = await client.verifyCitation(
  {
    cited_doc_number: "123/2020/NĐ-CP",
    cited_article: "Điều 10",
    as_of_date: "2026-12-20",
  },
  { parentTraceparent: search.traceparent }
);

// Flush buffered spans (/v1/traces) and aggregated metrics (/v1/metrics)
await client.flush();
console.log(client.getMetricsSnapshot());
```

## Offline Tests

Run the self-contained offline test suite (no external network calls, no `npm install` needed):

```bash
node --test test/otel-ts.test.mjs
```
