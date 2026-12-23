# OpenTelemetry (OTLP/HTTP + W3C Traceparent) Starter for `dos-law` (Python 3.11+)

[Tiếng Việt (README.vi.md)](./README.vi.md)

Zero-dependency OpenTelemetry observability starter for Vietnamese legal intelligence calls using `dos-law` (**37 REST v1** operations at `https://api.dos.ai/v1/law` and **22 Streamable HTTP MCP** tools at `https://api.dos.ai/mcp/law`).

Built strictly with the **Python 3.11+ standard library** — no third-party runtime dependencies required. Includes an optional drop-in adapter ([`otel_sdk_adapter.py.example`](./otel_sdk_adapter.py.example)) when you want to export through the official `opentelemetry-api` / `opentelemetry-sdk` packages.

## Files

| File | Purpose |
| --- | --- |
| [`otel_law_wrapper.py`](./otel_law_wrapper.py) | Zero-dependency wrapper: W3C `traceparent` generation/propagation, `dos.law.*` semantic span attributes, strict secret & taxpayer PII redaction, thread-safe metrics aggregator, and OTLP/HTTP JSON exporter (`POST /v1/traces`, `POST /v1/metrics`) with HTTPS/loopback SSRF guard. |
| [`otel_sdk_adapter.py.example`](./otel_sdk_adapter.py.example) | Drop-in `HttpTransport` adapter for official `opentelemetry-api` + `opentelemetry-sdk` + `opentelemetry-exporter-otlp-proto-http`. |
| [`test_otel_python.py`](./test_otel_python.py) | Offline `unittest` suite verified against two real loopback mock HTTP servers (mock DOS Legal API/MCP + mock OTLP Collector). |

## Quickstart (Zero Dependencies)

```python
import os
from otel_law_wrapper import OtelDosLawWrapper

wrapper = OtelDosLawWrapper(
    api_key=os.environ["DOS_API_KEY"],
    rest_base_url="https://api.dos.ai/v1/law",
    mcp_endpoint="https://api.dos.ai/mcp/law",
    otlp_endpoint=os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT", "http://127.0.0.1:4318"),
    service_name="vn-tax-copilot",
)

# 1. Canonical REST v1 call with W3C traceparent propagation
pack = wrapper.search_laws(
    query="hóa đơn điện tử khởi tạo từ máy tính tiền",
    domains=["tax", "einvoice"],
    as_of_date="2025-12-31",
    min_tier="silver",
    limit=5,
)

# 2. Canonical MCP tool call (Streamable HTTP, MCP-Protocol-Version: 2025-03-26)
eff = wrapper.call_mcp_tool(
    "check_effectiveness",
    {
        "doc_uri_or_node_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
        "as_of_date": "2025-12-31",
    },
)

# 3. Inspect aggregated SLO metrics & export OTLP/HTTP JSON (/v1/traces & /v1/metrics)
print(wrapper.metrics.snapshot())
wrapper.flush()
```

### Wrapping `dos_law.DosLawClient` Directly

```python
import os
from dos_law import DosLawClient
from otel_law_wrapper import OtelDosLawWrapper

otel = OtelDosLawWrapper(
    api_key=os.environ["DOS_API_KEY"],
    otlp_endpoint="http://127.0.0.1:4318",
)
client = DosLawClient(
    api_key=os.environ["DOS_API_KEY"],
    base_url="https://api.dos.ai/v1/law",
    transport=otel.make_sdk_transport(transport_kind="rest"),
)
result = client.check_effectiveness(
    doc_uri_or_node_uri="vn/nd/2020/123-nd-cp/art-10/cl-2",
    as_of_date="2025-12-31",
)
otel.flush()
```

## Semantic Span Attributes (`dos.law.*`)

Every outbound REST and MCP call propagates a W3C `traceparent` header (`00-<32hex>-<16hex>-01`) and emits a client span (`SPAN_KIND_CLIENT`) with:

| Attribute | Type | Example |
| --- | --- | --- |
| `dos.law.operation` | `string` | `search_laws`, `check_effectiveness`, `verify_citation`, `check_invoice_vendor_risk` |
| `dos.law.transport` | `string` | `rest` or `mcp` |
| `dos.law.doc_uri` | `string` | `vn/nd/2020/123-nd-cp/art-10/cl-2` |
| `dos.law.verdict` | `string` | `grounded`, `supported`, `effective`, `insufficient_evidence`, `risk_hold` |
| `dos.law.confidence` | `string` / `double` | `high`, `medium`, `low` |
| `dos.law.risk_level` | `string` | `low`, `medium`, `high`, `critical` |
| `dos.law.hs.code`, `dos.law.hs.level`, `dos.law.hs.regime`, `dos.law.hs.co_form` | `string` / `int` | `09011110`, `8`, `EVFTA`, `EUR.1` |
| `dos.law.procedure.code`, `dos.law.procedure.level`, `dos.law.procedure.full_process`, `dos.law.procedure.drift_alert`, `dos.law.procedure.drift_severity` | `string` / `bool` | `1.001234`, `ministry`, `true`, `true`, `expired` |
| `dos.law.template.source_type`, `dos.law.template.effectiveness_status`, `dos.law.template.file_type` | `string` | `curated_contract`, `valid`, `docx` |
| `http.response.status_code` | `int` | `200`, `429`, `500` |

## Aggregated Metrics (`POST /v1/metrics`)

| Metric Name | Kind | Unit | Description |
| --- | --- | --- | --- |
| `dos.law.calls` | Cumulative Sum | `1` | Total DOS Legal REST & MCP calls |
| `dos.law.errors` | Cumulative Sum | `1` | Failed HTTP (>= 400), MCP JSON-RPC, or transport calls |
| `dos.law.latency.p50` | Gauge | `ms` | p50 call latency |
| `dos.law.latency.p95` | Gauge | `ms` | p95 call latency |
| `dos.law.insufficient_evidence` | Cumulative Sum | `1` | Responses returning `insufficient_evidence` |
| `dos.law.risk_hold` | Cumulative Sum | `1` | Vendor/invoice checks triggering `risk_hold` or `high`/`critical` risk |
| `dos.law.procedure.drift_alerts` | Cumulative Sum | `1` | Administrative Procedure (TTHC) responses with legal-basis drift alerts |

## Security & Privacy Guardrails

- **Strict Redaction:** Automatically redacts `Authorization` headers, `dos_sk_*` API keys, webhook secrets (`whsec_*`, `X-Dos-Signature`), and Vietnamese taxpayer PII (MST tax codes, CCCD/CMND IDs, email addresses, Vietnamese phone numbers, and sensitive taxpayer name/address fields) before recording spans or raising errors.
- **HTTPS / Loopback SSRF Guard:** Outbound API, MCP, and OTLP collector URLs must use `https://` or explicit loopback `http://` (`127.0.0.1`, `localhost`, `[::1]`). Private/link-local/unspecified IP literals, cloud metadata endpoints (`169.254.169.254`, `metadata.google.internal`), embedded credentials, and HTTP 3xx redirects are rejected.

## Using the Official OpenTelemetry Python SDK

Copy `otel_sdk_adapter.py.example` to `otel_sdk_adapter.py` and install:

```bash
pip install dos-law opentelemetry-api opentelemetry-sdk opentelemetry-exporter-otlp-proto-http
```

## Running the Offline Test Suite

From the repository root (no network access or third-party packages required):

```bash
python3 -m unittest discover -s examples/observability-otel-python -v
```
