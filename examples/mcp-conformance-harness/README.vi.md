# DOS.AI Pháp luật Việt Nam — Bộ Kiểm định Tuân thủ MCP 2025-03-26 (22 Công cụ) & Rào chắn Agent

> **CLI & thư viện kiểm định Node.js 20+ ESM không phụ thuộc thư viện bên thứ ba (zero-dependency)** giúp nhà phát triển AI agent, IDE và cổng MCP doanh nghiệp xác minh tuân thủ 1:1 với **DOS Legal Core Streamable HTTP MCP `2025-03-26`** (`https://api.dos.ai/mcp/law`, đủ **22 công cụ** trong `mcp/tools.json`) và thực thi rào chắn pháp lý đóng an toàn (*fail-closed*).

English guide: [README.md](./README.md)

## Nội dung kiểm định

1. **Bắt tay giao thức Streamable HTTP `MCP 2025-03-26` (`protocol`)**
   - Bắt tay `initialize` xác thực `protocolVersion: "2025-03-26"`, `capabilities.tools` và `serverInfo`.
   - Kiểm tra `Mcp-Session-Id` và thông báo vòng đời `notifications/initialized` hỗ trợ cả phản hồi `application/json` lẫn `text/event-stream` (SSE).
2. **Đối khớp 1:1 đủ 22 công cụ theo `mcp/tools.json` (`parity`)**
   - Tự động đọc `mcp/tools.json` (có danh sách chuẩn 22 công cụ dự phòng khi chạy độc lập ngoài monorepo).
   - Kiểm tra đủ 22/22 tên công cụ, lược đồ tham số bắt buộc (`required`), cấm tuyệt đối lộ `tenant_org_id`, và phân tầng chính xác:
     - **17 công cụ Miễn phí chỉ đọc (Free)**: `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic`, `verify_citation`, `search_precedents`, `get_precedent`, `search_templates`, `get_template`, `search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure`.
     - **5 công cụ Trả phí (Paid)** (4 chỉ đọc + 1 ghi): `check_obligations`, `assess_regulatory_impact`, `check_business_risk`, `check_invoice_vendor_risk`, và công cụ ghi `subscribe_changes`.
3. **Gọi thử an toàn các công cụ chỉ đọc (`tools`)**
   - `search_laws`: Xác thực cấu trúc `EvidencePack` chuẩn (`query_as_of_date`, `answer_mode: "knowledge" | "execution"`, `confidence: "high" | "medium" | "insufficient_evidence"`, `evidence`, `wiki_context`, `warnings`).
   - `check_effectiveness`: Kiểm tra chuẩn `#545` — Nghị định `01/2021/NĐ-CP` (`vn/nd/2021/01-nd-cp`) đã `expired` và được thay thế bởi Nghị định `168/2025/NĐ-CP` (`vn/nd/2025/168-nd-cp`, hiệu lực từ `2025-07-01`).
   - `verify_citation`: Xác minh trích dẫn chống bịa đặt (`verdict`, `citation_exists`, `evidence_pack`).
   - `search_procedures` & `get_procedure`: Kiểm tra thủ tục hành chính DVCQG chuẩn **`1.001193`** (*Đăng ký khai sinh*) và **`1.004602`** (*Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế*) với nguồn bắt buộc thuộc `https://dichvucong.gov.vn/`.
   - `get_hs_tariff`: Kiểm tra tra cứu biểu thuế HS/FTA Việt Nam (`09012110`) kèm liên kết nguồn HTTPS an toàn.
4. **Rào chắn pháp lý đóng an toàn (`guardrails`)**
   - Từ chối bịa đặt khi thiếu bằng chứng (`insufficient_evidence` / `not_found`) và chuyển trạng thái **`HOLD`** trên trích dẫn giả lập (`9999/2099/NĐ-CP`).
   - Ma trận phân loại rủi ro tất định `ALLOW` / `HOLD` / `REFUSE` (`evaluateAgentGuardrail`).
   - Tách bạch **Văn bản hợp nhất (VBHN)** chỉ mang tính biên tập tham khảo khỏi văn bản quy phạm pháp luật gốc đang có hiệu lực qua `get_law_as_of` và `isConsolidatedVbhn`.
5. **Rào chắn bảo mật (`security`)**
   - Chặn gọi `subscribe_changes` khi chưa có xác nhận rõ ràng từ chủ sở hữu (`ownerConfirmed: true`).
   - Chặn URL webhook SSRF & phi HTTPS trên cả client lẫn server (chặn `http://`, loopback, RFC1918, link-local, metadata đám mây; thăm dò trực tiếp công cụ ghi trên máy chủ live chỉ chạy khi bật `--probe-server-security-rejections`).
   - Chặn tuyệt đối `tenant_org_id` từ phía client (luôn gắn cứng phía máy chủ; kiểm tra vắng mặt ở 22/22 lược đồ và bị máy chủ từ chối đóng an toàn).

## Hướng dẫn nhanh

### 1. Chạy kiểm định offline đầu-cuối (không cần mạng, máy chủ MCP loopback tích hợp)

```bash
# Giao thức JSON Streamable HTTP (mặc định)
node examples/mcp-conformance-harness/src/cli.mjs --offline

# Giao thức Server-Sent Events (SSE) Streamable HTTP
node examples/mcp-conformance-harness/src/cli.mjs --offline --transport sse
```

### 2. Xuất báo cáo cho CI/CD (`json`, `markdown`, hoặc `junit`)

```bash
node examples/mcp-conformance-harness/src/cli.mjs \
  --offline \
  --format junit \
  --out conformance-junit.xml
```

### 3. Kiểm định cổng MCP cục bộ hoặc máy chủ DOS Legal Core trực tiếp

```bash
# Kiểm định cổng MCP doanh nghiệp chạy cục bộ (ví dụ examples/mcp-proxy-docker cổng 8080)
node examples/mcp-conformance-harness/src/cli.mjs \
  --endpoint http://127.0.0.1:8080/mcp/law \
  --allow-loopback \
  --format markdown

# Kiểm định trực tiếp máy chủ DOS Legal Core MCP (lấy API key tại https://luat.app/api-mcp)
export DOS_API_KEY="your_dos_api_key"
node examples/mcp-conformance-harness/src/cli.mjs \
  --endpoint https://api.dos.ai/mcp/law \
  --format json
```

## Mô hình Bảo mật

- **Không phụ thuộc thư viện bên thứ ba**: Thuần Node.js >= 20 ESM (`node:http`, `node:fs`, `node:path`, `node:crypto`, `fetch` chuẩn).
- **Danh sách cho phép nghiêm ngặt & chống SSRF**: Mặc định chỉ cho phép `https://api.dos.ai/mcp/law` (và `https://beta-api.dos.ai/mcp/law`). Loopback chỉ bật khi truyền `--allow-loopback` hoặc `--offline`. Tên miền proxy HTTPS riêng yêu cầu `--allow-host <host>` và vẫn chặn IP nội bộ/loopback/metadata.
- **Chặn chuyển hướng & giới hạn dung lượng**: Mọi yêu cầu đặt `redirect: "manual"` (từ chối đóng an toàn mọi mã 3xx), giới hạn thời gian chờ (`AbortController`) và giới hạn dung lượng phản hồi (`4 MiB`).
- **Che bí mật sâu & thoát ký tự XML 1.0 chặt chẽ**: Tự động che `dos_sk_*`, `whsec_*`, `Bearer *`, `x-api-key`, `authorization` khỏi toàn bộ lỗi và báo cáo JSON/Markdown/JUnit XML. Báo cáo JUnit XML loại bỏ ký tự điều khiển không hợp lệ theo XML 1.0 và thoát toàn bộ `& < > " '`.
- **An toàn đường dẫn tệp báo cáo**: `--out` bắt buộc nằm gọn trong `--workspace`, chặn tuyệt đối leo thang thư mục (`..`) và symlink.

## Kiểm thử

```bash
node --test examples/mcp-conformance-harness/test/*.test.mjs
```

## Tuyên bố miễn trừ trách nhiệm

> Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Kết quả kiểm định tuân thủ MCP `2025-03-26` và kiểm tra rào chắn pháp lý Việt Nam chỉ mang tính tham khảo kỹ thuật tự động. Văn bản hợp nhất (**VBHN**) chỉ là tài liệu biên tập tham khảo, không thay thế văn bản quy phạm pháp luật gốc đang có hiệu lực. Luôn đối chiếu văn bản chính thức tại [https://luat.app/](https://luat.app/) và [https://dichvucong.gov.vn/](https://dichvucong.gov.vn/) đồng thời tham vấn luật sư hoặc chuyên gia thuế có thẩm quyền trước khi ra quyết định tuân thủ.
