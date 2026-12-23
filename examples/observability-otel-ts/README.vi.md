# Bộ khởi tạo OpenTelemetry cho `@dos.ai/law` (TypeScript / Node.js)

> [English](./README.md)

Bộ khởi tạo giám sát **OpenTelemetry (OTLP/HTTP JSON + W3C Trace Context)** không phụ thuộc thư viện bên thứ ba cho **DOS Legal Core API** (`https://api.dos.ai/v1/law`, **37 thao tác REST**) và **Streamable HTTP MCP** (`https://api.dos.ai/mcp/law`, **22 công cụ MCP**).

## Tính năng chính

- **Không cần `node_modules/`:** Chỉ sử dụng module tích hợp sẵn của Node.js (`node:crypto`, `fetch`, `process.hrtime.bigint`).
- **Chuẩn W3C Trace Context (`traceparent` & `tracestate`):** Tự động sinh và lan truyền header `00-<32hex>-<16hex>-01` trên mọi yêu cầu REST (`/v1/law/*`) và MCP (`/mcp/law`), kế thừa `traceId` và `parentSpanId` từ dịch vụ gọi vào.
- **Thuộc tính ngữ nghĩa chuẩn `dos.law.*`:**
  - `dos.law.operation` (`searchLaws`, `verifyCitation`, `checkBusinessRisk`, `checkInvoiceVendorRisk`, `searchCaseLawPrecedents`, `listTemplates`, `getTemplateById`, `downloadTemplateDocx`, `searchHsCodes`, `getHsCodeDetail`, `calculateHsTariff`, `searchProcedures`, `getProcedure`, hoặc tên 22 công cụ MCP)
  - `dos.law.transport` (`rest` | `mcp`)
  - `dos.law.doc_uri` (URI văn bản pháp luật chuẩn, ví dụ `vn/nd/2020/123-nd-cp/art-10/cl-2`)
  - `dos.law.verdict` (`supported`, `expired`, `adverse_bulletin_recorded`, `issued_during_adverse_notice_window`, ...)
  - `dos.law.confidence` (`high` | `medium` | `insufficient_evidence`)
  - `dos.law.risk_level` (`NONE` | `LOW` | `MEDIUM` | `HIGH` | `CRITICAL`)
  - `dos.law.hs.*` (`dos.law.hs.code`, `dos.law.hs.level`, `dos.law.hs.regime`, `dos.law.hs.co_form`)
  - `dos.law.procedure.*` (`dos.law.procedure.code`, `dos.law.procedure.level`, `dos.law.procedure.full_process`, `dos.law.procedure.drift_alert`, `dos.law.procedure.drift_severity`)
  - `dos.law.template.*` (`dos.law.template.source_type`, `dos.law.template.effectiveness_status`, `dos.law.template.file_type`)
  - `dos.law.latency_ms`, `dos.law.insufficient_evidence`, `dos.law.risk_hold`, `http.response.status_code`
- **Che giấu nghiêm ngặt bí mật & dữ liệu cá nhân người nộp thuế (PII):** Chỉ xuất các thuộc tính trong danh sách cho phép (allowlist) và tự động xóa sạch `Authorization`, khóa API `dos_sk_*`, webhook secret, mã số thuế (MST), email, số điện thoại và nội dung điều khoản hợp đồng trước khi gửi OTLP.
- **Tổng hợp chỉ số trong bộ nhớ & xuất OTLP/HTTP JSON:** Xuất `POST /v1/traces` và `POST /v1/metrics` (tổng số lượt gọi, tỷ lệ lỗi, độ trễ p50/p95, tỷ lệ `insufficient_evidence` và tỷ lệ cảnh báo rủi ro `HIGH`/`CRITICAL`) tới `OTEL_EXPORTER_OTLP_ENDPOINT`.
- **Chống SSRF nghiêm ngặt (HTTPS / Loopback):** Chặn địa chỉ metadata đám mây (`169.254.169.254`), dải IP nội bộ RFC1918, thông tin xác thực nhúng trong URL, endpoint từ xa không dùng HTTPS và tự động chặn chuyển hướng (`redirect: "error"`).
- **Adapter dùng ngay cho `@opentelemetry/api`:** Bao gồm [`src/otel-api-adapter.ts.example`](./src/otel-api-adapter.ts.example) cho các đội ngũ đang chạy sẵn `@opentelemetry/api` và `@opentelemetry/sdk-node`.

## Cấu trúc tệp

| Tệp | Vai trò |
| --- | --- |
| [`package.json`](./package.json) | Khai báo gói ESM không phụ thuộc bên thứ ba (`node >= 22.0.0`) |
| [`src/otel-law-wrapper.mjs`](./src/otel-law-wrapper.mjs) | Wrapper `traceparent`, bộ lọc PII/secret, lớp bảo vệ SSRF, bộ tổng hợp chỉ số và exporter OTLP/HTTP JSON |
| [`src/otel-api-adapter.ts.example`](./src/otel-api-adapter.ts.example) | Adapter gắn trực tiếp vào pipeline `@opentelemetry/api` sẵn có |
| [`test/otel-ts.test.mjs`](./test/otel-ts.test.mjs) | Bộ kiểm thử offline `node:test` với hai máy chủ giả lập loopback (mock DOS Legal Core API + mock OTLP collector) |

## Khởi chạy nhanh

```bash
export DOS_LAW_API_KEY="<KHOA_API_CUA_BAN>"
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

// Đẩy toàn bộ span (/v1/traces) và chỉ số tổng hợp (/v1/metrics)
await client.flush();
console.log(client.getMetricsSnapshot());
```

## Chạy kiểm thử offline

Không cần kết nối mạng bên ngoài và không cần chạy `npm install`:

```bash
node --test test/otel-ts.test.mjs
```
