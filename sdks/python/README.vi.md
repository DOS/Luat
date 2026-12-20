# `dos-law` (Python)

SDK Python 3.11+ gọn nhẹ, **không phụ thuộc thư viện bên thứ ba** (`Apache-2.0`) cho **DOS Legal Core API (`https://api.dos.ai/v1/law` / [Luat.app](https://luat.app))**:

- `DosLawClient` / `AsyncDosLawClient` — Client REST API v1 đồng bộ & bất đồng bộ cho tìm kiếm pháp luật lưỡng thời gian, Business Risk & Invoice Vendor Risk, MST Watchlist, Entitlements và Legal Watch.
- `DosLawMcpClient` / `AsyncDosLawMcpClient` — Client Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`) kết nối tới `https://api.dos.ai/mcp/law`.
- CLI `dos-law-check` (hoặc `python3 -m dos_law`) — Chẩn đoán (`doctor`), tạo cấu hình MCP (`init`), cầu nối stdio (`mcp-proxy`), kiểm thử end-to-end công cụ MCP (`mcp-test`), kiểm tra trích dẫn (`audit-citations`), tra cứu nhanh (`catalog`, `search`) và xác thực chữ ký webhook (`verify-webhook`).

## Kiểm thử MCP End-to-End (`dos-law-check mcp-test`)

Lệnh `mcp-test` thực hiện quy trình kiểm thử MCP 2025-03-26 đầy đủ:
1. Bắt tay `initialize` (kiểm tra `protocol_version`, `serverInfo` và độ trễ `ms`).
2. `tools/list` (xác minh đủ 14 công cụ chuẩn và báo cáo các công cụ thiếu nếu có).
3. `tools/call`:
   - Mặc định: gọi `search_laws` với `{"query": "hóa đơn điện tử", "limit": 1}`.
   - `--all`: chạy 4 công cụ chỉ đọc an toàn (`search_laws`, `verify_citation`, `check_effectiveness`, `assess_regulatory_impact` — **không bao giờ** gọi `subscribe_changes` trừ khi chỉ định rõ qua `--tool subscribe_changes`).
   - `--tool <name> [--args <json>]`: gọi trực tiếp một công cụ cụ thể với tham số JSON.
   - `--mock`: khởi chạy máy chủ MCP giả lập cục bộ trên `127.0.0.1:0` (chạy ngoại tuyến hoàn toàn, không cần mạng hay `DOS_API_KEY`, tự động đóng sạch trong `finally`).

Mọi khóa bí mật (`DOS_API_KEY`, `dos_sk_...`, `Bearer ...`) đều được tự động ẩn (`[REDACTED]`) khỏi stdout, stderr và báo cáo JSON. Mã thoát `0` khi đạt, `1` khi lỗi.

```bash
# Chạy ngoại tuyến với máy chủ --mock cục bộ và xuất JSON có cấu trúc
dos-law-check mcp-test --mock --all --json

# Hoặc chạy qua module Python
python3 -m dos_law.cli mcp-test --mock --all --json

# Kiểm thử một công cụ cụ thể với tham số JSON
dos-law-check mcp-test --mock \
  --tool check_effectiveness \
  --args '{"doc_uri_or_node_uri":"vn/nd/2020/123-nd-cp/art-10","as_of_date":"2026-01-01"}' \
  --json

# Kiểm thử trực tiếp với endpoint live (yêu cầu biến môi trường DOS_API_KEY)
DOS_API_KEY="dos_sk_..." dos-law-check mcp-test \
  --endpoint https://api.dos.ai/mcp/law \
  --all \
  --timeout-ms 15000 \
  --json
```

## Chạy kiểm thử đơn vị (Unit Tests)

```bash
cd sdks/python
PYTHONPATH=src python3 -m unittest discover -s tests -v
```
