# Trung tâm Tài liệu Luat.app & DOS Legal (`docs.luat.app`)

> **Ngôn ngữ / Language:** Tiếng Việt (`docs.luat.app`) · [English Repository (`DOS/Luat`)](https://github.com/DOS/Luat/blob/main/README.md) · [Cổng Luat.app](https://luat.app) · [Cổng API & MCP](https://luat.app/api-mcp)

Chào mừng bạn đến với **Trung tâm Tài liệu chính thức của Luat.app & Hệ sinh thái mở DOS Legal (`DOS/Luat`)** — nền tảng hạ tầng trí tuệ pháp lý Việt Nam dành cho **người dùng cuối, kế toán – pháp chế, doanh nghiệp, lập trình viên và AI Agent**.

- **Dành cho người dùng & doanh nghiệp — [Luat.app](https://luat.app)** (*Powered by DOS*): Cổng tra cứu văn bản quy phạm pháp luật Việt Nam (trung ương và 64 tỉnh/thành), Án lệ Tòa án nhân dân tối cao (TANDTC), hiệu lực tại từng thời điểm, so sánh điều khoản giữa hai mốc ngày và kiểm tra rủi ro MST/hóa đơn nhà cung cấp.
- **Dành cho lập trình viên & AI Agent — [api.dos.ai/v1/law](https://luat.app/api-mcp)** (*Gateway thống nhất của DOS*):
  - **REST API v1:** `https://api.dos.ai/v1/law` (OpenAPI 3.1.0 tại [`https://api.dos.ai/v1/law/openapi.json`](https://api.dos.ai/v1/law/openapi.json) — **37 thao tác trên 34 đường dẫn**).
  - **Remote MCP Server:** `https://api.dos.ai/mcp/law` (`MCP 2025-03-26` — **22 công cụ** có `inputSchema`/`outputSchema` chuẩn hóa).
  - **Xác thực thống nhất:** 1 tên miền gốc `api.dos.ai`, kết nối 1-chạm qua **`DOS.Me` OAuth 2.1** hoặc **1 API key `dos_sk_...`** cấp tại [`app.dos.ai`](https://app.dos.ai), cùng **Legal Watch Webhooks** ký bằng `HMAC-SHA256`.

> **Kiến trúc Closed Core + Open Ecosystem (`Apache-2.0`):** Toàn bộ 8 SDK không phụ thuộc ngoài, đặc tả công khai (OpenAPI, MCP, Canonical URI, `EvidencePack`), 20 Agent Skills, cấu hình AI Connector, mẫu No-Code/ERP/Bot và bộ tài liệu này được mở mã nguồn theo giấy phép `Apache-2.0` tại [`github.com/DOS/Luat`](https://github.com/DOS/Luat). Engine xử lý lõi, kho dữ liệu Gold xác thực và gateway thương mại vận hành riêng tư tại `DOS/DOS.AI`.

---

## Toàn cảnh Hệ sinh thái (`v0.54.0`)

| Nhóm năng lực | Quy mô hiện có | Tài liệu chi tiết |
|---|---|---|
| **REST API v1 (OpenAPI 3.1.0)** | **37 thao tác / 34 đường dẫn** (tra cứu, hiệu lực, diff, trích dẫn, tuân thủ, tác động quy định, Legal Watch, rủi ro MST/hóa đơn, Án lệ TANDTC, Biểu mẫu pháp lý, Hợp đồng mẫu `.docx`, Mã HS/Biểu thuế FTA & Thủ tục hành chính TTHC) + **9 Bộ Kịch bản API Collection (36 yêu cầu)** cho Postman, Insomnia & Bruno | [REST API v1 & OpenAPI](./ecosystem/rest-api-v1.md) |
| **Remote MCP Server** | **22 công cụ** (`MCP 2025-03-26`), hỗ trợ `DOS.Me` OAuth 2.1 & `Bearer dos_sk_...` | [Tài liệu 22 công cụ MCP](./mcp-tools.md) |
| **SDK chính thức (Zero-Dep)** | **8 ngôn ngữ:** TypeScript (`@dos.ai/law`), Python (`dos-law`), Go (`sdks/go`), PHP (`dos-ai/law`), C#/.NET (`Dos.Law`), Java 17+/Kotlin (`ai.dos:dos-law`), Rust (`dos-law`), Ruby (`dos-law` gem) + CLI `dos-law-check` trên **7/7 SDK** | [8 SDK & CLI `dos-law-check`](./ecosystem/sdks.md) |
| **AI Connectors & Agent Skills** | **17 MCP Client cục bộ** (Claude, Cursor, Windsurf, Zed, Cline, JetBrains, Cherry Studio, Antigravity, DOSClaw, **OpenCode**, **Goose**, **Continue.dev**, **Amazon Q Developer**...) & AI Connectors (Claude.ai, ChatGPT, Gemini, **M365 Copilot Declarative Agent**, **Enterprise MCP Gateway Docker/K8s & Helm/Terraform Blueprint**, **Bộ Kiểm định 22 Công cụ `MCP 2025-03-26` (`examples/mcp-conformance-harness/`)**, **Bộ Đánh giá Trích dẫn Langfuse & Arize Phoenix (`examples/eval-langfuse-phoenix/`)**, **DOS Claw / OpenClaw Legal Assistant Blueprint**, **JetBrains IDEs MCP Kit**, Claude Code Plugin **11 lệnh slash** & AI Rules **4 chuyên ngành VN**) + **20 Agent Skills** pháp lý Việt Nam | [AI Connectors & 20 Agent Skills](./ecosystem/ai-connectors-and-skills.md) |
| **Tự động hóa & CI/CD** | **4 nền tảng No-Code** (**n8n, Dify, Make.com & Flowise đồng bộ 22 công cụ `MCP 2025-03-26` + REST v1** & Zapier), **Microsoft Power Automate Custom Connector**, **Đồng bộ Airtable, Lark Base, Confluence & Jira/Linear**, Google Sheets, Excel Office Scripts + **3 GitHub Actions tái sử dụng** + **Mẫu GitLab CI & Bitbucket Pipelines** + **Tự động Công bố Phát hành DOS Claw** | [Tự động hóa & GitHub Actions](./ecosystem/automation-workflows.md) |
| **Ứng dụng Web Full-Stack** | **5 Framework Web Full-Stack** (Next.js App Router, Nuxt 3/4 Nitro, SvelteKit 2, FastAPI, Django 5 — đủ 6 tuyến `/api/law/*`, `DOS_API_KEY` phía server, webhook HMAC + replay cache, `adapters/*.example`) | [5 Bộ khởi tạo Web Full-Stack](./ecosystem/web-starters.md) |
| **Di động & Edge Runtime** | **4 Nền tảng Di động & Edge** (React Native / Expo, Flutter / Dart 3, Cloudflare Workers, Deno Deploy — bảo mật Mobile BFF chặn khóa `dos_sk_` & Edge BFF/webhook thuần Web Crypto `crypto.subtle`) + **Zalo Mini App & Tuân thủ Người bán TMĐT Việt Nam (`examples/zalo-miniapp-compliance/`)** | [4 Bộ khởi tạo Di động & Edge](./ecosystem/mobile-and-edge.md) |
| **Hướng dẫn Tương tác & Cloud Sandbox** | **Trình hướng dẫn trên Cổng Tài liệu (5 kịch bản)** & **Công cụ Ngoại tuyến** (gồm **Sân chơi Tuân thủ Chuyên ngành Việt Nam `#vn-industry-compliance-playground`**, **Trình Khám phá Lịch Hạn Pháp định, Thuế & BHXH `.ics` `#statutory-deadline-explorer`**, **Trình mô phỏng So sánh Tác động Quy định `#regulatory-impact-playground`**, **Trình Khám phá TTHC DVCQG & Độ trễ Căn cứ Pháp lý `#545` `#tthc-drift-explorer`**, **Trình mô phỏng Rủi ro Hóa đơn điện tử & Ngưỡng 5 Triệu VNĐ `#einvoice-risk-playground`**, **Trình kiểm tra Độ tin cậy Trích dẫn AI Pháp lý `#citation-eval-playground`**, **Trình mô phỏng Thuế Hải quan HS/FTA `#hs-fta-calculator`**, **Trình trực quan hóa Dòng thời gian Song thời `#bitemporal-timeline-inspector`**, **Công cụ Lập kế hoạch 22-MCP Free vs Paid `#api-usage-estimator`**, **Bộ mô phỏng Webhook Legal Watch `#webhook-simulator`** & Playbook Hợp đồng), **4 mẫu StackBlitz/CodeSandbox 1-chạm** (`legal-search-ts`, `webhook-verifier-ts`, `mcp-agent-inspector` 22 công cụ, `templates-and-vbhn`) & **5 kịch bản Demo/Quay video Playwright** (gồm `05-hs-and-tthc` Biểu thuế HS & Độ trễ TTHC) | [Hướng dẫn Tương tác & Cloud Sandbox](./ecosystem/interactive-walkthroughs.md) |
| **ERP, Chat Bot, Trình duyệt & IDE** | **3 ERP Việt Nam** (MISA meInvoice, Bravo, Odoo `l10n_vn`) + **Cầu nối Hóa đơn điện tử & MST MISA AMIS/Fast Accounting/Base.vn (`examples/vn-accounting-einvoice-bridge/`)** + **SAP Business One & Oracle NetSuite**, **Kiểm tra Hải quan/HS/C/O 21 FTA (`examples/vn-customs-logistics-co-checker/`), Tuân thủ Nhân sự & BHXH 41/2024 (`examples/vn-hr-labor-bhxh-compliance/`), Kiểm toán Thư mục Google Drive/SharePoint (`examples/cloud-drive-legal-folder-auditor/`), Lịch Hạn Pháp định `.ics` (`examples/vn-statutory-deadline-calendar/`), Tuân thủ BĐS & Luật Đất đai `31/2024` (`examples/vn-real-estate-land-law-compliance/`), FinTech, Thanh toán `52/2024` & AML `14/2022` (`examples/vn-fintech-aml-payments-compliance/`), Y tế, Mỹ phẩm & TBYT DVCQG (`examples/vn-healthcare-cosmetics-dvcqg-compliance/`) & Thuế Sàn TMĐT (`252/2026`, `122/2025`/`248/2026` từ `2026-07-01`; `117/2025` trước đó) (`examples/vn-ecommerce-platform-tax-compliance/`)**, **5 Chat Bot** (Telegram, Zalo OA, Slack/Lark, Discord, MS Teams — đủ `/bieumau` & `/hopdong`), 6 Enterprise Starters (gồm **Ruby on Rails / Rack**), **Word Add-in, Outlook & M365 Email Compliance Add-in (`examples/outlook-addin/`), Google Docs Add-on, Gmail Workspace Add-on, CLI Redline Hợp đồng Độc lập, Đồng bộ Notion, Airtable, Lark Base, Confluence & Jira/Linear, Kho nghiên cứu Obsidian, Power Automate & M365 Copilot, Enterprise MCP Gateway Docker/K8s & Helm/Terraform Blueprint, DOS Claw Agent Kit**, **Chrome/Edge MV3 Extension (đồng bộ 22 công cụ, TTHC `#545`/HS & bộ quét 4 chuyên ngành VN)**, **VS Code & Raycast (VS Code/Cursor 22 công cụ MCP & chẩn đoán 4 chuyên ngành VN)**, **JetBrains IDEs MCP Kit**, Google Sheets & Excel Office Scripts (đồng bộ HS/FTA & TTHC) | [ERP Việt Nam, 5 Chat Bot & IDE](./ecosystem/erp-bots-ide.md) |
| **Giám sát Production** | **OpenTelemetry** (`dos.law.*` cho đủ **37 REST / 22 MCP**), ẩn PII/bí mật, SLO, PromQL & mẫu OTLP cho TS, Python, Go + **Gói Giám sát Grafana, Datadog & OTel GenAI MCP Gateway (`examples/otel-grafana-datadog-dashboards/`)** + **Bộ Đánh giá Trích dẫn Langfuse & Arize Phoenix (`examples/eval-langfuse-phoenix/`)** | [OpenTelemetry & SLO](./observability.md) |
| **Kiểm thử Hợp đồng & Trôi Schema** | **3 bộ kiểm toán tự động** (Ma trận Smoke Prod/Beta, Bộ phát hiện Trôi Schema 3 chế độ, Kiểm toán Ma trận 7 SDK & 7 CLI) + **Bộ Kiểm định 22 Công cụ MCP (`examples/mcp-conformance-harness/`)** + **2 Workflow GitHub Actions gia cố bảo mật** | [Kiểm thử Hợp đồng & Trôi Schema](./contract-testing.md) |

---

## 1. Hướng dẫn sử dụng Luat.app (Dành cho người dùng & doanh nghiệp)

| Hướng dẫn | Nội dung chính |
|---|---|
| [Tra cứu văn bản & Hiệu lực theo thời điểm](./luat-app/tra-cuu-va-hieu-luc.md) | Tra cứu theo Điều/Khoản/Điểm, kiểm tra hiệu lực tại một ngày cụ thể (`as_of_date`), so sánh phiên bản và phân biệt rõ **Văn bản hợp nhất (VBHN)** với **văn bản sửa đổi đang thi hành** |
| [Tra cứu Án lệ TANDTC](./luat-app/an-le-tandtc.md) | Tìm kiếm Án lệ chính thức từ `https://anle.toaan.gov.vn/`, đọc đúng trạng thái `active` / `superseded` / `revoked` và nắm vững nguyên tắc thứ bậc giữa Luật và Án lệ |
| [Tra cứu Biểu mẫu Pháp lý Chính thức](./luat-app/bieu-mau-phap-ly.md) | Tìm kiếm và tải biểu mẫu chính thức từ `*.gov.vn` / `vbpl.vn` / `quochoi.vn`, kiểm tra `effectiveness_status` theo `as_of_date` và đối chiếu căn cứ luật (`legal_bases`) |
| [Kiểm tra rủi ro Doanh nghiệp & Hóa đơn](./luat-app/rui-ro-doanh-nghiep-hoa-don.md) | Tra cứu MST doanh nghiệp/HKD, đánh giá rủi ro hóa đơn tại ngày xuất (`issued_before_notice`), đọc kết quả `HOLD` vs `PASS` và chuẩn bị hồ sơ giải trình thuế |
| [Kết nối AI 1-chạm (`DOS.Me` OAuth 2.1)](./luat-app/ket-noi-ai-mot-cham.md) | Gắn `https://api.dos.ai/mcp/law` vào Claude.ai (Web/Mobile), ChatGPT Connector, Gemini, Claude Desktop, Cursor, Antigravity và VS Code trong vài phút |

---

## 2. Dành cho Lập trình viên & Nhà tích hợp AI Agent

### Khởi đầu & Xác thực
- [Hướng dẫn bắt đầu nhanh (`quickstart.md`)](./quickstart.md) — Lấy API key tại [`app.dos.ai`](https://app.dos.ai), gọi thử `curl`, `@dos.ai/law`, `dos-law` và chẩn đoán với `dos-law-check doctor`.
- [Xác thực & Bảo mật Webhook (`authentication.md`)](./authentication.md) — `dos_sk_...`, `DOS.Me` OAuth 2.1, các gói dịch vụ, xử lý `402`/`429`/`503`, 13 mã lỗi chuẩn `LawErrorCode` và xác minh chữ ký webhook `HMAC-SHA256`.

### Trung tâm Hệ sinh thái (`ecosystem/`)
- [REST API v1 & OpenAPI 3.1.0](./ecosystem/rest-api-v1.md) — Toàn bộ 37 thao tác trên 34 đường dẫn, Postman/Insomnia/Bruno (9 bộ kịch bản / 36 yêu cầu) và cách nhúng OpenAPI trên GitBook.
- [8 SDK không phụ thuộc ngoài & CLI `dos-law-check`](./ecosystem/sdks.md) — TypeScript, Python, Go, PHP, .NET, Java/Kotlin, Rust, Ruby (`dos-law` gem) và bộ kiểm thử chuẩn hóa 8 SDK.
- [AI Connectors & 20 Agent Skills](./ecosystem/ai-connectors-and-skills.md) — Claude.ai, ChatGPT, Gemini, 17 client cục bộ (gồm OpenCode, Goose, Continue.dev & Amazon Q Developer), Claude Code Plugin (**11 lệnh slash**), AI Rules (4 chuyên ngành VN) và **20 Agent Skills** (gồm `vn-real-estate-land-31-2024`, `vn-fintech-aml-52-2024`, `vn-healthcare-cosmetics-dvcqg` & `vn-ecommerce-tax-117-2025`).
- [Tự động hóa No-Code, Bảng tính & 3 GitHub Actions](./ecosystem/automation-workflows.md) — n8n, Make.com, Zapier, Dify, Flowise, Google Sheets, Excel Office Scripts, `audit-citations`, `legal-watch-digest` và `vendor-risk-gate`.
- [5 Bộ khởi tạo Web Full-Stack (Next.js, Nuxt, SvelteKit, FastAPI, Django)](./ecosystem/web-starters.md) — 6 tuyến máy chủ chuẩn `/api/law/*`, `DOS_API_KEY` chỉ phía server, webhook HMAC-SHA256 + replay cache, cảnh báo `degraded` `Cache-Control: no-store`, tách biệt VBHN và tệp `adapters/*.example`.
- [4 Bộ khởi tạo Di động & Edge (React Native/Expo, Flutter, Cloudflare Workers, Deno Deploy)](./ecosystem/mobile-and-edge.md) — Quy tắc bảo mật Mobile BFF chặn `dos_sk_`, lọc `anle.toaan.gov.vn`, cache bỏ qua `degraded`/`no-store`, và Edge BFF + webhook Web Crypto `crypto.subtle` (0 import `node:*`).
- [Hướng dẫn Tương tác, Cloud Sandbox & Kịch bản Demo Playwright](./ecosystem/interactive-walkthroughs.md) — 5 kịch bản hướng dẫn tương tác trên Docs Portal, 4 mẫu StackBlitz/CodeSandbox 1-chạm và 5 kịch bản demo/quay video Playwright (gồm HS/FTA & TTHC) chạy xác định ngoại tuyến.
- [ERP Việt Nam, 5 Chat Bot, 6 Enterprise Starters & IDE](./ecosystem/erp-bots-ide.md) — MISA/Bravo/Odoo, 5 Chat Bot (Telegram, Zalo OA, Slack/Lark, Discord & Microsoft Teams đều hỗ trợ `/bieumau` & `/hopdong` `.docx`), 6 khung backend (gồm Ruby on Rails / Rack), **Chrome/Edge MV3 Extension** và VS Code / Raycast.

### MCP, Tích hợp AI Framework & Chuẩn Kỹ thuật
- [Tài liệu 22 công cụ MCP (`mcp-tools.md`)](./mcp-tools.md) & [Official MCP Registry (`mcp-registry.md`)](./mcp-registry.md)
- [Tích hợp AI Framework (`integrations.md`)](./integrations.md): [Vercel AI SDK v6+](./integrations-vercel-ai-sdk.md) · [LangGraph](./integrations-langgraph.md) · [AutoGen v0.4+](./integrations-autogen.md) · [Haystack 2.x](./integrations-haystack.md) · [Claude Agent SDK](./integrations-claude-agent-sdk.md) · [CrewAI](./integrations-crewai.md) · [LlamaIndex](./integrations-llamaindex.md) · [Google ADK](./integrations-google-adk.md) · [PydanticAI](./integrations-pydantic-ai.md)
- [Canonical ELI/AKN URI (`canonical-uri.md`)](./canonical-uri.md) · [Đặc tả `EvidencePack` (`evidence-pack.md`)](./evidence-pack.md)
- [Pre-commit Hook kiểm toán trích dẫn (`pre-commit.md`)](./pre-commit.md) · [Giám sát Production & OpenTelemetry (`observability.md`)](./observability.md) · [Kiểm thử Hợp đồng & Trôi Schema (`contract-testing.md`)](./contract-testing.md) · [Phát hành Đa Registry (`PUBLISHING.md`)](./PUBLISHING.md)

---

## Kiểm tra nhanh kết nối bằng 1 lệnh

```bash
# Chẩn đoán môi trường, kiểm tra OpenAPI /v1/law và MCP 2025-03-26 (không bao giờ in API key)
npx --package @dos.ai/law dos-law-check doctor

# Tự động cấu hình MCP cho IDE/CLI của bạn
npx --package @dos.ai/law dos-law-check init cursor
```

### Mã nguồn & Đặc tả trên GitHub (`DOS/Luat`)
- **Kho mã nguồn chính:** [github.com/DOS/Luat](https://github.com/DOS/Luat)
- **OpenAPI 3.1.0 Spec:** [docs/openapi-v1.yaml](https://github.com/DOS/Luat/blob/main/docs/openapi-v1.yaml)
- **MCP 22-Tool Manifest:** [mcp/tools.json](https://github.com/DOS/Luat/blob/main/mcp/tools.json)
- **JSON Schemas chuẩn:** [specs/](https://github.com/DOS/Luat/tree/main/specs)
- **Cổng Sandbox tương tác ngoại tuyến:** [dos.github.io/Luat](https://dos.github.io/Luat/)
