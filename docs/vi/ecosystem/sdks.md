# 8 SDK chính thức & CLI `dos-law-check`

Toàn bộ **8 SDK chính thức** trong `DOS/Luat` (`v0.53.0`, giấy phép `Apache-2.0`) đều được thiết kế theo triết lý **Zero-Dependency (0 thư viện phụ thuộc runtime bên thứ ba)**, sử dụng hoàn toàn thư viện chuẩn của từng ngôn ngữ và vượt qua bộ kiểm thử đồng nhất đa ngôn ngữ (**8-SDK Cross-Conformance**).

---

## 1. Bảng tổng hợp 8 SDK không phụ thuộc ngoài

| Ngôn ngữ | Tên gói / Module | Phiên bản runtime | Thành phần chính | Mã nguồn |
|---|---|---|---|---|
| **TypeScript / JS** | **`@dos.ai/law`** | Node.js `20+` | `DosLawClient`, `DosLawMcpClient`, `verifyWebhookSignature`, Canonical URI, `TaxCode`, bộ chuyển đổi AI tools (OpenAI / Anthropic / Gemini), CLI `dos-law-check` | [`sdks/typescript/`](https://github.com/DOS/Luat/tree/main/sdks/typescript) |
| **Python** | **`dos-law`** *(import `dos_law`)* | Python `3.11+` | `DosLawClient`, `AsyncDosLawClient`, `DosLawMcpClient`, `AsyncDosLawMcpClient`, `verify_webhook_signature`, URI/TaxCode helpers, AI tool adapters, CLI `dos-law-check` | [`sdks/python/`](https://github.com/DOS/Luat/tree/main/sdks/python) |
| **Go** | **`github.com/DOS/Luat/sdks/go`** *(gói `doslaw`)* | Go `1.22+` | REST v1 `Client`, `MCPClient` (`MCP 2025-03-26`), `CanonicalURI`, `TaxCode`, `VerifyWebhookSignature`, tự động retry `429`/`503`, CLI `dos-law-check` (`cmd/dos-law-check`: `doctor`, `mcp-test`, `templates`, `catalog`) | [`sdks/go/`](https://github.com/DOS/Luat/tree/main/sdks/go) |
| **PHP** | **`dos-ai/law`** *(namespace `Dos\Law`)* | PHP `8.2+` | `DosLawClient`, `DosLawMcpClient`, `Uri`, `TaxCode`, `Webhooks`, `LawApiException` (`ext-curl` + stream fallback), CLI `dos-law-check` (`bin/dos-law-check`: `doctor`, `mcp-test`, `templates`, `catalog`) | [`sdks/php/`](https://github.com/DOS/Luat/tree/main/sdks/php) |
| **C# / .NET** | **`Dos.Law` & `Dos.Law.Cli`** | .NET `8+` | `DosLawClient`, `DosLawMcpClient`, `CanonicalUri`, `TaxCode`, `WebhookVerifier`, `LawConstants`, CLI `Dos.Law.Cli` (`dos-law-check` global tool: `doctor`, `mcp-test`, `templates`, `catalog`, 100% .NET BCL) | [`sdks/dotnet/`](https://github.com/DOS/Luat/tree/main/sdks/dotnet) |
| **Java / Kotlin** | **`ai.dos:dos-law`** | Java `17+` / Kotlin | `DosLawClient`, `DosLawMcpClient`, `CanonicalUri`, `TaxCode`, `WebhookVerifier` (100% `java.net.http` & JDK stdlib), CLI `dos-law-check` (`ai.dos.law.DosLawCheckCli`: `doctor`, `mcp-test`, `templates`, `catalog`) | [`sdks/java/`](https://github.com/DOS/Luat/tree/main/sdks/java) |
| **Rust** | **`dos-law`** | Rust `1.75+` | `DosLawClient`, `DosLawMcpClient`, Canonical URI, `TaxCode`, `verify_webhook_signature`, binary CLI `dos-law-check` (`doctor`, `mcp-test`, `templates`, `catalog`, 0 phụ thuộc ngoài) | [`sdks/rust/`](https://github.com/DOS/Luat/tree/main/sdks/rust) |
| **Ruby** | **`dos-law`** *(gem, `require "dos_law"`)* | Ruby `3.2+` (tới `4.0`) | `DosLaw::Client` (37 tuyến REST), `DosLaw::McpClient` (22 công cụ JSON+SSE), `DosLaw::Uri` & `VBHN`, `DosLaw::TaxCode`, `DosLaw::Webhooks` (`HMAC-SHA256` hằng thời gian, 0 phụ thuộc ngoài) | [`sdks/ruby/`](https://github.com/DOS/Luat/tree/main/sdks/ruby) |

### Đảm bảo kỹ thuật chung trên cả 8 SDK
- **Độ phủ đầy đủ:** Hỗ trợ REST API v1 (`https://api.dos.ai/v1/law`) và Remote MCP (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`).
- **Tự động thử lại an toàn:** Exponential backoff + tôn trọng header `Retry-After` cho lỗi `429` và `503`.
- **Xác minh Webhook `HMAC-SHA256` chuẩn hóa:** So sánh chữ ký theo thời gian hằng (*constant-time*), chống tấn công phát lại (*replay attack*) trong cửa sổ ±5 phút (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature`).
- **Chuẩn hóa Canonical URI & `TaxCode`:** Kiểm tra định dạng URI `vn/{doc_type}/{year}/{number}` và MST 10 số / 10-3 / CCCD 12 số ngay phía client.

---

## 2. Ví dụ cài đặt & sử dụng nhanh

### TypeScript (`@dos.ai/law`)
```bash
npm install @dos.ai/law
```

```ts
import { DosLawClient } from "@dos.ai/law";

const client = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });
const pack = await client.searchLaws({
  query: "hóa đơn điện tử khởi tạo từ máy tính tiền",
  as_of_date: "2026-01-01",
  min_tier: "silver",
  limit: 5,
});
console.log(pack.confidence, pack.evidence[0]?.node_uri);
```

### Python (`dos-law`)
```bash
pip install dos-law
```

```python
import os
from dos_law import DosLawClient

client = DosLawClient(api_key=os.environ["DOS_API_KEY"])
pack = client.search_laws(
    query="hóa đơn điện tử khởi tạo từ máy tính tiền",
    as_of_date="2026-01-01",
    min_tier="silver",
    limit=5,
)
print(pack["confidence"], pack["evidence"][0]["node_uri"])
```

### Go (`github.com/DOS/Luat/sdks/go`)
```bash
go get github.com/DOS/Luat/sdks/go
```

```go
client, err := doslaw.NewClient(os.Getenv("DOS_API_KEY"))
pack, err := client.SearchLaws(ctx, &doslaw.SearchLawsRequest{
    Query:    "hóa đơn điện tử khởi tạo từ máy tính tiền",
    AsOfDate: "2026-01-01",
    MinTier:  doslaw.QualityTierSilver,
    Limit:    5,
})
```

---

## 3. Công cụ dòng lệnh `dos-law-check`

CLI `dos-law-check` không phụ thuộc ngoài nay đã có mặt đồng bộ trên **7/7 SDK chính thức** — `@dos.ai/law` (Node.js), `dos-law` (Python), Go (`sdks/go/cmd/dos-law-check`), Rust (`dos-law-check` binary), .NET (`Dos.Law.Cli` global tool), PHP (`sdks/php/bin/dos-law-check`), và Java/Kotlin (`ai.dos.law.DosLawCheckCli`) — giúp lập trình viên thiết lập, chẩn đoán (`doctor`, `mcp-test`, `templates`, `catalog`) và kiểm toán trích dẫn ngay trong terminal:

| Lệnh | Tác dụng |
|---|---|
| `npx --package @dos.ai/law dos-law-check doctor` | Kiểm tra kết nối OpenAPI `/v1/law`, bắt tay `MCP 2025-03-26`, xác thực biến môi trường (không bao giờ in API key) |
| `npx --package @dos.ai/law dos-law-check init <client>` | Sinh hoặc gộp cấu hình MCP cho `claude-code`, `claude-desktop`, `cursor`, `vscode`, `antigravity`, `gemini-cli`, `windsurf`, `zed`... |
| `npx --package @dos.ai/law dos-law-check audit-citations <file\|->` | Kiểm toán trích dẫn pháp luật & Canonical URI trên một tệp Markdown/văn bản cụ thể (hoặc đọc từ stdin `-`) |
| `npx --package @dos.ai/law dos-law-check templates [query] \| --id <id> \| --validate-id <id> \| --check-url <url>` | Tra cứu/xem chi tiết Biểu mẫu pháp lý chính thức (`/v1/law/templates`) và kiểm tra ngoại tuyến mã biểu mẫu (`proc:`/`app:`) hoặc URL tải chính thức (`*.gov.vn`, `vbpl.vn`, `quochoi.vn`) |
| `npx --package @dos.ai/law dos-law-check precedents [query] \| --slug <slug> \| --validate-slug <slug>` | Tra cứu/xem chi tiết Án lệ TANDTC (`/v1/law/case-law`) theo lĩnh vực/trạng thái/năm và kiểm tra ngoại tuyến slug chuẩn |
| `npx --package @dos.ai/law dos-law-check mcp-proxy` | Cầu nối stdio ↔ Streamable HTTP (`https://api.dos.ai/mcp/law`) cho các MCP client cũ chỉ hỗ trợ stdio |

---

## Tài liệu liên quan

- [REST API v1 & OpenAPI 3.1.0](./rest-api-v1.md)
- [Hướng dẫn Phát hành Đa Registry (`PUBLISHING.md`)](../PUBLISHING.md)
- [Pre-commit Hook kiểm toán trích dẫn (`pre-commit.md`)](../pre-commit.md)
- [Giám sát Production & OpenTelemetry (`observability.md`)](../observability.md)
