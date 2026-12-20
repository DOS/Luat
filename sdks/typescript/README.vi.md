# `@dos.ai/law` (TypeScript)

SDK TypeScript mỏng, không phụ thuộc runtime (`Apache-2.0`) cho **DOS Legal Core API (`https://api.dos.ai/v1/law` / [Luat.app](https://luat.app))**:

- `DosLawClient` — Client REST API v1 có kiểu tĩnh cho tra cứu pháp luật Việt Nam, kiểm tra rủi ro doanh nghiệp & hóa đơn, MST Watchlist, Entitlements và Legal Watch (`https://api.dos.ai/v1/law`).
- `DosLawMcpClient` — Client Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`) kết nối tới `https://api.dos.ai/mcp/law` với đầy đủ 14 công cụ MCP chuẩn.
- `verifyWebhookSignature` / `assertValidWebhookSignature` — Xác thực chữ ký webhook HMAC-SHA256 theo thời gian hằng số với cơ chế chống phát lại ±5 phút.
- Bộ phân tích & khởi tạo Canonical ELI/AKN URI (`parseCanonicalUri`, `isValidCanonicalUri`, `buildDocumentUri`, `buildNodeUri`) và kiểm tra mã số thuế Việt Nam (`isValidTaxCode`, `classifyTaxCodeKind`).

## CLI cho nhà phát triển (`dos-law-check`)

`@dos.ai/law` đi kèm CLI không phụ thuộc bên ngoài để chẩn đoán kết nối (`doctor`), khởi tạo cấu hình MCP client (`init`), kiểm tra REST/MCP, kiểm toán trích dẫn (`audit-citations`), xác thực webhook và kiểm thử công cụ MCP đầu-cuối (`mcp-test`):

```bash
# Kiểm thử công cụ MCP đầu-cuối ở chế độ ngoại tuyến --mock (không cần mạng hoặc DOS_API_KEY)
npx dos-law-check mcp-test --mock --all --json

# Kiểm thử 4 công cụ đọc an toàn trực tiếp trên https://api.dos.ai/mcp/law
# (--all không bao giờ gọi công cụ ghi subscribe_changes trừ khi chỉ định rõ qua --tool)
DOS_API_KEY="dos_sk_..." npx dos-law-check mcp-test --all --json

# Gọi thử một công cụ cụ thể với tham số JSON
DOS_API_KEY="dos_sk_..." npx dos-law-check mcp-test \
  --tool verify_citation \
  --args '{"claim_text":"Hóa đơn điện tử phải được lập khi bán hàng hóa.","cited_doc_number":"123/2020/ND-CP"}'

# Chẩn đoán tổng thể môi trường & kết nối
npx dos-law-check doctor

# Sinh cấu hình MCP cho AI client (Claude Code, Gemini CLI, Codex CLI, Cursor, VS Code, ...)
npx dos-law-check init claude-code
```

### Các tuỳ chọn của `dos-law-check mcp-test`

- `--endpoint <url>`: URL Streamable HTTP MCP (mặc định `https://api.dos.ai/mcp/law`).
- `--api-key-env <name>`: Tên biến môi trường chứa API key (mặc định `DOS_API_KEY`, không bao giờ in ra stdout/stderr/JSON).
- `--tool <name>`: Gọi một công cụ MCP cụ thể (mặc định `search_laws`).
- `--args <json>`: Tham số đối tượng JSON truyền vào `--tool` (mặc định `{}`).
- `--all`: Chạy bộ 4 công cụ đọc an toàn (`search_laws`, `verify_citation`, `check_effectiveness`, `assess_regulatory_impact`).
- `--mock`: Khởi chạy máy chủ MCP giả lập cục bộ trên `127.0.0.1:0` (tự động đóng trong `finally`), không cần mạng hay API key.
- `--json`: Xuất báo cáo JSON có cấu trúc cố định (`ok`, `mode`, `endpoint`, `protocol_version`, `tool_count`, `expected_tool_count`, `missing_tools`, `steps`, `total_duration_ms`).
- `--timeout-ms <ms>`: Thời gian chờ tối đa cho mỗi yêu cầu (mặc định `15000`).

## Phát triển cục bộ

```bash
pnpm install
pnpm run typecheck
pnpm run build
pnpm test
```
