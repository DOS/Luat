# Trung tâm Tài liệu Lập trình viên (`DOS/Luat`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](../../README.md)

Chào mừng bạn đến với bộ tài liệu dành cho lập trình viên và nhà tích hợp AI Agent của **DOS Legal Open Ecosystem (`DOS/Luat`)**:

- **[Luat.app](https://luat.app)** (*Powered by DOS*): Cổng tra cứu văn bản quy phạm pháp luật Việt Nam miễn phí cho người dùng, hiển thị cấu trúc điều khoản, dòng thời gian sửa đổi/bãi bỏ, so sánh phiên bản và liên kết nguồn chính thức.
- **[api.dos.ai/v1/law](https://luat.app/api-mcp)** (*Gateway thống nhất của DOS*): Nền tảng **REST API v1** (`https://api.dos.ai/v1/law`, OpenAPI 3.1.0 — **19 thao tác trên 17 đường dẫn**), máy chủ **Streamable HTTP MCP (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`, 11 công cụ)** và **Legal Watch Webhooks** ký bằng `HMAC-SHA256` — dùng chung **1 tên miền gốc `api.dos.ai` + 1 API key `dos_sk_...`** cho toàn hệ sinh thái DOS (thay thế tên miền cũ `law.dos.ai`).

> **Kiến trúc Closed Core + Open Ecosystem:** Toàn bộ SDK mỏng (`@dos.ai/law`, `dos-law`, Go `sdks/go`, PHP `sdks/php`, C#/.NET `sdks/dotnet`), đặc tả công khai, cấu hình MCP client và tài liệu trong `DOS/Luat` được phát hành theo giấy phép `Apache-2.0`. Engine xử lý lõi, dữ liệu Gold và gateway thương mại vận hành riêng tư tại `DOS/DOS.AI`.

---

## 1. Bộ tài liệu Tiếng Việt (`docs/vi/`)

| Tài liệu | Nội dung chính |
|---|---|
| [`quickstart.md`](./quickstart.md) | Bắt đầu nhanh: lấy API key `dos_sk_...`, gọi `curl`, `@dos.ai/law`, `dos-law` và chẩn đoán với `dos-law-check doctor` |
| [`authentication.md`](./authentication.md) | Xác thực `dos_sk_...` & `DOS.Me` SSO, 4 gói thương mại, xử lý `402`/`429`/`503`, 13 mã lỗi chuẩn `LawErrorCode` (gồm `AI_DISABLED`) và xác minh webhook `HMAC-SHA256` |
| [`mcp-tools.md`](./mcp-tools.md) | Tài liệu tham chiếu đầy đủ giao thức `MCP 2025-03-26` (`https://api.dos.ai/mcp/law`) và 11 công cụ (gồm `search_laws` với `scope`/`province`, `get_law_as_of(doc_uri, as_of_date, locale?)`, và `tenant_org_id` gắn phía server trên `subscribe_changes`) |
| [`integrations.md`](./integrations.md) | Tích hợp Vercel AI SDK, LangChain / LangGraph, OpenAI Agents SDK, CrewAI, LlamaIndex, Google ADK, PydanticAI, Claude Agent SDK và vòng lặp agent thuần (`fetch` / `urllib`) |
| [`pre-commit.md`](./pre-commit.md) | Pre-commit hook kiểm toán trích dẫn pháp luật Việt Nam & Canonical URI trước khi `git commit` (`dos-law-audit-citations` / `dos-law-audit-citations-strict`) |
| [`observability.md`](./observability.md) | Hướng dẫn Giám sát Production, OpenTelemetry (`dos.law.*`), ẩn bí mật/PII, SLO, PromQL và mẫu OTel không phụ thuộc ngoài cho TS, Python & Go |
| [`mcp-registry.md`](./mcp-registry.md) | Hướng dẫn kiểm tra `server.json`, xác minh namespace (`ai.dos/law` DNS TXT / `io.github.DOS/luat` OIDC), `mcpName` trên npm và publish Official MCP Registry |
| [`canonical-uri.md`](./canonical-uri.md) | Ngữ pháp Canonical ELI/AKN URI (`vn/{doc_type}/{year}/{normalized_number}`), 15 mã `doc_type`, thứ tự độ sâu cấu trúc và các hàm helper trong `@dos.ai/law` / `dos_law` |
| [`evidence-pack.md`](./evidence-pack.md) | Đặc tả `EvidencePack`, 12 trường mở rộng của `EvidenceItem` (gồm `jurisdiction_scope`, 64 mã `VietnamProvinceCode`), tách biệt chế độ `knowledge` vs `execution`, phong bì lỗi `LawApiError` (13 mã) và `WebhookEvent` |
| [`connectors/README.vi.md`](../../connectors/README.vi.md) | Hướng dẫn kết nối Claude.ai Web/Mobile, ChatGPT Connectors & Custom GPT Actions, **13 client cục bộ**, **Plugin Claude Code (`dos-law`)** ([hướng dẫn](../../connectors/claude-code-plugin/README.vi.md)) và **bộ quy tắc AI Cursor/Windsurf/Copilot/`CLAUDE.md`** ([hướng dẫn](../../connectors/ai-rules/README.vi.md)) |
| [`workflows/README.vi.md`](../../workflows/README.vi.md) | Mẫu tự động hóa No-Code cho **n8n**, **Dify**, **Make.com** (`workflows/make/`) và **Flowise** (`workflows/flowise/`) |
| [`skills/README.vi.md`](../../skills/README.vi.md) | 7 Agent Skills pháp lý Việt Nam (`vn-law-research`, `vn-citation-verify`, `vn-compliance-check`, `vn-contract-review`, `vn-tax-deadline-check`, `vn-labor-hr-check`, `vn-invoice-vendor-risk-check`) |
| [`collections/README.vi.md`](../../collections/README.vi.md) | Bộ sưu tập API cho Postman, Insomnia và Bruno đồng bộ 100% với OpenAPI v1 (20 request endpoint + 4 bộ kịch bản pháp lý thực tế đầu-cuối) |

---

## 2. SDK chính thức & Công cụ dòng lệnh (`dos-law-check`)

| Gói | Ngôn ngữ | Thành phần chính | Tài liệu chi tiết |
|---|---|---|---|
| **`@dos.ai/law`** | TypeScript / Node.js `20+` | `DosLawClient`, `DosLawMcpClient`, `verifyWebhookSignature` / `assertValidWebhookSignature`, URI helpers, `createLawToolMap`, `createLawToolExecutor`, `toOpenAiTools`, `toAnthropicTools`, `toGeminiTools`, CLI `dos-law-check` | [`sdks/typescript/README.md`](../../sdks/typescript/README.md) |
| **`dos-law`** *(import `dos_law`)* | Python `3.11+` | `DosLawClient`, `AsyncDosLawClient`, `DosLawMcpClient`, `AsyncDosLawMcpClient`, `verify_webhook_signature` / `assert_valid_webhook_signature`, URI helpers, `get_law_tool_definitions`, `execute_law_tool`, `async_execute_law_tool`, `to_openai_tools`, `to_anthropic_tools`, `to_gemini_tools`, CLI `dos-law-check` / `python -m dos_law` | [`sdks/python/README.md`](../../sdks/python/README.md) |
| **`github.com/DOS/Luat/sdks/go`** *(gói `doslaw`)* | Go `1.22+` | REST v1 `Client`, `MCPClient` (`MCP 2025-03-26`), `CanonicalURI`, `VerifyWebhookSignature`, retries `429`/`503` | [`sdks/go/README.md`](../../sdks/go/README.md) |
| **`dos-ai/law`** *(namespace `Dos\Law`)* | PHP `8.2+` | `DosLawClient`, `DosLawMcpClient`, `Uri`, `Webhooks`, `Constants`, `LawApiException` (`ext-curl` + stream fallback) | [`sdks/php/README.vi.md`](../../sdks/php/README.vi.md) |
| **`Dos.Law`** | C# / .NET `8+` | `DosLawClient`, `DosLawMcpClient`, `CanonicalUri`, `WebhookVerifier`, `LawConstants` (100% .NET BCL) | [`sdks/dotnet/README.vi.md`](../../sdks/dotnet/README.vi.md) |

### Lệnh chẩn đoán nhanh một chạm

```bash
# Kiểm tra môi trường cục bộ, xác thực OpenAPI /v1/law và MCP 2025-03-26 (không bao giờ in bí mật)
npx --package @dos.ai/law dos-law-check doctor

# Sinh hoặc gộp cấu hình MCP cục bộ cho IDE/CLI
npx --package @dos.ai/law dos-law-check init claude-code
```

---

## 3. Đặc tả kỹ thuật, Ví dụ & Benchmark

- **Hợp đồng OpenAPI v1 (19 thao tác / 17 đường dẫn):** [`docs/openapi-v1.yaml`](../openapi-v1.yaml) (hoặc tải động tại `GET https://api.dos.ai/v1/law/openapi.json`)
- **Manifest MCP (`MCP 2025-03-26`, 11 công cụ):** [`mcp/tools.json`](../../mcp/tools.json) & [`mcp/README.md`](../../mcp/README.md)
- **JSON Schemas chuẩn:** [`specs/evidence-pack.schema.json`](../../specs/evidence-pack.schema.json), [`specs/webhook-events.schema.json`](../../specs/webhook-events.schema.json), [`specs/benchmark-report.schema.json`](../../specs/benchmark-report.schema.json)
- **Bản thể học pháp lý (Legal Ontology):** [`specs/legal-ontology.md`](../../specs/legal-ontology.md)
- **Mẫu prompt chống bịa đặt trích dẫn (VI & EN):** [`docs/integrations/citation-prompt-patterns.md`](../integrations/citation-prompt-patterns.md)
- **Ví dụ TypeScript, Python, ERP Việt Nam, IDE/Desktop, OpenTelemetry, bảng tính & Bot (`examples/`):** [`examples/README.md`](../../examples/README.md), gồm **MISA/Bravo ERP Adapter** ([`examples/erp-misa-bravo-adapter/`](../../examples/erp-misa-bravo-adapter/README.vi.md)), **Odoo 17/18 VN (`l10n_vn`)** ([`examples/erp-odoo-vn/`](../../examples/erp-odoo-vn/README.vi.md)), **VS Code Extension** ([`examples/vscode-extension/`](../../examples/vscode-extension/README.vi.md)), **Raycast Extension** ([`examples/raycast-extension/`](../../examples/raycast-extension/README.vi.md)), 3 mẫu **OpenTelemetry** ([`observability-otel-ts`](../../examples/observability-otel-ts/README.vi.md), [`observability-otel-python`](../../examples/observability-otel-python/README.vi.md), [`observability-otel-go`](../../examples/observability-otel-go/README.vi.md)), Google Sheets ([`examples/google-sheets/`](../../examples/google-sheets/README.vi.md)), **Microsoft Excel Office Scripts** ([`examples/excel-office-scripts/`](../../examples/excel-office-scripts/README.vi.md)) và 5 Bot pháp lý (Telegram, Zalo OA, Slack/Lark hỗ trợ `/anle`, `/mst`, `/hoadon`)
- **Phương pháp luận & Bảng điểm Vietnamese Legal AI Benchmark:** [`benchmarks/README.md`](../../benchmarks/README.md)
- **Cổng tài liệu tương tác song ngữ (`site/`):** chạy `node scripts/build-docs-site.mjs` để tạo bản xem ngoại tuyến tại `site/dist/index.html`
