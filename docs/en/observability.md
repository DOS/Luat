# Production Observability, OpenTelemetry & SLO Guide

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./vi/observability.md)
> **Zero-Dependency OTel Starters & Dashboards:** [Go](../examples/observability-otel-go/README.md) · [TypeScript / Node.js](../examples/observability-otel-ts/README.md) · [Python](../examples/observability-otel-python/README.md) · [Grafana/Datadog OTel GenAI MCP Gateway Pack](../examples/otel-grafana-datadog-dashboards/README.md)

This guide defines the canonical **OpenTelemetry (`dos.law.*`) semantic conventions**, **privacy & secret redaction controls**, **production SLOs**, **PromQL alerting rules**, and **collector pipeline architecture** for applications integrating with the DOS Legal Core API:

- **REST v1 Gateway:** `https://api.dos.ai/v1/law` (Beta: `https://beta-api.dos.ai/v1/law`) — **37 operations**
- **Streamable HTTP MCP (`2025-03-26`):** `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`) — **22 tools**
- **Legal Watch Webhooks:** HMAC-SHA256 signed `POST` deliveries with `X-DOS-Legal-Delivery-Id` idempotency correlation — **7 event types**

---

## 1. Standard `dos.law.*` OpenTelemetry Semantic Conventions

### 1.1 Resource Attributes

Every instrumented service or agent calling DOS Legal APIs MUST emit standard OpenTelemetry resource attributes:

| Attribute | Example | Notes |
|---|---|---|
| `service.name` | `legal-compliance-service` | Logical caller service name |
| `service.version` | `1.4.0` | Deployed application version |
| `deployment.environment.name` | `production` | `production`, `staging`, or `development` |
| `dos.law.sdk.name` | `doslaw-go` | SDK identifier (`doslaw-go`, `@dos.ai/law`, `dos-law-py`, etc.) |
| `dos.law.sdk.version` | `0.19.0` | Installed SDK version |

### 1.2 Span & Metric Attributes

Keep metric label cardinality strictly bounded. Never place raw document slugs, UUIDs, or user queries in Prometheus metric labels — place correlation IDs (`dos.law.request_id`, `dos.law.delivery_id`) on **spans and structured logs only**.

| Attribute | Type | Span | Metric Label | Allowed Values / Notes |
|---|---|---|---|---|
| `dos.law.surface` | `string` | Yes | Yes | `rest`, `mcp`, `webhook` |
| `dos.law.operation` | `string` | Yes | Yes | Canonical OpenAPI `operationId`, MCP tool name, or `webhookDelivery` |
| `http.route` | `string` | Yes | Yes | Parameterized route template (e.g. `/v1/law/wiki/topics/{slug}`, never raw slug) |
| `http.response.status_code` | `int` | Yes | Yes | HTTP status code (`200`, `400`, `401`, `402`, `429`, `503`, etc.) |
| `dos.law.outcome` | `string` | Yes | Yes | `ok`, `http_4xx`, `http_5xx`, `transport_error`, `accepted`, `signature_invalid`, `replay_expired`, `replay_duplicate`, `payload_too_large` |
| `dos.law.error.code` | `string` | Yes | Optional | Canonical `LawErrorCode` (e.g. `EXECUTION_GATE_BLOCKED`, `AI_DISABLED`, `WEBHOOK_SIGNATURE_INVALID`) |
| `dos.law.answer_mode` | `string` | Yes | Yes | `knowledge`, `execution` (from `EvidencePack.answer_mode`) |
| `dos.law.confidence` | `string` | Yes | Yes | `high`, `medium`, `insufficient_evidence` (from `EvidencePack.confidence`) |
| `dos.law.citation.verdict` | `string` | Yes | Yes | `supported`, `partially_supported`, `contradicted`, `not_found`, `expired` |
| `dos.law.gate.blocked` | `bool` | Yes | Yes | `true` when Gate 4 / `EXECUTION_GATE_BLOCKED` holds an action |
| `dos.law.webhook.event_type` | `string` | Yes | Yes | One of the 7 canonical webhook `event_type` values |
| `dos.law.webhook.outcome` | `string` | Yes | Yes | `accepted`, `signature_invalid`, `replay_expired`, `replay_duplicate`, `payload_too_large` |
| `dos.law.request_id` | `string` | Yes | **No** | Server response `X-Request-Id` header (high cardinality — spans/logs only) |
| `dos.law.delivery_id` | `string` | Yes | **No** | Validated UUID from `X-DOS-Legal-Delivery-Id` (high cardinality — spans/logs only) |
| `dos.law.ratelimit.remaining` | `int` | Yes | **No** | Parsed integer from `X-RateLimit-Remaining` |
| `dos.law.hs.code` | `string` | Yes | **No** | Validated 2/4/6/8-digit Vietnam HS code (`^[0-9]{2,8}$`; high cardinality — spans only) |
| `dos.law.hs.level` | `int` | Yes | Yes | HS hierarchy depth (`2`, `4`, `6`, `8`) |
| `dos.law.hs.regime` | `string` | Yes | Yes | Canonical 21 tariff regimes (`MFN`, `NORMAL`, `EXPORT`, `VAT`, `SCT`, `ATIGA`, `EVFTA`, `CPTPP`, `RCEP`, etc.) |
| `dos.law.hs.co_form` | `string` | Yes | **No** | Preferential C/O certificate form (e.g. `Form D`, `EUR.1`, `CPTPP`; spans only) |
| `dos.law.procedure.code` | `string` | Yes | **No** | Official DVCQG TTHC procedure code (e.g. `1.001234`; high cardinality — spans only) |
| `dos.law.procedure.level` | `string` | Yes | Yes | Administrative implementation level (`ministry`, `province`, `ward`) |
| `dos.law.procedure.full_process` | `bool` | Yes | Yes | `true` when full-process online public service (*dịch vụ công trực tuyến toàn trình*) |
| `dos.law.procedure.drift_alert` | `bool` | Yes | Yes | `true` when linked VBQPPL legal bases have a point-in-time drift alert |
| `dos.law.procedure.drift_severity` | `string` | Yes | Yes | `expired`, `partially_repealed`, `amended`, `not_yet_effective` |
| `dos.law.template.source_type` | `string` | Yes | Yes | `procedure_attachment`, `statutory_appendix`, `curated_contract` |
| `dos.law.template.effectiveness_status` | `string` | Yes | Yes | `valid`, `amended`, `expired`, `not_yet_effective`, `unknown` |
| `dos.law.template.file_type` | `string` | Yes | Yes | `docx`, `doc`, `pdf`, `html` |

### 1.3 Canonical Mapping for All 37 REST v1 Operations

All 37 routes in [`docs/openapi-v1.yaml`](./openapi-v1.yaml) map to a deterministic `dos.law.operation` and low-cardinality `http.route`:

| # | Method | Parameterized `http.route` | `dos.law.operation` | Latency Class |
|---|---|---|---|---|
| 1 | `POST` | `/v1/law/search` | `searchLaws` | Retrieval |
| 2 | `GET` | `/v1/law/article` | `getArticle` | Point Read |
| 3 | `GET` | `/v1/law/as-of` | `getLawAsOf` | Point Read |
| 4 | `POST` | `/v1/law/effectiveness` | `checkEffectiveness` | Point Read |
| 5 | `POST` | `/v1/law/compare` | `compareVersions` | Retrieval |
| 6 | `POST` | `/v1/law/related` | `getRelatedLaws` | Retrieval |
| 7 | `POST` | `/v1/law/recent-changes` | `getRecentChanges` | Retrieval |
| 8 | `GET` | `/v1/law/catalog` | `browseCatalog` | Point Read |
| 9 | `POST` | `/v1/law/wiki/topics` | `getWikiTopic` | Retrieval |
| 10 | `GET` | `/v1/law/wiki/topics/{slug}` | `getWikiTopicBySlug` | Point Read |
| 11 | `POST` | `/v1/law/citations/verify` | `verifyCitation` | Verification |
| 12 | `POST` | `/v1/law/compliance/obligations` | `checkObligations` | Compliance |
| 13 | `POST` | `/v1/law/compliance/impact` | `assessRegulatoryImpact` | Compliance |
| 14 | `POST` | `/v1/law/watch/subscriptions` | `subscribeChanges` | Tenant Write |
| 15 | `GET` | `/v1/law/watch/subscriptions` | `listWatchSubscriptions` | Point Read |
| 16 | `DELETE` | `/v1/law/watch/subscriptions/{id}` | `deleteWatchSubscription` | Tenant Write |
| 17 | `POST` | `/v1/law/feedback` | `submitFeedback` | Tenant Write |
| 18 | `GET` | `/v1/law/annotations` | `listAnnotations` | Point Read |
| 19 | `POST` | `/v1/law/annotations` | `createAnnotation` | Tenant Write |
| 20 | `DELETE` | `/v1/law/annotations/{id}` | `deleteAnnotation` | Tenant Write |
| 21 | `GET` | `/v1/law/entitlements` | `getEntitlements` | Point Read |
| 22 | `POST` | `/v1/law/risk/lookup` | `checkBusinessRisk` | Risk Lookup |
| 23 | `POST` | `/v1/law/risk/invoice-check` | `checkInvoiceVendorRisk` | Risk Lookup |
| 24 | `GET` | `/v1/law/risk/watchlist` | `listMstWatchlist` | Point Read |
| 25 | `POST` | `/v1/law/risk/watchlist` | `addMstWatchlistItems` | Tenant Write |
| 26 | `DELETE` | `/v1/law/risk/watchlist/{id}` | `deleteMstWatchlistItem` | Tenant Write |
| 27 | `POST` | `/v1/law/risk/corrections` | `createBusinessRiskCorrection` | Tenant Write |
| 28 | `GET` | `/v1/law/case-law` | `searchCaseLawPrecedents` | Retrieval |
| 29 | `GET` | `/v1/law/case-law/{slug}` | `getCaseLawPrecedent` | Point Read |
| 30 | `GET` | `/v1/law/templates` | `listTemplates` | Retrieval |
| 31 | `GET` | `/v1/law/templates/{id}` | `getTemplateById` | Point Read |
| 32 | `GET` | `/v1/law/templates/{id}/docx` | `downloadTemplateDocx` | Point Read |
| 33 | `GET` | `/v1/law/hs-codes` | `searchHsCodes` | Retrieval |
| 34 | `GET` | `/v1/law/hs-codes/{code}` | `getHsCodeDetail` | Point Read |
| 35 | `POST` | `/v1/law/hs-codes/calculate` | `calculateHsTariff` | Retrieval |
| 36 | `GET` | `/v1/law/procedures` | `searchProcedures` | Retrieval |
| 37 | `GET` | `/v1/law/procedures/{codeOrSlug}` | `getProcedure` | Point Read |

### 1.4 Canonical Mapping for All 22 MCP Tools (`MCP 2025-03-26`)

For Streamable HTTP JSON-RPC calls to `POST https://api.dos.ai/mcp/law`, set `dos.law.surface = "mcp"`, `http.route = "/mcp/law"`, and record the JSON-RPC `tools/call` tool name as `dos.law.operation`:

| # | MCP Tool (`dos.law.operation`) | Access Tier | Recommended Span Attributes |
|---|---|---|---|
| 1 | `search_laws` | Free Read | `dos.law.answer_mode` |
| 2 | `get_article` | Free Read | `dos.law.answer_mode` |
| 3 | `get_law_as_of` | Free Read | `dos.law.answer_mode` |
| 4 | `check_effectiveness` | Free Read | `dos.law.outcome` |
| 5 | `compare_versions` | Free Read | `dos.law.outcome` |
| 6 | `get_related_laws` | Free Read | `dos.law.outcome` |
| 7 | `get_recent_changes` | Free Read | `dos.law.outcome` |
| 8 | `get_wiki_topic` | Free Read | `dos.law.outcome` |
| 9 | `verify_citation` | Free Read | `dos.law.citation.verdict`, `dos.law.answer_mode` |
| 10 | `check_obligations` | Paid (`law:read`) | `dos.law.outcome` |
| 11 | `subscribe_changes` | Paid (`law:watch:write`) | `dos.law.outcome` (never log `signing_secret_once`) |
| 12 | `assess_regulatory_impact` | Paid (`law:read`) | `dos.law.outcome` (`human_review_required` always `true`) |
| 13 | `search_precedents` | Free Read | `dos.law.outcome` |
| 14 | `get_precedent` | Free Read | `dos.law.outcome` |
| 15 | `search_templates` | Free Read | `dos.law.template.source_type`, `dos.law.outcome` |
| 16 | `get_template` | Free Read | `dos.law.template.source_type`, `dos.law.template.effectiveness_status`, `dos.law.template.file_type` |
| 17 | `check_business_risk` | Paid (`law:risk:read`) | `dos.law.outcome` (never log `tax_code`) |
| 18 | `check_invoice_vendor_risk` | Paid (`law:risk:read`) | `dos.law.gate.blocked`, `dos.law.error.code` (never log `tax_code`) |
| 19 | `search_hs_codes` | Free Read | `dos.law.hs.regime`, `dos.law.hs.level` |
| 20 | `get_hs_tariff` | Free Read | `dos.law.hs.code`, `dos.law.hs.regime`, `dos.law.hs.co_form` |
| 21 | `search_procedures` | Free Read | `dos.law.procedure.level`, `dos.law.procedure.full_process` |
| 22 | `get_procedure` | Free Read | `dos.law.procedure.code`, `dos.law.procedure.level`, `dos.law.procedure.drift_alert`, `dos.law.procedure.drift_severity` |

### 1.5 Legal Watch Webhooks & `X-DOS-Legal-Delivery-Id` Trace Correlation

Legal Watch emits 7 flat event types (`legal.document.published`, `legal.document.amended`, `legal.document.repealed`, `legal.wiki.stale`, `legal.obligation.impacted`, `business.risk.detected`, `business.status.changed`) signed with HMAC-SHA256.

To correlate an incoming webhook delivery with downstream REST/MCP remediation calls (such as `assessRegulatoryImpact` or `checkObligations`):

1. Verify `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, and `X-DOS-Legal-Signature` in constant time **before** accepting the delivery or updating your replay cache.
2. Validate `X-DOS-Legal-Delivery-Id` is a UUID and attach it to the server span as `dos.law.delivery_id`.
3. Extract an upstream W3C `traceparent` header if present; otherwise mint a fresh 16-byte `TraceID` and attach both `TraceID` and `dos.law.delivery_id` to the request `context.Context`.
4. Propagate `traceparent` (`00-<traceId>-<spanId>-01`) on every downstream `doslaw.Client` request so the webhook ingestion span and follow-up legal verification spans appear in one unified distributed trace.

---

## 2. Privacy & Secret Redaction Checklist

Telemetry pipelines often retain traces and metrics for 30–90 days across shared engineering dashboards. Every production deployment MUST enforce this checklist at **both** the application `RoundTripper` layer and the OpenTelemetry Collector processor layer:

- [ ] **Never export API keys (`dos_sk_*`)**: Strip `Authorization`, `Cookie`, and `X-Api-Key` headers unconditionally; scrub any string matching `dos_sk_[A-Za-z0-9_-]+` or `Bearer <token>` before export.
- [ ] **Never export webhook secrets or signatures**: Never record `DOS_WEBHOOK_SECRET`, `DOS_LEGAL_WEBHOOK_SECRET`, `signing_secret_once` (returned once by `subscribe_changes`), or `X-DOS-Legal-Signature` (`v1=<64-hex>`) in spans, metrics, or error messages.
- [ ] **Never export Vietnamese taxpayer PII**: Never record `tax_code` (10-digit enterprise MST, `10-3` branch MST, or 12-digit CCCD household HKD), taxpayer legal names, invoice amounts, or counterparty details in span attributes, URL query parameters, or metric labels.
- [ ] **Never export raw contract text, HS CIF values, TTHC applicant PII, or `.docx` template payloads**: Never export `claim_text`, user prompt bodies, raw contract clauses, HS customs `cif_value`/`landed_cost_vnd`, TTHC `applicant_name`/`dossier_payload`, or filled `template_body` payloads. Record only low-cardinality outcomes (`dos.law.citation.verdict`, `dos.law.hs.regime`, `dos.law.procedure.drift_severity`, `dos.law.template.effectiveness_status`).
- [ ] **Never export query strings or unparameterized URL paths**: Always export parameterized `http.route` templates (`/v1/law/wiki/topics/{slug}`, `/v1/law/templates/{id}/docx`, `/v1/law/hs-codes/{code}`, `/v1/law/procedures/{codeOrSlug}`) and drop `url.query` at both client and collector layers.
- [ ] **Never use internal organization identifiers as metric labels**: Organization binding is strictly server-side from the verified API key or `DOS.Me` token; never inject organization IDs into high-cardinality Prometheus series.
- [ ] **Enforce HTTPS/loopback SSRF guard on OTLP endpoints**: Allow plaintext `http://` only for loopback sidecars (`127.0.0.1`, `localhost`, `::1`); require `https://` for remote collectors and block link-local / unspecified IP literals (`169.254.169.254`, `fe80::/10`, `0.0.0.0`, `::`) as well as known cloud metadata hostnames (`metadata.google.internal`, `metadata.goog`, `metadata.azure.internal`).

---

## 3. Recommended SLOs & PromQL Alerting Rules

### 3.1 Production SLO Targets

| SLO Domain | Metric Basis | Recommended Target | Window |
|---|---|---|---|
| **API Availability (Non-4xx Client Errors)** | `dos_law_client_requests_total` excluding `400`/`404` | `99.9%` success (`2xx`) | 30d rolling |
| **Point Read p95 Latency** (`getArticle`, `getLawAsOf`, `browseCatalog`, `getCaseLawPrecedent`, `getTemplateById`, `downloadTemplateDocx`, `getHsCodeDetail`, `getProcedure`) | `dos_law_client_duration_milliseconds_bucket` | `<= 400 ms` | 5m / 30d |
| **Hybrid Retrieval, HS Tariff & Verification p95 Latency** (`searchLaws`, `verifyCitation`, `compareVersions`, `listTemplates`, `searchHsCodes`, `calculateHsTariff`, `searchProcedures`) | `dos_law_client_duration_milliseconds_bucket` | `<= 1,500 ms` | 5m / 30d |
| **Compliance & Risk Lookup p95 Latency** (`checkObligations`, `assessRegulatoryImpact`, `checkBusinessRisk`, `checkInvoiceVendorRisk`) | `dos_law_client_duration_milliseconds_bucket` | `<= 2,500 ms` | 5m / 30d |
| **Citation Verification Fail-Closed Rate** | `dos_law_client_evidence_total` (`dos.law.citation.verdict` in `{not_found, expired, contradicted}`) | `< 5%` baseline; alert on spike | 15m |
| **`insufficient_evidence` Rate** | `dos_law_client_evidence_total` (`dos.law.confidence="insufficient_evidence"`) | `< 10%` of retrieval traffic | 15m |
| **TTHC Legal-Basis Drift Alert Rate** | `dos_law_client_procedure_total` (`dos.law.procedure.drift_alert="true"`, `dos.law.procedure.drift_severity` in `{expired, partially_repealed}`) | Alert on spike (`> 10%` of TTHC lookups) | 15m |
| **Expired Legal Template Rate** | `dos_law_client_template_total` (`dos.law.template.effectiveness_status="expired"`) | `< 5%` of template fetches | 15m |
| **Webhook Signature & Replay Integrity** | `dos.law.webhook.outcome` in `{signature_invalid, replay_expired, replay_duplicate}` | `< 1%` of webhook deliveries | 10m |

### 3.2 Ready-to-Use PromQL Alerting Rules

> **Note on `dos.law.client.evidence`, `dos.law.client.procedure`, and `dos.law.client.template`:** Because the HTTP `RoundTripper` never inspects or buffers raw response bodies, the Go starter ([`examples/observability-otel-go/`](../examples/observability-otel-go/README.md)) emits these low-cardinality labels at the application layer into dedicated counters (`RecordEvidenceOutcome`, `RecordHsTariffOutcome`, `RecordProcedureOutcome`, `RecordTemplateOutcome`) after decoding the typed SDK response. Using dedicated counters avoids double-counting `dos.law.client.requests` or skewing `dos.law.client.duration`. For lightweight wrapper deployments, the TypeScript starter exports `dos.law.client.procedure_drift_alert_rate` and the Python starter exports `dos.law.procedure.drift_alerts`.

Save the following rules in your Prometheus / Alertmanager configuration (`dos-law-alerts.yaml`):

```yaml
groups:
  - name: dos-law-observability
    interval: 30s
    rules:
      # 1. Citation verification fail-closed / adverse verdict spike
      - alert: DosLawCitationVerifyFailClosedSpike
        expr: |
          (
            sum(rate(dos_law_client_evidence_total{dos_law_operation="verifyCitation",dos_law_citation_verdict=~"not_found|expired|contradicted"}[15m]))
            /
            clamp_min(sum(rate(dos_law_client_evidence_total{dos_law_operation="verifyCitation",dos_law_citation_verdict!=""}[15m])), 0.01)
          ) > 0.10
        for: 10m
        labels:
          severity: warning
          domain: legal-citations
        annotations:
          summary: "DOS Legal citation verification adverse/fail-closed rate exceeded 10%"
          description: "More than 10% of verifyCitation calls returned not_found/expired/contradicted over 15m. Inspect recent legal amendments or prompt regressions."

      # 2. Insufficient evidence spike on retrieval endpoints
      - alert: DosLawInsufficientEvidenceSpike
        expr: |
          (
            sum(rate(dos_law_client_evidence_total{dos_law_confidence="insufficient_evidence"}[15m]))
            /
            clamp_min(sum(rate(dos_law_client_evidence_total{dos_law_confidence!=""}[15m])), 0.01)
          ) > 0.15
        for: 10m
        labels:
          severity: warning
          domain: legal-retrieval
        annotations:
          summary: "DOS Legal insufficient_evidence ratio exceeded 15%"
          description: "Over 15% of EvidencePack responses returned confidence=insufficient_evidence over 15m. Verify as_of_date filters, domain scopes, and corpus freshness."

      # 3. Legal Watch webhook HMAC signature rejection spike
      - alert: DosLawWebhookHmacRejectionSpike
        expr: |
          sum(rate(dos_law_client_errors_total{dos_law_surface="webhook",dos_law_outcome=~"signature_invalid|replay_expired"}[10m])) > 0.05
        for: 5m
        labels:
          severity: critical
          domain: legal-webhooks
        annotations:
          summary: "Spike in Legal Watch webhook HMAC signature or timestamp rejections"
          description: "Webhook receiver is rejecting deliveries with signature_invalid or replay_expired. Check DOS_WEBHOOK_SECRET rotation, clock skew (NTP), and raw body middleware."

      # 4. Legal Watch webhook duplicate replay spike
      - alert: DosLawWebhookReplayDuplicateSpike
        expr: |
          sum(rate(dos_law_client_errors_total{dos_law_surface="webhook",dos_law_outcome="replay_duplicate"}[10m])) > 0.2
        for: 10m
        labels:
          severity: warning
          domain: legal-webhooks
        annotations:
          summary: "Elevated Legal Watch webhook duplicate deliveries"
          description: "High rate of duplicate X-DOS-Legal-Delivery-Id events detected. Confirm downstream handler returns 2xx promptly before retry timeouts."

      # 5. p95 latency budget breach (Retrieval, HS Tariff, TTHC & Templates > 1500ms)
      - alert: DosLawRetrievalP95LatencyBreach
        expr: |
          histogram_quantile(
            0.95,
            sum by (le, dos_law_operation) (
              rate(dos_law_client_duration_milliseconds_bucket{dos_law_operation=~"searchLaws|verifyCitation|compareVersions|getRelatedLaws|getRecentChanges|getWikiTopic|searchCaseLawPrecedents|listTemplates|searchHsCodes|calculateHsTariff|searchProcedures"}[5m])
            )
          ) > 1500
        for: 10m
        labels:
          severity: warning
          domain: legal-slo
        annotations:
          summary: "DOS Legal retrieval p95 latency exceeded 1500ms for {{ $labels.dos_law_operation }}"
          description: "p95 latency for {{ $labels.dos_law_operation }} breached the 1500ms budget for 10 minutes."

      # 6. p95 latency budget breach (Compliance & Risk > 2500ms)
      - alert: DosLawComplianceRiskP95LatencyBreach
        expr: |
          histogram_quantile(
            0.95,
            sum by (le, dos_law_operation) (
              rate(dos_law_client_duration_milliseconds_bucket{dos_law_operation=~"checkObligations|assessRegulatoryImpact|checkBusinessRisk|checkInvoiceVendorRisk"}[5m])
            )
          ) > 2500
        for: 10m
        labels:
          severity: warning
          domain: legal-slo
        annotations:
          summary: "DOS Legal compliance/risk p95 latency exceeded 2500ms for {{ $labels.dos_law_operation }}"
          description: "p95 latency for {{ $labels.dos_law_operation }} breached the 2500ms budget for 10 minutes."

      # 7. Gateway rate limit (429), quota (402), or upstream unavailability (503)
      - alert: DosLawGatewayQuotaOrThrottleSpike
        expr: |
          sum by (http_response_status_code) (
            rate(dos_law_client_errors_total{http_response_status_code=~"402|429|503"}[5m])
          ) > 0.1
        for: 5m
        labels:
          severity: critical
          domain: legal-gateway
        annotations:
          summary: "DOS Legal API returning HTTP {{ $labels.http_response_status_code }}"
          description: "Check credit wallet balance (402), rate-limit backoff headers (429 Retry-After), or transient gateway availability (503)."

      # 8. TTHC Administrative Procedure legal-basis drift alert spike
      - alert: DosLawProcedureDriftAlertSpike
        expr: |
          (
            sum(rate(dos_law_client_procedure_total{dos_law_procedure_drift_alert="true",dos_law_procedure_drift_severity=~"expired|partially_repealed"}[15m]))
            /
            clamp_min(sum(rate(dos_law_client_procedure_total[15m])), 0.01)
          ) > 0.10
        for: 10m
        labels:
          severity: warning
          domain: legal-procedures
        annotations:
          summary: "DOS Legal TTHC legal-basis drift alert rate exceeded 10%"
          description: "Over 10% of Administrative Procedure (TTHC) lookups flagged expired or partially_repealed linked VBQPPL legal bases. Review DVCQG updates and notify compliance owners."

      # 9. Expired Legal Template / Curated Contract lookup spike
      - alert: DosLawTemplateExpiredSpike
        expr: |
          (
            sum(rate(dos_law_client_template_total{dos_law_template_effectiveness_status="expired"}[15m]))
            /
            clamp_min(sum(rate(dos_law_client_template_total[15m])), 0.01)
          ) > 0.05
        for: 10m
        labels:
          severity: warning
          domain: legal-templates
        annotations:
          summary: "DOS Legal expired template fetch ratio exceeded 5%"
          description: "More than 5% of legal template fetches returned effectiveness_status=expired. Check downstream workflows referencing superseded form codes."
```

---

## 4. OpenTelemetry Collector Pipeline Guidance

Run an OpenTelemetry Collector sidecar or local gateway bound to **`127.0.0.1:4318`** so application pods export over loopback with minimal latency and zero secret exposure on untrusted networks:

```text
doslaw.Client + observabilityotel.Transport
  ├─ W3C traceparent injection + dos.law.* spans/metrics + client-side redaction
  ▼ (OTLP/HTTP JSON to http://127.0.0.1:4318/v1/{traces,metrics})
OpenTelemetry Collector (sidecar / node daemonset)
  ├─► traces  ──► [memory_limiter, attributes/dos_law_redact, batch] ──► HTTPS OTLP backend (Tempo / Jaeger / Honeycomb / Datadog)
  └─► metrics ──► [memory_limiter, batch] ──► Prometheus scrape endpoint (127.0.0.1:8889) ──► PromQL Alerts
```

Key operational recommendations:

1. **Always place `memory_limiter` first** in every collector pipeline so traffic bursts shed telemetry gracefully instead of OOM-killing the sidecar.
2. **Keep `attributes/dos_law_redact` enabled** in the collector even when your SDK/Transport already redacts attributes (see [`examples/observability-otel-go/otel-collector-config.yaml`](../examples/observability-otel-go/otel-collector-config.yaml)).
3. **Never enable `debug` exporter with `verbosity: detailed` in production**, as detailed logs can emit raw span payloads to container stdout.
4. **Use the zero-dependency Go starter** in [`examples/observability-otel-go/`](../examples/observability-otel-go/README.md) for Go services that require zero third-party runtime modules, full `-race` safety, and built-in SSRF + secret redaction tests.
