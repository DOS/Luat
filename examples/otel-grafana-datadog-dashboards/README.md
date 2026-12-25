# OpenTelemetry GenAI, Grafana & Datadog Observability Pack for DOS Legal MCP Gateways

> [Tiếng Việt](./README.vi.md)

Zero-dependency **Node.js 20+ ESM** enterprise observability pack for self-hosted **DOS Legal Core MCP Gateways** (`https://api.dos.ai/mcp/law`, **Streamable HTTP MCP `2025-03-26`**, **22 canonical MCP tools: 17 Free Read + 5 Paid**). Ships a production-hardened OpenTelemetry Collector secret-redaction pipeline, directly importable **Grafana** dashboard + **Prometheus** multi-window SLO burn-rate alerts, matching **Datadog** dashboard + monitors, and a deterministic **OTLP/HTTP JSON** synthetic emitter & offline config validator CLI.

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

> **Closed-Core Boundary:** Strictly open-source (`Apache-2.0`) observability templates and zero-dependency client-side OTLP tooling for customer-operated MCP gateways. Contains zero secrets and zero proprietary backend infrastructure configs.

---

## Architecture

```text
Internal AI Agents / IDE MCP Clients (W3C traceparent)
  │
  ▼ Streamable HTTP MCP 2025-03-26
Self-Hosted DOS Legal MCP Gateway (examples/mcp-proxy-docker/)
  ├─► HTTPS POST https://api.dos.ai/mcp/law (22 MCP tools: 17 Free + 5 Paid)
  └─► OTLP/HTTP JSON (http://127.0.0.1:4318/v1/{traces,metrics})
        │
        ▼
OpenTelemetry Collector (otel/otel-collector-config.yaml)
  ├─ memory_limiter (FIRST in every pipeline)
  ├─ attributes/dos_law_redact + transform/dos_law_redact
  │    (strips dos_sk_*, dos_ag_*, Authorization, X-Api-Key, signing_secret_once, whsec_*, MST PII)
  ├─ batch
  ├─► Prometheus scrape (127.0.0.1:8889/metrics) ──► Grafana Dashboard + PromQL SLO Burn-Rate Alerts
  └─► HTTPS OTLP backend (Tempo / Mimir / Datadog OTLP Ingest) ──► Datadog Dashboard + Monitors
```

---

## OpenTelemetry GenAI & DOS Law Semantic Conventions

Spans emitted by [`src/otlp-emitter.mjs`](./src/otlp-emitter.mjs) align with OpenTelemetry GenAI Semantic Conventions, [`examples/mcp-proxy-docker/`](../mcp-proxy-docker/), and [`examples/eval-langfuse-phoenix/`](../eval-langfuse-phoenix/):

| Attribute | Example Value | Purpose |
| --- | --- | --- |
| `gen_ai.operation.name` | `execute_tool` | OpenTelemetry GenAI tool execution operation |
| `gen_ai.system` | `dos.law.mcp` | Target legal intelligence system identifier |
| `gen_ai.tool.name` / `mcp.tool.name` | `search_laws`, `check_obligations` | Canonical MCP tool name (22 tools from `mcp/tools.json`) |
| `mcp.method.name` | `tools/call` | JSON-RPC 2.0 MCP method |
| `mcp.protocol.version` | `2025-03-26` | Streamable HTTP MCP specification version |
| `dos.law.tier` | `free` \| `paid` | Exact 17 Free Read vs 5 Paid access-tier partition |
| `dos.law.decision` | `ALLOW` \| `WARN` \| `HOLD` | Citation & execution gate outcome |
| `dos.law.confidence` | `high` \| `medium` \| `insufficient_evidence` | `EvidencePack.confidence` abstention tracking |
| `dos.law.as_of_date` | `2025-07-01` | Point-in-time Vietnam calendar date (`Asia/Ho_Chi_Minh`) |
| `dos.law.vbhn_warning` | `true` \| `false` | Flags editorial **VBHN** (*Văn bản hợp nhất*) primary-source caveats |
| `dos.law.decree_drift_alert` | `true` \| `false` | Flags **`#545`** superseded Decree `01/2021/NĐ-CP` → `168/2025/NĐ-CP` (`2025-07-01`) & DVCQG TTHC drift (`1.001193`, `1.004602`, `2.002043`) |

---

## 22-Tool Partition (`mcp/tools.json` Parity)

- **17 Free Read Tools (`dos.law.tier="free"`, P95 SLO `<= 1,500 ms`):** `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic`, `verify_citation`, `search_precedents`, `get_precedent`, `search_templates`, `get_template`, `search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure`.
- **5 Paid Compliance & Risk Tools (`dos.law.tier="paid"`, P95 SLO `<= 2,500 ms`):** `check_obligations`, `subscribe_changes`, `assess_regulatory_impact`, `check_business_risk`, `check_invoice_vendor_risk`.

---

## Included Assets

| File | Purpose |
| --- | --- |
| [`otel/otel-collector-config.yaml`](./otel/otel-collector-config.yaml) | Hardened OTel Collector config: loopback OTLP HTTP (`4318`) & gRPC (`4317`), `memory_limiter`, `attributes/dos_law_redact` + `transform/dos_law_redact` OTTL processors, W3C `traceparent`, Prometheus & HTTPS OTLP exporters |
| [`grafana/dos-law-mcp-overview.dashboard.json`](./grafana/dos-law-mcp-overview.dashboard.json) | Directly importable Grafana dashboard (P50/P95/P99 latency, RPS & error rates, 17 Free vs 5 Paid breakdown, `ALLOW`/`WARN`/`HOLD` & `insufficient_evidence`, VBHN warnings, `#545` drift, redaction failure stat) |
| [`grafana/prometheus-slo-alerts.yaml`](./grafana/prometheus-slo-alerts.yaml) | Prometheus recording rules & multi-window SLO burn-rate alerts (99.9% availability fast/slow burn, Free/Paid P95 latency, `HOLD`/5xx spike, VBHN, `#545` drift, zero-tolerance redaction failure) |
| [`datadog/dos-law-mcp-dashboard.json`](./datadog/dos-law-mcp-dashboard.json) | Directly importable Datadog dashboard matching all Grafana panels |
| [`datadog/monitors.json`](./datadog/monitors.json) | 10 importable Datadog monitors covering SLO burn rates, P95 latency, gate `HOLD`, `insufficient_evidence`, VBHN, `#545` drift, and secret redaction failure |
| [`src/security.mjs`](./src/security.mjs) | Strict HTTPS/loopback OTLP SSRF guard, redirect blocking (`redirect: "manual"`), `413` body-size caps, deep secret redaction, canonical 22-tool fallback |
| [`src/validator.mjs`](./src/validator.mjs) | Zero-dependency offline JSON/YAML structural validator, 22-tool `mcp/tools.json` parity checker, redaction coverage & hygiene scanner |
| [`src/otlp-emitter.mjs`](./src/otlp-emitter.mjs) | OTLP/HTTP JSON GenAI trace & metric builder, hardened loopback OTLP receiver (`--offline`), and live OTLP exporter |
| [`src/cli.mjs`](./src/cli.mjs) | Zero-dependency CLI (`validate`, `emit`, `all`) |
| [`test/otel-observability-pack.test.mjs`](./test/otel-observability-pack.test.mjs) | Unit, negative validation, SSRF, redirect, `413` body-cap, redaction, loopback OTLP, and CLI subprocess tests |

---

## Quickstart

Zero `npm install` required (Node.js >= 20 built-ins only):

```bash
cd examples/otel-grafana-datadog-dashboards

# 1. Validate all OTel Collector, Grafana, Prometheus, and Datadog assets offline
node src/cli.mjs validate

# 2. Machine-readable JSON validation report (for CI pipelines)
node src/cli.mjs validate --json

# 3. Emit synthetic GenAI traces & metrics against the built-in hardened 127.0.0.1 loopback receiver
node src/cli.mjs emit --offline --as-of 2025-07-01

# 4. Run validation + offline loopback emission together
node src/cli.mjs all --offline --json

# 5. Live OTLP push to a local OTel Collector sidecar (requires explicit --allow-loopback)
node src/cli.mjs emit --endpoint http://127.0.0.1:4318 --allow-loopback

# 6. Live OTLP push to a remote HTTPS OTLP collector
export OTEL_EXPORTER_OTLP_ENDPOINT="https://otlp-gateway.example.com/otlp"
export OTEL_BACKEND_TOKEN="replace_with_otlp_backend_token"
node src/cli.mjs emit
```

### Importing Dashboards & Alerts

- **Grafana:** Dashboards → **New → Import** → upload `grafana/dos-law-mcp-overview.dashboard.json` and bind `${DS_PROMETHEUS}`. Load `grafana/prometheus-slo-alerts.yaml` into Prometheus `rule_files:`.
- **Datadog:** Dashboards → **New Dashboard → Import Dashboard JSON** → upload `datadog/dos-law-mcp-dashboard.json`. Import each monitor entry from `datadog/monitors.json` via Datadog UI or `POST /api/v1/monitor`.

---

## Security Controls

- **Defense-in-Depth Secret Redaction:** Both `src/security.mjs` (client-side) and `otel/otel-collector-config.yaml` (collector-side `attributes/dos_law_redact` + `transform/dos_law_redact`) scrub `dos_sk_*`, `dos_ag_*`, `Authorization`, `X-Api-Key`, `DD-API-KEY`, `signing_secret_once`, `whsec_*`, Bearer/Basic credentials, and Vietnamese taxpayer MST PII.
- **Strict SSRF & Private-IP Guards:** `validateOtlpEndpoint` requires `https://` for remote collectors, blocks RFC1918/CGNAT/link-local/metadata IPv4 & IPv6 ranges (`169.254.169.254`, `metadata.google.internal`, `[::ffff:127.0.0.1]`, `[fe80::1]`, etc.), embedded URL credentials, and path traversal. Loopback HTTP requires explicit `--allow-loopback`; in-cluster `*.svc.cluster.local` requires `--allow-cluster-http`.
- **Fail-Closed Redirect & Size Limits:** All outbound requests use `redirect: "manual"` (rejecting any `3xx` redirect), `AbortSignal.timeout`, and bounded request/response byte limits (`413 Payload Too Large` on oversized bodies).

---

## Tests

```bash
node --test test/otel-observability-pack.test.mjs
```
