# Gói Quan sát OpenTelemetry GenAI, Grafana & Datadog cho DOS Legal MCP Gateway

> [English](./README.md)

Gói quan sát doanh nghiệp chạy trên **Node.js 20+ ESM** không phụ thuộc thư viện bên ngoài dành cho các **DOS Legal Core MCP Gateway** tự vận hành (`https://api.dos.ai/mcp/law`, **Streamable HTTP MCP `2025-03-26`**, **22 công cụ MCP chuẩn: 17 Miễn phí + 5 Trả phí**). Bao gồm pipeline OpenTelemetry Collector ẩn bí mật tăng cường, dashboard **Grafana** + quy tắc cảnh báo SLO burn-rate **Prometheus**, dashboard + monitor **Datadog** tương ứng, và CLI kiểm định cấu hình ngoại tuyến kiêm phát dữ liệu **OTLP/HTTP JSON** tổng hợp.

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

> **Ranh giới Closed-Core:** Hoàn toàn mã nguồn mở (`Apache-2.0`), chỉ chứa mẫu cấu hình quan sát và công cụ OTLP phía khách hàng không phụ thuộc ngoài. Không chứa bí mật thật và không chứa cấu hình hạ tầng backend độc quyền.

---

## Kiến trúc Pipeline

```text
AI Agent nội bộ / IDE MCP Client (W3C traceparent)
  │
  ▼ Streamable HTTP MCP 2025-03-26
DOS Legal MCP Gateway tự vận hành (examples/mcp-proxy-docker/)
  ├─► HTTPS POST https://api.dos.ai/mcp/law (22 công cụ MCP: 17 Free + 5 Paid)
  └─► OTLP/HTTP JSON (http://127.0.0.1:4318/v1/{traces,metrics})
        │
        ▼
OpenTelemetry Collector (otel/otel-collector-config.yaml)
  ├─ memory_limiter (LUÔN đặt đầu tiên trong mọi pipeline)
  ├─ attributes/dos_law_redact + transform/dos_law_redact
  │    (xóa dos_sk_*, dos_ag_*, Authorization, X-Api-Key, signing_secret_once, whsec_*, MST)
  ├─ batch
  ├─► Prometheus scrape (127.0.0.1:8889/metrics) ──► Grafana Dashboard + Cảnh báo SLO Burn-Rate
  └─► Backend OTLP HTTPS (Tempo / Mimir / Datadog OTLP) ──► Datadog Dashboard + Monitors
```

---

## Quy ước Ngữ nghĩa OpenTelemetry GenAI & DOS Law

Các span phát ra từ [`src/otlp-emitter.mjs`](./src/otlp-emitter.mjs) tuân thủ OpenTelemetry GenAI Semantic Conventions và đồng bộ với [`examples/mcp-proxy-docker/`](../mcp-proxy-docker/) và [`examples/eval-langfuse-phoenix/`](../eval-langfuse-phoenix/):

| Thuộc tính | Giá trị mẫu | Ý nghĩa |
| --- | --- | --- |
| `gen_ai.operation.name` | `execute_tool` | Thao tác gọi công cụ theo chuẩn OpenTelemetry GenAI |
| `gen_ai.system` | `dos.law.mcp` | Hệ thống tri thức pháp lý đích |
| `gen_ai.tool.name` / `mcp.tool.name` | `search_laws`, `check_obligations` | Tên công cụ MCP chuẩn (22 công cụ từ `mcp/tools.json`) |
| `mcp.method.name` | `tools/call` | Phương thức JSON-RPC 2.0 MCP |
| `mcp.protocol.version` | `2025-03-26` | Phiên bản giao thức Streamable HTTP MCP |
| `dos.law.tier` | `free` \| `paid` | Phân tách chính xác 17 công cụ Miễn phí và 5 công cụ Trả phí |
| `dos.law.decision` | `ALLOW` \| `WARN` \| `HOLD` | Quyết định cổng kiểm tra trích dẫn & thực thi |
| `dos.law.confidence` | `high` \| `medium` \| `insufficient_evidence` | Theo dõi tỷ lệ dừng an toàn `EvidencePack.confidence` |
| `dos.law.as_of_date` | `2025-07-01` | Ngày hiệu lực pháp lý theo múi giờ Việt Nam (`Asia/Ho_Chi_Minh`) |
| `dos.law.vbhn_warning` | `true` \| `false` | Cảnh báo trích dẫn **VBHN** (*Văn bản hợp nhất*) mà thiếu văn bản quy phạm gốc |
| `dos.law.decree_drift_alert` | `true` \| `false` | Cảnh báo lệch hiệu lực **`#545`** Nghị định `01/2021/NĐ-CP` → `168/2025/NĐ-CP` (`2025-07-01`) & TTHC DVCQG (`1.001193`, `1.004602`, `2.002043`) |

---

## Phân bổ 22 Công cụ MCP (Đồng bộ 1:1 `mcp/tools.json`)

- **17 Công cụ Đọc Miễn phí (`dos.law.tier="free"`, SLO P95 `<= 1.500 ms`):** `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic`, `verify_citation`, `search_precedents`, `get_precedent`, `search_templates`, `get_template`, `search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure`.
- **5 Công cụ Tuân thủ & Rủi ro Trả phí (`dos.law.tier="paid"`, SLO P95 `<= 2.500 ms`):** `check_obligations`, `subscribe_changes`, `assess_regulatory_impact`, `check_business_risk`, `check_invoice_vendor_risk`.

---

## Danh mục Tệp

| Tệp | Chức năng |
| --- | --- |
| [`otel/otel-collector-config.yaml`](./otel/otel-collector-config.yaml) | Cấu hình OTel Collector: receiver OTLP HTTP (`4318`) & gRPC (`4317`) trên loopback, `memory_limiter`, processor ẩn bí mật `attributes/dos_law_redact` + `transform/dos_law_redact`, W3C `traceparent`, exporter Prometheus & HTTPS OTLP |
| [`grafana/dos-law-mcp-overview.dashboard.json`](./grafana/dos-law-mcp-overview.dashboard.json) | Dashboard Grafana nhập trực tiếp (độ trễ P50/P95/P99, RPS & tỷ lệ lỗi, 17 Free vs 5 Paid, `ALLOW`/`WARN`/`HOLD` & `insufficient_evidence`, cảnh báo VBHN, lệch Nghị định `#545`, kiểm soát lỗi ẩn bí mật) |
| [`grafana/prometheus-slo-alerts.yaml`](./grafana/prometheus-slo-alerts.yaml) | Quy tắc ghi (recording rules) và cảnh báo SLO burn-rate đa khung thời gian Prometheus (độ sẵn sàng 99,9%, độ trễ P95, đột biến `HOLD`/5xx, VBHN, `#545`, lỗi ẩn bí mật) |
| [`datadog/dos-law-mcp-dashboard.json`](./datadog/dos-law-mcp-dashboard.json) | Dashboard Datadog nhập trực tiếp đồng bộ toàn bộ panel với Grafana |
| [`datadog/monitors.json`](./datadog/monitors.json) | 10 monitor Datadog sẵn sàng nhập cho SLO burn-rate, độ trễ P95, `HOLD`, `insufficient_evidence`, VBHN, `#545`, và cảnh báo lỗi ẩn bí mật |
| [`src/security.mjs`](./src/security.mjs) | Chặn SSRF/IP nội bộ HTTPS/loopback, chặn redirect (`redirect: "manual"`), giới hạn dung lượng `413`, ẩn bí mật sâu, danh mục dự phòng 22 công cụ |
| [`src/validator.mjs`](./src/validator.mjs) | Bộ kiểm định cấu trúc JSON/YAML ngoại tuyến không phụ thuộc ngoài, đối chiếu 22 công cụ `mcp/tools.json`, kiểm tra độ phủ ẩn bí mật & vệ sinh mã nguồn |
| [`src/otlp-emitter.mjs`](./src/otlp-emitter.mjs) | Bộ tạo payload OTLP/HTTP JSON GenAI (trace & metric), máy chủ loopback OTLP (`--offline`) và bộ gửi OTLP trực tiếp |
| [`src/cli.mjs`](./src/cli.mjs) | Giao diện CLI không phụ thuộc ngoài (`validate`, `emit`, `all`) |
| [`test/otel-observability-pack.test.mjs`](./test/otel-observability-pack.test.mjs) | Bộ kiểm thử đơn vị, kiểm thử âm tính, SSRF, chặn redirect, giới hạn `413`, ẩn bí mật, loopback OTLP và CLI |

---

## Bắt đầu nhanh

Không cần chạy `npm install` (chỉ dùng module tích hợp sẵn của Node.js >= 20):

```bash
cd examples/otel-grafana-datadog-dashboards

# 1. Kiểm định ngoại tuyến toàn bộ cấu hình OTel Collector, Grafana, Prometheus và Datadog
node src/cli.mjs validate

# 2. Xuất báo cáo JSON cho quy trình CI
node src/cli.mjs validate --json

# 3. Phát trace & metric GenAI tổng hợp tới máy chủ loopback 127.0.0.1 tích hợp sẵn
node src/cli.mjs emit --offline --as-of 2025-07-01

# 4. Chạy cả kiểm định và phát thử loopback trong một lệnh
node src/cli.mjs all --offline --json

# 5. Gửi OTLP tới sidecar OTel Collector cục bộ (bắt buộc bật --allow-loopback)
node src/cli.mjs emit --endpoint http://127.0.0.1:4318 --allow-loopback

# 6. Gửi OTLP trực tiếp tới collector HTTPS từ xa
export OTEL_EXPORTER_OTLP_ENDPOINT="https://otlp-gateway.example.com/otlp"
export OTEL_BACKEND_TOKEN="replace_with_otlp_backend_token"
node src/cli.mjs emit
```

---

## Kiểm soát Bảo mật

- **Ẩn bí mật đa lớp:** Cả `src/security.mjs` (phía ứng dụng) và `otel/otel-collector-config.yaml` (phía Collector với `attributes/dos_law_redact` + `transform/dos_law_redact`) đều tự động xóa `dos_sk_*`, `dos_ag_*`, `Authorization`, `X-Api-Key`, `DD-API-KEY`, `signing_secret_once`, `whsec_*`, token Bearer/Basic và mã số thuế (MST) Việt Nam.
- **Chặn SSRF & IP nội bộ nghiêm ngặt:** `validateOtlpEndpoint` yêu cầu `https://` cho collector từ xa, chặn toàn bộ dải IPv4/IPv6 nội bộ & cloud metadata (`169.254.169.254`, `metadata.google.internal`, `[::ffff:127.0.0.1]`, `[fe80::1]`...), thông tin đăng nhập nhúng trong URL và path traversal.
- **Chặn Redirect & Giới hạn Dung lượng:** Mọi yêu cầu ra ngoài đều dùng `redirect: "manual"` (từ chối mọi mã `3xx`), có `AbortSignal.timeout`, và chặn thân gói vượt ngưỡng (`413 Payload Too Large`).

---

## Kiểm thử

```bash
node --test test/otel-observability-pack.test.mjs
```
