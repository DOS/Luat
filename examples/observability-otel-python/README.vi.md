# Bộ khởi tạo OpenTelemetry (OTLP/HTTP + W3C Traceparent) cho `dos-law` (Python 3.11+)

[English (README.md)](./README.md)

Bộ khởi tạo giám sát OpenTelemetry **không phụ thuộc thư viện bên thứ ba** (chỉ dùng thư viện chuẩn Python 3.11+) cho các lệnh gọi pháp lý Việt Nam qua `dos-law` (**37 thao tác REST v1** tại `https://api.dos.ai/v1/law` và **22 công cụ Streamable HTTP MCP** tại `https://api.dos.ai/mcp/law`).

Đi kèm sẵn mẫu adapter tùy chọn ([`otel_sdk_adapter.py.example`](./otel_sdk_adapter.py.example)) để chuyển sang bộ SDK chính thức `opentelemetry-api` / `opentelemetry-sdk` khi cần.

## Danh sách tệp

| Tệp | Mục đích |
| --- | --- |
| [`otel_law_wrapper.py`](./otel_law_wrapper.py) | Wrapper không phụ thuộc bên ngoài: tạo & truyền W3C `traceparent`, ghi thuộc tính ngữ nghĩa `dos.law.*`, ẩn danh nghiêm ngặt khóa API/bí mật webhook/dữ liệu cá nhân người nộp thuế (PII), tổng hợp chỉ số SLO (thread-safe), và xuất OTLP/HTTP JSON (`POST /v1/traces`, `POST /v1/metrics`) kèm lớp bảo vệ SSRF HTTPS/loopback. |
| [`otel_sdk_adapter.py.example`](./otel_sdk_adapter.py.example) | Adapter `HttpTransport` cắm-là-chạy cho bộ `opentelemetry-api` + `opentelemetry-sdk` + `opentelemetry-exporter-otlp-proto-http` chính thức. |
| [`test_otel_python.py`](./test_otel_python.py) | Bộ kiểm thử `unittest` chạy hoàn toàn offline với hai máy chủ HTTP loopback giả lập (Mock DOS Legal API/MCP + Mock OTLP Collector). |

## Bắt đầu nhanh (Không cần cài thêm gói ngoài)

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

# 1. Gọi REST v1 chuẩn kèm header W3C traceparent
pack = wrapper.search_laws(
    query="hóa đơn điện tử khởi tạo từ máy tính tiền",
    domains=["tax", "einvoice"],
    as_of_date="2025-12-31",
    min_tier="silver",
    limit=5,
)

# 2. Gọi công cụ MCP chuẩn (Streamable HTTP, MCP-Protocol-Version: 2025-03-26)
eff = wrapper.call_mcp_tool(
    "check_effectiveness",
    {
        "doc_uri_or_node_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
        "as_of_date": "2025-12-31",
    },
)

# 3. Xem chỉ số tổng hợp và gửi OTLP/HTTP JSON (/v1/traces & /v1/metrics)
print(wrapper.metrics.snapshot())
wrapper.flush()
```

### Tích hợp trực tiếp với `dos_law.DosLawClient`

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

## Thuộc tính Span ngữ nghĩa (`dos.law.*`)

Mỗi lệnh gọi REST và MCP tự động gửi kèm header W3C `traceparent` (`00-<32hex>-<16hex>-01`) và tạo client span (`SPAN_KIND_CLIENT`) với các thuộc tính chuẩn:

| Thuộc tính | Kiểu | Ví dụ |
| --- | --- | --- |
| `dos.law.operation` | `string` | `search_laws`, `check_effectiveness`, `verify_citation`, `check_invoice_vendor_risk` |
| `dos.law.transport` | `string` | `rest` hoặc `mcp` |
| `dos.law.doc_uri` | `string` | `vn/nd/2020/123-nd-cp/art-10/cl-2` |
| `dos.law.verdict` | `string` | `grounded`, `supported`, `effective`, `insufficient_evidence`, `risk_hold` |
| `dos.law.confidence` | `string` / `double` | `high`, `medium`, `low` |
| `dos.law.risk_level` | `string` | `low`, `medium`, `high`, `critical` |
| `dos.law.hs.code`, `dos.law.hs.level`, `dos.law.hs.regime`, `dos.law.hs.co_form` | `string` / `int` | `09011110`, `8`, `EVFTA`, `EUR.1` |
| `dos.law.procedure.code`, `dos.law.procedure.level`, `dos.law.procedure.full_process`, `dos.law.procedure.drift_alert`, `dos.law.procedure.drift_severity` | `string` / `bool` | `1.001234`, `ministry`, `true`, `true`, `expired` |
| `dos.law.template.source_type`, `dos.law.template.effectiveness_status`, `dos.law.template.file_type` | `string` | `curated_contract`, `valid`, `docx` |
| `http.response.status_code` | `int` | `200`, `429`, `500` |

## Chỉ số tổng hợp (`POST /v1/metrics`)

| Tên chỉ số | Loại | Đơn vị | Mô tả |
| --- | --- | --- | --- |
| `dos.law.calls` | Cumulative Sum | `1` | Tổng số lệnh gọi REST & MCP tới DOS Legal |
| `dos.law.errors` | Cumulative Sum | `1` | Tổng số lệnh gọi lỗi HTTP (>= 400), lỗi MCP JSON-RPC hoặc lỗi mạng |
| `dos.law.latency.p50` | Gauge | `ms` | Độ trễ trung vị (p50) |
| `dos.law.latency.p95` | Gauge | `ms` | Độ trễ phân vị 95 (p95) |
| `dos.law.insufficient_evidence` | Cumulative Sum | `1` | Số phản hồi có trạng thái `insufficient_evidence` |
| `dos.law.risk_hold` | Cumulative Sum | `1` | Số phản hồi rủi ro hóa đơn/nhà cung cấp kích hoạt `risk_hold` hoặc mức `high`/`critical` |
| `dos.law.procedure.drift_alerts` | Cumulative Sum | `1` | Số phản hồi Thủ tục hành chính (TTHC) phát hiện cảnh báo độ trễ căn cứ pháp lý |

## Bảo mật & Quyền riêng tư

- **Ẩn danh nghiêm ngặt:** Tự động che giấu header `Authorization`, khóa `dos_sk_*`, bí mật webhook (`whsec_*`, `X-Dos-Signature`) và thông tin định danh người nộp thuế (MST, CCCD/CMND, email, số điện thoại Việt Nam, tên/địa chỉ trong các trường nhạy cảm) trước khi ghi span hoặc xuất lỗi.
- **Bảo vệ SSRF HTTPS / Loopback:** Mọi URL đích (DOS API, MCP, OTLP Collector) bắt buộc dùng `https://` hoặc `http://` nội bộ loopback (`127.0.0.1`, `localhost`, `[::1]`). Chặn hoàn toàn địa chỉ IP nội mạng/link-local, metadata đám mây (`169.254.169.254`, `metadata.google.internal`), thông tin đăng nhập nhúng trong URL và chuyển hướng HTTP 3xx.

## Sử dụng với OpenTelemetry Python SDK chính thức

Sao chép `otel_sdk_adapter.py.example` thành `otel_sdk_adapter.py` và cài đặt:

```bash
pip install dos-law opentelemetry-api opentelemetry-sdk opentelemetry-exporter-otlp-proto-http
```

## Chạy bộ kiểm thử offline

Từ thư mục gốc của kho mã nguồn (không cần kết nối mạng hay gói bên ngoài):

```bash
python3 -m unittest discover -s examples/observability-otel-python -v
```
