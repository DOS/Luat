# Giới thiệu (docs.luat.app)

> **Ngôn ngữ / Language:** Tiếng Việt (`docs.luat.app`) · [English Repository (`DOS/Luat`)](https://github.com/DOS/Luat/blob/main/README.md) · [Cổng Luat.app](https://luat.app) · [Cổng API & MCP](https://luat.app/api-mcp)

Chào mừng bạn đến với **Trung tâm Tài liệu chính thức của Luat.app & Hệ sinh thái mở DOS Legal (`DOS/Luat`)** — nền tảng hạ tầng trí tuệ pháp lý Việt Nam dành cho **người dùng cuối, kế toán – pháp chế, doanh nghiệp, lập trình viên và AI Agent**.

* **Dành cho người dùng & doanh nghiệp —** [**Luat.app**](https://luat.app) (_Powered by DOS_): Cổng tra cứu văn bản quy phạm pháp luật Việt Nam (trung ương và 64 tỉnh/thành), Án lệ Tòa án nhân dân tối cao (TANDTC), hiệu lực tại từng thời điểm, so sánh điều khoản giữa hai mốc ngày và kiểm tra rủi ro MST/hóa đơn nhà cung cấp.
* **Dành cho lập trình viên & AI Agent —** [**api.dos.ai/v1/law**](https://luat.app/api-mcp) (_Gateway thống nhất của DOS_):
  * **REST API v1:** `https://api.dos.ai/v1/law` (OpenAPI 3.1.0 tại [`https://api.dos.ai/v1/law/openapi.json`](https://api.dos.ai/v1/law/openapi.json) — **31 thao tác trên 28 đường dẫn**).
  * **Remote MCP Server:** `https://api.dos.ai/mcp/law` (`MCP 2025-03-26` — **18 công cụ** có `inputSchema`/`outputSchema` chuẩn hóa).
  * **Xác thực thống nhất:** 1 tên miền gốc `api.dos.ai`, kết nối 1-chạm qua **`DOS.Me` OAuth 2.1** hoặc **1 API key `dos_sk_...`** cấp tại [`app.dos.ai`](https://app.dos.ai), cùng **Legal Watch Webhooks** ký bằng `HMAC-SHA256`.

> **Kiến trúc Closed Core + Open Ecosystem (`Apache-2.0`):** Toàn bộ 7 SDK không phụ thuộc ngoài, đặc tả công khai (OpenAPI, MCP, Canonical URI, `EvidencePack`), 10 Agent Skills, cấu hình AI Connector, mẫu No-Code/ERP/Bot và bộ tài liệu này được mở mã nguồn theo giấy phép `Apache-2.0` tại [`github.com/DOS/Luat`](https://github.com/DOS/Luat). Engine xử lý lõi, kho dữ liệu Gold xác thực và gateway thương mại vận hành riêng tư tại `DOS/DOS.AI`.

***

## Toàn cảnh Hệ sinh thái (`v0.20.0`)

| Nhóm năng lực                    | Quy mô hiện có                                                                                                                                                                                      | Tài liệu chi tiết                                                                    |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| **REST API v1 (OpenAPI 3.1.0)**  | **31 thao tác / 28 đường dẫn** (tra cứu, hiệu lực, diff, trích dẫn, tuân thủ, tác động quy định, Legal Watch, rủi ro MST/hóa đơn, Án lệ TANDTC, Biểu mẫu pháp lý)                                  | [REST API v1 & OpenAPI](he-sinh-thai-dos-legal/rest-api-v1.md)                       |
| **Remote MCP Server**            | **18 công cụ** (`MCP 2025-03-26`), hỗ trợ `DOS.Me` OAuth 2.1 & `Bearer dos_sk_...`                                                                                                                  | [Tài liệu 18 công cụ MCP](giao-thuc-mcp-and-tich-hop-ai-agent/mcp-tools.md)          |
| **SDK chính thức (Zero-Dep)**    | **7 ngôn ngữ:** TypeScript (`@dos.ai/law`), Python (`dos-law`), Go (`sdks/go`), PHP (`dos-ai/law`), C#/.NET (`Dos.Law`), Java 17+/Kotlin (`ai.dos:dos-law`), Rust (`dos-law`) + CLI `dos-law-check` | [7 SDK & CLI `dos-law-check`](he-sinh-thai-dos-legal/sdks.md)                        |
| **AI Connectors & Agent Skills** | **13+ AI Connectors** (Claude.ai, ChatGPT, Gemini, Claude Code Plugin, Cursor, Antigravity, VS Code...) + **10 Agent Skills** pháp lý Việt Nam                                                      | [AI Connectors & 10 Agent Skills](he-sinh-thai-dos-legal/ai-connectors-and-skills.md) |
| **Tự động hóa & CI/CD**          | **4 nền tảng No-Code** (n8n, Make.com, Zapier, Dify/Flowise), Google Sheets, Excel Office Scripts + **3 GitHub Actions tái sử dụng**                                                                | [Tự động hóa & GitHub Actions](he-sinh-thai-dos-legal/automation-workflows.md)       |
| **ERP, Chat Bot & IDE**          | **3 ERP Việt Nam** (MISA meInvoice, Bravo, Odoo `l10n_vn`), **5 Chat Bot** (Telegram, Zalo OA, Slack/Lark, Discord, MS Teams), 5 Enterprise Starters, **VS Code & Raycast**                         | [ERP Việt Nam, 5 Chat Bot & IDE](he-sinh-thai-dos-legal/erp-bots-ide.md)             |
| **Giám sát Production**          | **OpenTelemetry** (`dos.law.*`), ẩn PII/bí mật, SLO, PromQL & mẫu OTLP cho TS, Python, Go                                                                                                           | [OpenTelemetry & SLO](dac-ta-ky-thuat-and-van-hanh-production/observability.md)      |

***

## 1. Hướng dẫn sử dụng Luat.app (Dành cho người dùng & doanh nghiệp)

| Hướng dẫn                                                                                                               | Nội dung chính                                                                                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Tra cứu văn bản & Hiệu lực theo thời điểm](huong-dan-luat.app-nguoi-dung-and-doanh-nghiep/tra-cuu-va-hieu-luc.md)      | Tra cứu theo Điều/Khoản/Điểm, kiểm tra hiệu lực tại một ngày cụ thể (`as_of_date`), so sánh phiên bản và phân biệt rõ **Văn bản hợp nhất (VBHN)** với **văn bản sửa đổi đang thi hành** |
| [Tra cứu Án lệ TANDTC](huong-dan-luat.app-nguoi-dung-and-doanh-nghiep/an-le-tandtc.md)                                  | Tìm kiếm Án lệ chính thức từ `https://anle.toaan.gov.vn/`, đọc đúng trạng thái `active` / `superseded` / `revoked` và nắm vững nguyên tắc thứ bậc giữa Luật và Án lệ                    |
| [Tra cứu Biểu mẫu Pháp lý Chính thức](huong-dan-luat.app-nguoi-dung-and-doanh-nghiep/bieu-mau-phap-ly.md)               | Tìm kiếm và tải biểu mẫu chính thức từ `*.gov.vn` / `vbpl.vn` / `quochoi.vn`, kiểm tra `effectiveness_status` theo `as_of_date` và đối chiếu căn cứ luật (`legal_bases`)               |
| [Kiểm tra rủi ro Doanh nghiệp & Hóa đơn](huong-dan-luat.app-nguoi-dung-and-doanh-nghiep/rui-ro-doanh-nghiep-hoa-don.md) | Tra cứu MST doanh nghiệp/HKD, đánh giá rủi ro hóa đơn tại ngày xuất (`issued_before_notice`), đọc kết quả `HOLD` vs `PASS` và chuẩn bị hồ sơ giải trình thuế                            |
| [Kết nối AI 1-chạm (`DOS.Me` OAuth 2.1)](huong-dan-luat.app-nguoi-dung-and-doanh-nghiep/ket-noi-ai-mot-cham.md)         | Gắn `https://api.dos.ai/mcp/law` vào Claude.ai (Web/Mobile), ChatGPT Connector, Gemini, Claude Desktop, Cursor, Antigravity và VS Code trong vài phút                                   |

***

## 2. Dành cho Lập trình viên & Nhà tích hợp AI Agent

### Khởi đầu & Xác thực

* [Hướng dẫn bắt đầu nhanh (`quickstart.md`)](bat-dau-cho-lap-trinh-vien/quickstart.md) — Lấy API key tại [`app.dos.ai`](https://app.dos.ai), gọi thử `curl`, `@dos.ai/law`, `dos-law` và chẩn đoán với `dos-law-check doctor`.
* [Xác thực & Bảo mật Webhook (`authentication.md`)](bat-dau-cho-lap-trinh-vien/authentication.md) — `dos_sk_...`, `DOS.Me` OAuth 2.1, các gói dịch vụ, xử lý `402`/`429`/`503`, 13 mã lỗi chuẩn `LawErrorCode` và xác minh chữ ký webhook `HMAC-SHA256`.

### Trung tâm Hệ sinh thái (`ecosystem/`)

* [REST API v1 & OpenAPI 3.1.0](he-sinh-thai-dos-legal/rest-api-v1.md) — Toàn bộ 31 thao tác trên 28 đường dẫn, Postman/Insomnia/Bruno và cách nhúng OpenAPI trên GitBook.
* [7 SDK không phụ thuộc ngoài & CLI `dos-law-check`](he-sinh-thai-dos-legal/sdks.md) — TypeScript, Python, Go, PHP, .NET, Java/Kotlin, Rust và bộ kiểm thử chuẩn hóa 7 SDK.
* [AI Connectors & 10 Agent Skills](he-sinh-thai-dos-legal/ai-connectors-and-skills.md) — Claude.ai, ChatGPT, Gemini, 13 client cục bộ, Claude Code Plugin, AI Rules và 10 Agent Skills (gồm `vn-regulatory-impact`, `vn-precedent-research` & `vn-legal-templates`).
* [Tự động hóa No-Code, Bảng tính & 3 GitHub Actions](he-sinh-thai-dos-legal/automation-workflows.md) — n8n, Make.com, Zapier, Dify, Flowise, Google Sheets, Excel Office Scripts, `audit-citations`, `legal-watch-digest` và `vendor-risk-gate`.
* [ERP Việt Nam, 5 Chat Bot, Enterprise Starters & IDE](he-sinh-thai-dos-legal/erp-bots-ide.md) — MISA/Bravo/Odoo, 5 Chat Bot (Telegram/Zalo OA/Slack-Lark hỗ trợ `/anle`, `/mst`, `/hoadon`; Discord & Microsoft Teams), 5 khung backend và VS Code / Raycast.

### MCP, Tích hợp AI Framework & Chuẩn Kỹ thuật

* [Tài liệu 18 công cụ MCP (`mcp-tools.md`)](giao-thuc-mcp-and-tich-hop-ai-agent/mcp-tools.md) & [Official MCP Registry (`mcp-registry.md`)](giao-thuc-mcp-and-tich-hop-ai-agent/mcp-registry.md)
* [Tích hợp AI Framework (`integrations.md`)](giao-thuc-mcp-and-tich-hop-ai-agent/integrations/): [Claude Agent SDK](giao-thuc-mcp-and-tich-hop-ai-agent/integrations/integrations-claude-agent-sdk.md) · [CrewAI](giao-thuc-mcp-and-tich-hop-ai-agent/integrations/integrations-crewai.md) · [LlamaIndex](giao-thuc-mcp-and-tich-hop-ai-agent/integrations/integrations-llamaindex.md) · [Google ADK](giao-thuc-mcp-and-tich-hop-ai-agent/integrations/integrations-google-adk.md) · [PydanticAI](giao-thuc-mcp-and-tich-hop-ai-agent/integrations/integrations-pydantic-ai.md)
* [Canonical ELI/AKN URI (`canonical-uri.md`)](dac-ta-ky-thuat-and-van-hanh-production/canonical-uri.md) · [Đặc tả `EvidencePack` (`evidence-pack.md`)](dac-ta-ky-thuat-and-van-hanh-production/evidence-pack.md)
* [Pre-commit Hook kiểm toán trích dẫn (`pre-commit.md`)](dac-ta-ky-thuat-and-van-hanh-production/pre-commit.md) · [Giám sát Production & OpenTelemetry (`observability.md`)](dac-ta-ky-thuat-and-van-hanh-production/observability.md) · [Phát hành Đa Registry (`PUBLISHING.md`)](dac-ta-ky-thuat-and-van-hanh-production/publishing.md)

***

## Kiểm tra nhanh kết nối bằng 1 lệnh

```bash
# Chẩn đoán môi trường, kiểm tra OpenAPI /v1/law và MCP 2025-03-26 (không bao giờ in API key)
npx --package @dos.ai/law dos-law-check doctor

# Tự động cấu hình MCP cho IDE/CLI của bạn
npx --package @dos.ai/law dos-law-check init cursor
```

### Mã nguồn & Đặc tả trên GitHub (`DOS/Luat`)

* **Kho mã nguồn chính:** [github.com/DOS/Luat](https://github.com/DOS/Luat)
* **OpenAPI 3.1.0 Spec:** [docs/openapi-v1.yaml](https://github.com/DOS/Luat/blob/main/docs/openapi-v1.yaml)
* **MCP 18-Tool Manifest:** [mcp/tools.json](https://github.com/DOS/Luat/blob/main/mcp/tools.json)
* **JSON Schemas chuẩn:** [specs/](../../../specs)
* **Cổng Sandbox tương tác ngoại tuyến:** [dos.github.io/Luat](https://dos.github.io/Luat/)
