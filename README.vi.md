# DOS Legal Open Ecosystem (`DOS/Luat`)

[![npm @dos.ai/law](https://img.shields.io/npm/v/@dos.ai/law?logo=npm&label=npm%20%40dos.ai%2Flaw&color=0AA06E)](https://www.npmjs.com/package/@dos.ai/law)
[![PyPI dos-law](https://img.shields.io/pypi/v/dos-law?logo=pypi&logoColor=white&label=PyPI%20dos-law&color=0AA06E)](https://pypi.org/project/dos-law/)
[![Release v0.56.0](https://img.shields.io/github/v/release/DOS/Luat?label=Release&color=0AA06E)](https://github.com/DOS/Luat/releases/tag/v0.56.0)
[![CI](https://github.com/DOS/Luat/actions/workflows/ci.yml/badge.svg)](https://github.com/DOS/Luat/actions/workflows/ci.yml)
[![MCP Protocol](https://img.shields.io/badge/MCP-2025--03--26-0AA06E.svg)](./mcp/README.md)
[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](./LICENSE)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md) · [Trung tâm tài liệu Tiếng Việt (`docs/vi/`)](./docs/vi/README.md) · [Lộ trình (`ROADMAP.vi.md`)](./ROADMAP.vi.md) ([English](./ROADMAP.md)) · [Changelog](./CHANGELOG.md)

**Hạ tầng Trí tuệ Pháp lý Việt Nam theo mô hình Lõi Đóng — Hệ sinh thái Mở (Closed Core, Open Ecosystem) cho Con người & AI Agents.**

- **Dành cho người dùng — [Luat.app](https://luat.app)** (*Powered by DOS*): Cổng tra cứu văn bản quy phạm pháp luật Việt Nam miễn phí với cấu trúc điều khoản rõ ràng, dòng thời gian sửa đổi/bãi bỏ, so sánh phiên bản, liên kết nguồn chính thức và phản hồi thực tiễn.
- **Dành cho lập trình viên & AI Agents — [api.dos.ai/v1/law](https://luat.app/api-mcp)** (*Gateway thống nhất của DOS*): REST API theo phiên bản (`https://api.dos.ai/v1/law`, OpenAPI v1, 37 thao tác), máy chủ Streamable HTTP MCP (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`, 22 công cụ có cấu trúc) và webhook Legal Watch & Business Risk ký bằng `HMAC-SHA256` — **1 tên miền gốc thống nhất (`api.dos.ai`) + 1 API key `dos_sk_...` hoặc đăng nhập 1-click `DOS.Me` OAuth 2.1**.

> **Trạng thái đồng bộ đặc tả:** Các đặc tả công khai, 37 tuyến REST OpenAPI v1 (34 đường dẫn), `inputSchema`/`outputSchema` + quy trình handshake của 22 công cụ `MCP 2025-03-26`, schema webhook 4 nhánh, 8 SDK không phụ thuộc ngoài & **7/7 CLI `dos-law-check` (6/6 lệnh con gồm `procedures`)** — TypeScript, Python, Go, PHP, .NET, Java/Kotlin, Rust và Ruby (`dos-law` gem, `v0.56.0`, [Hướng dẫn phát hành đa Registry](./docs/vi/PUBLISHING.md)) — **Google Docs Apps Script Add-on (`examples/google-docs-addon/`), Gmail Workspace Add-on (`examples/gmail-addon/`), Microsoft Outlook & M365 Email Compliance Add-in (`examples/outlook-addin/`), CLI Redline Hợp đồng & Playbook Pháp chế Độc lập (`examples/contract-redline-cli/`) & Playbook Pháp chế Doanh nghiệp trên Microsoft Word Add-in (`examples/word-addin/`)**, **Cầu nối Hóa đơn điện tử & MST MISA AMIS/Fast Accounting/Base.vn (`examples/vn-accounting-einvoice-bridge/`)**, **Bộ Kiểm tra Hải quan, Logistics Mã HS & C/O 21 FTA Theo Lô (`examples/vn-customs-logistics-co-checker/`), Tuân thủ Nhân sự, Hợp đồng Lao động & BHXH `41/2024/QH15` (`examples/vn-hr-labor-bhxh-compliance/`), Kiểm toán Thư mục Pháp lý Google Drive/SharePoint (`examples/cloud-drive-legal-folder-auditor/`), Bộ Sinh Lịch Hạn Pháp định, Thuế & BHXH `.ics` (`examples/vn-statutory-deadline-calendar/`), Tuân thủ BĐS & Luật Đất đai `31/2024/QH15` (`examples/vn-real-estate-land-law-compliance/`), Tuân thủ FinTech, Thanh toán `52/2024/NĐ-CP` & AML `14/2022/QH15` (`examples/vn-fintech-aml-payments-compliance/`), Tuân thủ Y tế, Mỹ phẩm, TPBVSK & TBYT DVCQG (`examples/vn-healthcare-cosmetics-dvcqg-compliance/`) & Tuân thủ Thuế Sàn TMĐT (`252/2026/NĐ-CP`, `122/2025/QH15` & `248/2026/NĐ-CP` từ `2026-07-01`; `117/2025/NĐ-CP` trước đó) (`examples/vn-ecommerce-platform-tax-compliance/`)**, **Zalo Mini App & Tuân thủ Người bán TMĐT Việt Nam (`examples/zalo-miniapp-compliance/`)**, **Workflow n8n, Dify, Make.com & Flowise 37 REST / 22 MCP (`workflows/n8n/mcp-22tools/`, `workflows/dify/`, `workflows/make/`, `workflows/flowise/`)**, **17 MCP Client cục bộ & Đồng bộ `init` TS/Python (gồm OpenCode, Goose, Continue.dev & Amazon Q Developer)**, **Bộ quy tắc IDE AI Rules (22 công cụ MCP + rào chắn HS/TTHC/VBHN)**, **ChatGPT Custom GPT 14 Thao tác & Gemini Function Calling / Vertex AI**, **Chế độ Kiểm toán Trích dẫn TTHC & HS tùy chọn (`actions/audit-citations/` & `pre-commit`)**, **9 Bộ khởi tạo AI Agent Framework (22 công cụ MCP)**, **6 Bộ khởi tạo Enterprise Backend (Java Spring Boot, ASP.NET Core, PHP Laravel, Go Gin, Rust Axum, Ruby on Rails/Rack — bộ bảo vệ HS/FTA & độ trễ TTHC)**, **3 Bộ khởi tạo OpenTelemetry + Gói Giám sát Grafana/Datadog OTel GenAI MCP Gateway (`examples/otel-grafana-datadog-dashboards/`) + Hướng dẫn SLO Song ngữ (37 REST / 22 MCP)**, **GitHub Action `legal-watch-digest` (kiểm toán độ trễ TTHC `procedure-codes`)**, **Đồng bộ 100% HS/FTA & TTHC trên 5 Web Starters, 4 Mobile/Edge Starters, Google Sheets & Excel Office Scripts, 4 Cầu nối ERP & Kế toán (MISA/Fast/Base.vn, Bravo, Odoo, SAP/NetSuite), 4 Cloud Sandboxes & 5 Kịch bản Playwright/Docs Portal**, **20 Agent Skills**, **5 Chat Bot (`/hs`, `/thutuc`)**, **4 Extension & Bộ công cụ IDE (VS Code/Cursor 22 công cụ MCP & chẩn đoán 4 chuyên ngành VN, JetBrains, Raycast, Chrome/Edge MV3 đồng bộ 22 công cụ & bộ quét 4 chuyên ngành VN)**, **9 Bộ Kịch bản API Collection (36 yêu cầu) + Sheets/Excel (HS/FTA + TTHC) + 4 Bộ Workflow No-Code**, **Docs Portal HS/FTA, Trình mô phỏng Thuế Hải quan HS/FTA (`#hs-fta-calculator`), Trình kiểm tra Độ tin cậy Trích dẫn AI Pháp lý (`#citation-eval-playground`), Trình mô phỏng Rủi ro Hóa đơn điện tử & Ngưỡng 5 Triệu VNĐ (`#einvoice-risk-playground`), Trình Khám phá TTHC DVCQG & Độ trễ Căn cứ Pháp lý `#545` (`#tthc-drift-explorer`), Trình mô phỏng So sánh Tác động Quy định (`#regulatory-impact-playground`), Trình Khám phá Lịch Hạn Pháp định, Thuế & BHXH `.ics` (`#statutory-deadline-explorer`), Sân chơi Tuân thủ Chuyên ngành Việt Nam (`#vn-industry-compliance-playground`), TTHC, Corporate Playbook, Bitemporal Timeline, Công cụ Lập kế hoạch 22-MCP Free vs Paid & Bộ mô phỏng Webhook Legal Watch Ngoại tuyến (`#hs-fta-inspector`, `#hs-fta-calculator`, `#citation-eval-playground`, `#einvoice-risk-playground`, `#tthc-drift-explorer`, `#regulatory-impact-playground`, `#statutory-deadline-explorer`, `#vn-industry-compliance-playground`, `#tthc-inspector`, `#contract-playbook-inspector`, `#bitemporal-timeline-inspector`, `#api-usage-estimator`, `#webhook-simulator`, `#interactive-walkthroughs`)**, **Bộ Đánh giá Trích dẫn Pháp lý Langfuse & Arize Phoenix (`examples/eval-langfuse-phoenix/`) & Bộ Kiểm định 22 Công cụ `MCP 2025-03-26` + Rào chắn AI Agent đã gia cố (`examples/mcp-conformance-harness/`)**, **Đồng bộ Pháp lý Notion (`examples/notion-legal-sync/`), Airtable (`examples/airtable-legal-register/`), Lark Base (`examples/lark-base-legal-sync/`), Confluence (`examples/confluence-legal-sync/`) & Jira/Linear (`examples/jira-linear-legal-sync/`), Kiểm toán Vault Obsidian (`examples/obsidian-legal-vault/`), Power Automate & M365 Copilot Declarative Agent (`examples/power-automate-copilot/`), Enterprise MCP Gateway Docker/K8s (`examples/mcp-proxy-docker/`) & Helm/Terraform Production Blueprint (`examples/mcp-proxy-helm-terraform/`), Mẫu Cổng Tuân thủ GitLab CI & Bitbucket Pipelines (`workflows/gitlab-ci/`, `workflows/bitbucket-pipelines/`), Bộ Blueprint DOS Claw / OpenClaw & Phát tin Đa kênh (`examples/dosclaw-luat-agent-kit/`), Bộ công cụ JetBrains IDEs MCP (`examples/jetbrains-mcp-kit/`) & Tự động Công bố Phát hành DOS Claw (`scripts/announce-dosclaw-release.mjs`)**, **Đồng bộ 22 MCP cho Gemini/OpenAI/Claude + 11 Lệnh Slash Claude Code (`/luat-search`, `/luat-verify`, `/luat-audit`, `/luat-check`, `/luat-hs`, `/luat-thutuc`, `/luat-contract`, `/luat-bds`, `/luat-fintech`, `/luat-yte`, `/luat-tmdt`)**, **Cổng Rủi ro Nhà cung cấp HS/FTA & Giấy phép con TTHC**, và schema Báo cáo Benchmark công khai (`1.0.0`) được **đồng bộ 100%** với `packages/luat-contracts`, `packages/luat-eval` và `apps/luat-api`.

> **Gateway thống nhất & Người dùng ChatGPT / Claude trên web & di động:** Toàn bộ REST API (`https://api.dos.ai/v1/law`, Beta: `https://beta-api.dos.ai/v1/law`), Remote MCP (`https://api.dos.ai/mcp/law`, Beta: `https://beta-api.dos.ai/mcp/law`) và OpenAPI (`GET https://api.dos.ai/v1/law/openapi.json`) dùng chung **1 tên miền gốc `api.dos.ai` + 1 API key `dos_sk_...`** (xem **[luat.app/api-mcp](https://luat.app/api-mcp)** và [`app.dos.ai`](https://app.dos.ai)). Người dùng **Claude.ai Web/Mobile** và **ChatGPT Connector** kết nối trực tiếp tới `https://api.dos.ai/mcp/law` mà **không cần** clone GitHub hay chạy mã nguồn cục bộ; đăng nhập 1-click **DOS.Me OAuth** được vận hành phía server bởi `api.dos.ai`. Repository `DOS/Luat` này lưu trữ cấu hình CLI/IDE cục bộ, tệp OpenAPI cho Custom GPT Action và các SDK/tài liệu công khai.
>
> **Trạng thái khả dụng hiện tại (Production & Beta):** Các endpoint Production `https://api.dos.ai/v1/law` (`200 OK` tại `/openapi.json`) và `https://api.dos.ai/mcp/law` (cổng xác thực `dos_sk_*` trực tiếp) đã **LIVE** song song với Beta (`https://beta-api.dos.ai/v1/law` và `https://beta-api.dos.ai/mcp/law`). Hai tuyến REST `GET /v1/law/procedures` và `GET /v1/law/procedures/{codeOrSlug}` đã được merge vào `dev` (`DOS/DOS.AI#12634`, `2e4d1554`, Refs `DOS/DOS.AI#12627`) và đang chờ đợt phát hành Production của `line:api-gateway` (`DOS/Luat#714`). Đăng nhập `DOS.Me` Remote MCP OAuth 2.1 được mở riêng qua biến Gateway `LAW_MCP_OAUTH_ENABLED`. Kiểm thử smoke hợp đồng trực tiếp theo lịch trong [`.github/workflows/contract-smoke.yml`](./.github/workflows/contract-smoke.yml) sẽ kích hoạt qua `ENABLE_LIVE_CONTRACT_SMOKE=true` khi `/v1/law/openapi.json` trên Production xuất đủ cả 27 tuyến và `DOS_SMOKE_API_KEY` được cấu hình (test smoke ngoại tuyến luôn chạy hằng ngày và chế độ chạy thủ công `workflow_dispatch` luôn bật).

---

## Ranh giới kiến trúc: Closed Core + Open Ecosystem

`DOS/Luat` (`Apache-2.0`) là **repository Open Ecosystem mỏng công khai**. Toàn bộ engine xử lý lõi độc quyền, quy trình dữ liệu Gold đã kiểm chứng, ứng dụng web `luat.app` và gateway thương mại `api.dos.ai` đều vận hành riêng tư trong `DOS/DOS.AI`.

| Thành phần | Vị trí | Giấy phép |
|---|---|---|
| 8 SDK không phụ thuộc ngoài: TypeScript (`@dos.ai/law`), Python (`dos-law`), Go (`sdks/go`), PHP (`sdks/php`), .NET (`sdks/dotnet`), Java/Kotlin (`sdks/java`), Rust (`sdks/rust`) & Ruby (`sdks/ruby`, gem `dos-law`) (REST, MCP, retries, AI tool adapters, CLI `dos-law-check`) + [`actions/audit-citations/`](./actions/audit-citations/README.vi.md) & [`pre-commit`](./docs/vi/pre-commit.md) | `DOS/Luat` (`sdks/`, `actions/`, `.pre-commit-hooks.yaml`) | `Apache-2.0` |
| Manifest MCP Registry (`server.json`, [hướng dẫn](./docs/vi/mcp-registry.md)), Thư mục Glama/Smithery/PulseMCP (`glama.json`, `smithery.yaml`, `connectors/directories/`), OpenAI Apps & Gemini Extensions (`connectors/{openai-apps,gemini-extensions}/`), Agent Skills (`skills/`), cấu hình MCP CLI/IDE (`mcp/`, `connectors/`) & Workflow No-Code (`workflows/`) | `DOS/Luat` (`server.json`, `glama.json`, `smithery.yaml`, `skills/`, `mcp/`, `connectors/`, `workflows/`) | `Apache-2.0` |
| Tài liệu công khai OpenAPI v1 (37 tuyến), 22 công cụ MCP & tài liệu chuẩn LLM (`llms.txt`) | `DOS/Luat` (`docs/`, `site/`) | `Apache-2.0` |
| Đặc tả Canonical ELI/AKN URI, `EvidencePack`, Legal Ontology, Webhook & Benchmark Report | `DOS/Luat` (`specs/`) | `Apache-2.0` |
| Phương pháp luận & Bảng xếp hạng Vietnamese Legal AI Benchmark công khai | `DOS/Luat` (`benchmarks/`) | `Apache-2.0` |
| Pipeline kho văn bản pháp luật, Bitemporal Graph, Hybrid GraphRAG, Legal Wiki, Compliance Rules, `luat.app`, Gateway `api.dos.ai` | `DOS/DOS.AI` (Private) | Độc quyền (Proprietary) |

---

## Cấu trúc thư mục

```text
.
├── .pre-commit-hooks.yaml # Bộ hook pre-commit kiểm toán trích dẫn cục bộ (docs/vi/pre-commit.md)
├── actions/               # Các GitHub Action tái sử dụng (audit-citations, legal-watch-digest, vendor-risk-gate)
├── server.json            # Manifest cho Official MCP Registry (ai.dos/law — docs/vi/mcp-registry.md)
├── glama.json             # Manifest xác nhận quyền sở hữu trên thư mục Glama MCP
├── smithery.yaml          # Cấu hình cầu nối stdio cho thư mục Smithery MCP
├── skills/                # 20 Agent Skills Pháp lý Việt Nam mở (npx skills add DOS/Luat)
├── workflows/             # Mẫu tự động hóa pháp lý cho n8n, Make.com, Zapier, GitHub Actions, GitLab CI, Bitbucket Pipelines, Dify & Flowise
├── collections/           # Bộ sưu tập API cho Postman, Insomnia & Bruno + 9 bộ kịch bản thực tế (36 yêu cầu) đồng bộ OpenAPI v1
├── connectors/            # Playbook Glama/Smithery/PulseMCP, OpenAI Apps/Responses MCP, Gemini CLI Extension & Vertex AI, Plugin Claude Code, AI rules, OAuth 2.1 & Custom GPT Action
├── docs/                  # Bắt đầu nhanh, xác thực & gói cước, 22 công cụ MCP, 37 tuyến OpenAPI v1, AI Agent, pre-commit, OpenTelemetry/SLO & MCP Registry (docs/vi/)
├── examples/              # Ví dụ TS/Python, 5 Bộ khởi tạo Web Full-Stack (Next.js/Nuxt/SvelteKit/FastAPI/Django), 4 Bộ khởi tạo Di động & Edge (React Native/Flutter/Cloudflare Workers/Deno Deploy) + Zalo Mini App TMĐT, 4 Mẫu Cloud Sandbox (StackBlitz/CodeSandbox), 5 Kịch bản Demo Playwright, Bộ Đánh giá Trích dẫn Langfuse/Phoenix, Bộ Kiểm định 22 Công cụ MCP & Gói Giám sát Grafana/Datadog OTel GenAI MCP Gateway, Kiểm tra Hải quan/HS/C/O 21 FTA, Tuân thủ Nhân sự/BHXH 41/2024, Kiểm toán Thư mục Google Drive/SharePoint, Lịch Hạn Pháp định `.ics`, Tuân thủ BĐS `31/2024`, FinTech/AML `14/2022` & `52/2024`, Y tế/Mỹ phẩm DVCQG & Thuế Sàn TMĐT (`252/2026`, `122/2025`/`248/2026` từ `2026-07-01`; `117/2025` trước đó), Microsoft Word Add-in, Outlook & M365 Add-in, Google Docs Add-on, Gmail Workspace Add-on & CLI Redline Hợp đồng Độc lập + Playbook Pháp chế Doanh nghiệp, Notion/Airtable/Lark Base/Confluence/Jira-Linear/Obsidian/Power Automate & M365 Copilot/MCP Gateway Docker & Helm-Terraform/DOS Claw Agent Kit, 5 Enterprise Starters, Cầu nối ERP & Kế toán Việt Nam/Doanh nghiệp (MISA/Fast/Base.vn, Bravo, Odoo, SAP/NetSuite), VS Code/JetBrains/Raycast/Browser Ext, 3 mẫu OTel, Sheets/Excel (HS/FTA + TTHC) & 5 Bot pháp lý
├── specs/                 # Ngữ pháp Canonical URI, JSON Schema cho EvidencePack, Webhook & Benchmark, Legal Ontology
├── mcp/                   # Manifest 22 công cụ MCP 2025-03-26 + 17 cấu hình cục bộ (Claude, Gemini CLI, Codex, VS Code, Cursor, Windsurf, Zed, Cline, JetBrains, Cherry Studio, Antigravity, DOSClaw, OpenCode, Goose, Continue.dev, Amazon Q)
├── sdks/
│   ├── typescript/        # @dos.ai/law (REST + MCP + kiểm tra webhook HMAC không phụ thuộc ngoài, Node 20+)
│   ├── python/            # dos-law (REST + MCP + kiểm tra webhook HMAC không phụ thuộc ngoài, Python 3.11+)
│   ├── go/                # github.com/DOS/Luat/sdks/go (Go 1.22+ không phụ thuộc ngoài: REST + MCP + URI + HMAC)
│   ├── php/               # dos-ai/law (PHP 8.2+ không phụ thuộc ngoài: REST + MCP + URI + HMAC)
│   ├── dotnet/            # Dos.Law (C# / .NET 8+ không phụ thuộc ngoài: REST + MCP + URI + HMAC)
│   ├── java/              # ai.dos:dos-law (Java 17+ / Kotlin không phụ thuộc ngoài: REST + MCP + URI + TaxCode + HMAC)
│   ├── rust/              # dos-law (Rust 1.75+ stdlib không phụ thuộc ngoài: REST + MCP + URI + TaxCode + HMAC)
│   └── ruby/              # dos-law gem (Ruby 3.2+ stdlib không phụ thuộc ngoài: REST + MCP + URI + VBHN + TaxCode + HMAC)
├── tests/                 # Bộ test conformance, smoke ngoại tuyến, Sandbox Explorer, MCP Registry, kịch bản, pre-commit, Excel/Make/Flowise, plugin/AI rules & tích hợp AI
├── benchmarks/            # Phương pháp luận & bảng điểm Vietnamese Legal AI Benchmark 8 trục
├── site/                  # Cổng tài liệu song ngữ (VI/EN), Sandbox Explorer API & MCP ngoại tuyến, llms.txt & llms-full.txt
└── scripts/               # Trình kiểm tra đặc tả, tương thích chéo 8-SDK (TS + Python + Go + PHP + .NET + Java + Rust + Ruby), smoke, docs portal & ranh giới repo
```

---

## Bắt đầu nhanh (Quickstart)

Xem toàn bộ mục lục tài liệu Tiếng Việt tại [`docs/vi/README.md`](./docs/vi/README.md) (gồm [`docs/vi/quickstart.md`](./docs/vi/quickstart.md), [`docs/vi/authentication.md`](./docs/vi/authentication.md), [`docs/vi/mcp-tools.md`](./docs/vi/mcp-tools.md), [`docs/vi/integrations.md`](./docs/vi/integrations.md), **Vercel AI SDK v6+** [`docs/vi/integrations-vercel-ai-sdk.md`](./docs/vi/integrations-vercel-ai-sdk.md) / [`docs/integrations/vercel-ai-sdk.md`](./docs/integrations/vercel-ai-sdk.md), **LangGraph** [`docs/vi/integrations-langgraph.md`](./docs/vi/integrations-langgraph.md) / [`docs/integrations/langgraph.md`](./docs/integrations/langgraph.md), **AutoGen v0.4+** [`docs/vi/integrations-autogen.md`](./docs/vi/integrations-autogen.md) / [`docs/integrations/autogen.md`](./docs/integrations/autogen.md), **Haystack 2.x** [`docs/vi/integrations-haystack.md`](./docs/vi/integrations-haystack.md) / [`docs/integrations/haystack.md`](./docs/integrations/haystack.md), **CrewAI** [`docs/vi/integrations-crewai.md`](./docs/vi/integrations-crewai.md) / [`docs/integrations/crewai.md`](./docs/integrations/crewai.md), **LlamaIndex** [`docs/vi/integrations-llamaindex.md`](./docs/vi/integrations-llamaindex.md) / [`docs/integrations/llamaindex.md`](./docs/integrations/llamaindex.md), **Google ADK** [`docs/vi/integrations-google-adk.md`](./docs/vi/integrations-google-adk.md) / [`docs/integrations/google-adk.md`](./docs/integrations/google-adk.md), **PydanticAI** [`docs/vi/integrations-pydantic-ai.md`](./docs/vi/integrations-pydantic-ai.md) / [`docs/integrations/pydantic-ai.md`](./docs/integrations/pydantic-ai.md), **Claude Agent SDK** [`docs/vi/integrations-claude-agent-sdk.md`](./docs/vi/integrations-claude-agent-sdk.md) / [`docs/integrations/claude-agent-sdk.md`](./docs/integrations/claude-agent-sdk.md), **`pre-commit` kiểm toán trích dẫn** [`docs/vi/pre-commit.md`](./docs/vi/pre-commit.md) / [`docs/pre-commit.md`](./docs/pre-commit.md), **Official MCP Registry** [`docs/vi/mcp-registry.md`](./docs/vi/mcp-registry.md) / [`docs/mcp-registry.md`](./docs/mcp-registry.md), **Phát hành đa Registry (9 kênh)** [`docs/vi/PUBLISHING.md`](./docs/vi/PUBLISHING.md) / [`docs/PUBLISHING.md`](./docs/PUBLISHING.md), [`docs/vi/canonical-uri.md`](./docs/vi/canonical-uri.md), [`docs/vi/evidence-pack.md`](./docs/vi/evidence-pack.md)), bộ cấu hình MCP 22 công cụ cho AI Agent Frameworks tại [`connectors/agent-frameworks/README.vi.md`](./connectors/agent-frameworks/README.vi.md), bộ sưu tập API + 9 bộ kịch bản thực tế (36 yêu cầu) Postman/Insomnia/Bruno tại [`collections/README.vi.md`](./collections/README.vi.md), lộ trình [`ROADMAP.vi.md`](./ROADMAP.vi.md) ([English](./ROADMAP.md)) và các mẫu chạy offline (`--offline`) tại [`examples/README.md`](./examples/README.md).

### 1. Kết nối qua MCP (`MCP 2025-03-26`)

Trỏ bất kỳ client Streamable HTTP MCP nào tới `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`) cùng API key `dos_sk_...` thống nhất từ [`app.dos.ai`](https://app.dos.ai):

```json
{
  "mcpServers": {
    "dos-law": {
      "type": "http",
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}"
      }
    }
  }
}
```

Các mẫu cấu hình sẵn cho 17 client cục bộ (Claude Desktop, Claude Code, Gemini CLI, OpenAI Codex CLI, VS Code, Cursor, Antigravity, OpenClaw/DOSClaw, Windsurf, Zed, Cline/Roo Code, JetBrains AI, Cherry Studio, OpenCode, Goose, Continue.dev và Amazon Q Developer) nằm trong [`mcp/configs/`](./mcp/configs/) và [`connectors/README.vi.md`](./connectors/README.vi.md) (bao gồm cả ChatGPT Custom GPT Actions), hoặc khởi tạo nhanh qua `npx --package @dos.ai/law dos-law-check init <client>` (`--list`, `--format`, `--dry-run`). Xem chi tiết toàn bộ 22 công cụ tại [`docs/vi/mcp-tools.md`](./docs/vi/mcp-tools.md).

> **CLI `dos-law-check` đồng bộ trên cả 7/7 SDK chính thức (TypeScript, Python, Go, Rust, .NET, PHP, Java/Kotlin):** Chạy `doctor`, `mcp-test`, `templates` và `catalog` (cùng `init`, `precedents`, `mcp-proxy` và `audit-citations` trên TS/Python), hoặc chạy bộ kiểm tra ngoại tuyến không cần API key (`dos-law-check templates --validate-id <id>`, `dos-law-check templates --check-url <url>`, `dos-law-check precedents --validate-slug <slug>`). Xem [`docs/vi/quickstart.md`](./docs/vi/quickstart.md) và [`docs/vi/ecosystem/sdks.md`](./docs/vi/ecosystem/sdks.md).

### 2. TypeScript SDK (`@dos.ai/law`)

```ts
import { DosLawClient } from "@dos.ai/law";

const client = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });

const pack = await client.searchLaws({
  query: "hóa đơn điện tử khởi tạo từ máy tính tiền",
  domains: ["tax", "e-invoices"],
  as_of_date: "2026-01-01",
  min_tier: "silver",
  limit: 5,
});

console.log(pack.confidence, pack.evidence[0]?.node_uri);
```

### 3. Python SDK (`dos-law`)

```python
import os
from dos_law import DosLawClient

client = DosLawClient(api_key=os.environ["DOS_API_KEY"])

pack = client.search_laws(
    query="hóa đơn điện tử khởi tạo từ máy tính tiền",
    domains=["tax", "e-invoices"],
    as_of_date="2026-01-01",
    min_tier="silver",
    limit=5,
)
print(pack["confidence"], pack["evidence"][0]["node_uri"])
```

### 4. Go SDK (`github.com/DOS/Luat/sdks/go`)

```go
package main

import (
	"context"
	"fmt"
	"log"
	"os"

	doslaw "github.com/DOS/Luat/sdks/go"
)

func main() {
	client, err := doslaw.NewClient(os.Getenv("DOS_API_KEY"))
	if err != nil {
		log.Fatal(err)
	}
	pack, err := client.SearchLaws(context.Background(), &doslaw.SearchLawsRequest{
		Query:    "hóa đơn điện tử khởi tạo từ máy tính tiền",
		Domains:  []string{"tax", "e-invoices"},
		AsOfDate: "2026-01-01",
		MinTier:  doslaw.QualityTierSilver,
		Limit:    5,
	})
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(pack.Confidence, len(pack.Evidence))
}
```

Xem [`sdks/go/README.md`](./sdks/go/README.md) để dùng `Client`, `MCPClient`, bộ phân tích Canonical URI và `VerifyWebhookSignature` bằng Go thuần không phụ thuộc ngoài, cũng như các SDK không phụ thuộc ngoài cho **PHP 8.2+** ([`sdks/php/README.vi.md`](./sdks/php/README.vi.md)), **C# / .NET 8+** ([`sdks/dotnet/README.vi.md`](./sdks/dotnet/README.vi.md)), **Java 17+ / Kotlin** ([`sdks/java/README.vi.md`](./sdks/java/README.vi.md)), **Rust** ([`sdks/rust/README.vi.md`](./sdks/rust/README.vi.md)) và **Ruby 3.2+** ([`sdks/ruby/README.vi.md`](./sdks/ruby/README.vi.md)).

### 5. Xác minh Legal Watch Webhooks (`HMAC-SHA256`)

Mỗi lần gửi webhook đều kèm theo các header `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id` (UUID) và `X-DOS-Legal-Signature: v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>` với cửa sổ chống phát lại ±5 phút:

```ts
import { assertValidWebhookSignature } from "@dos.ai/law";

const verified = assertValidWebhookSignature({
  secret: process.env.DOS_LEGAL_WEBHOOK_SECRET!,
  rawBody, // chuỗi hoặc Buffer đúng nguyên văn body HTTP nhận được
  headers: req.headers,
});
```

Xem chi tiết đầy đủ về API key, gói thương mại, 13 mã lỗi chuẩn và xác minh HMAC-SHA256 tại [`docs/vi/authentication.md`](./docs/vi/authentication.md).

### 6. Agent Skills, MCP Registry, GitHub Action, Workflow No-Code & Ứng dụng mẫu

- **Official MCP Registry (`server.json`):** Khai báo chính thức `ai.dos/law` tại [`server.json`](./server.json) (khớp trường `"mcpName": "ai.dos/law"` trong [`sdks/typescript/package.json`](./sdks/typescript/package.json)) hỗ trợ cả Remote Streamable HTTP (`https://api.dos.ai/mcp/law`) và `npx --package @dos.ai/law dos-law-check mcp-proxy` — xem hướng dẫn tại [`docs/vi/mcp-registry.md`](./docs/vi/mcp-registry.md) ([English](./docs/mcp-registry.md)) và workflow [`.github/workflows/mcp-registry-publish.yml`](./.github/workflows/mcp-registry-publish.yml).
- **20 Agent Skills Pháp lý Việt Nam (`skills/`):** Cài nhanh toàn bộ **20 kỹ năng** (`vn-law-research`, `vn-citation-verify`, `vn-compliance-check`, `vn-contract-review`, `vn-tax-deadline-check`, `vn-labor-hr-check`, `vn-invoice-vendor-risk-check`, `vn-regulatory-impact`, `vn-precedent-research`, `vn-legal-templates`, `vn-hs-tariff`, `vn-admin-procedures`, `vn-customs-co-audit`, `vn-hr-bhxh-41-2024`, `vn-statutory-calendar`, `vn-cloud-drive-legal-audit`, `vn-real-estate-land-31-2024`, `vn-fintech-aml-52-2024`, `vn-healthcare-cosmetics-dvcqg` và `vn-ecommerce-tax-117-2025`) bằng một lệnh (`npx skills add DOS/Luat` — xem [`skills/README.vi.md`](./skills/README.vi.md)).
- **Plugin Claude Code & Bộ quy tắc AI Coding (`connectors/`):** Cài gói **Plugin Claude Code** (`dos-law` với **11 lệnh slash**: `/dos-law:luat-search`, `/dos-law:luat-verify`, `/dos-law:luat-audit`, `/dos-law:luat-check`, `/dos-law:luat-hs`, `/dos-law:luat-thutuc`, `/dos-law:luat-contract`, `/dos-law:luat-bds`, `/dos-law:luat-fintech`, `/dos-law:luat-yte`, `/dos-law:luat-tmdt` tại [`connectors/claude-code-plugin/`](./connectors/claude-code-plugin/README.vi.md)) hoặc bộ **quy tắc AI** (22 công cụ MCP + rào chắn HS/TTHC/VBHN + 4 chuyên ngành doanh nghiệp Việt Nam) cho Cursor (`.mdc`), Windsurf, GitHub Copilot và `CLAUDE.md`/`AGENTS.md` ([`connectors/ai-rules/`](./connectors/ai-rules/README.vi.md)).
- **Bộ GitHub Action Tái sử dụng & `pre-commit` Hook (`actions/`, `.pre-commit-hooks.yaml`):** Tự động kiểm toán trích dẫn pháp luật Việt Nam & Canonical URI ([`actions/audit-citations/`](./actions/audit-citations/README.vi.md)), theo dõi biến động văn bản & Án lệ TANDTC ([`actions/legal-watch-digest/`](./actions/legal-watch-digest/README.vi.md)), kiểm soát rủi ro MST/hóa đơn nhà cung cấp trên PR ([`actions/vendor-risk-gate/`](./actions/vendor-risk-gate/README.vi.md)), hoặc chạy cục bộ trước `git commit` qua [`pre-commit`](./docs/vi/pre-commit.md) ([English](./docs/pre-commit.md)) ở chế độ offline hoặc trực tiếp qua `https://api.dos.ai/v1/law`.
- **Workflow Tự động hóa Pháp lý & Bộ kịch bản thực tế (`workflows/`, `collections/`):** Mẫu **n8n** (`workflows/n8n/`), **Make.com** (`workflows/make/`), **Zapier** (`workflows/zapier/`), **GitHub Actions** (`workflows/github-actions/`), **Dify** (`workflows/dify/`) và **Flowise** (`workflows/flowise/`) sẵn sàng import — xem [`workflows/README.vi.md`](./workflows/README.vi.md) — cùng **9 bộ kịch bản pháp lý thực tế đầu-cuối (36 yêu cầu)** cho **Postman / Insomnia / Bruno** (gồm BĐS/FinTech AML & Y tế/Thuế Sàn TMĐT) tại [`collections/README.vi.md`](./collections/README.vi.md) ([English](./collections/README.md)).
- **Tiện ích Trình duyệt, IDE/Desktop & Giám sát OpenTelemetry Production (`examples/`, `docs/vi/observability.md`):** Bộ khởi tạo không phụ thuộc ngoài cho **Chrome & Edge MV3 Browser Extension** (đồng bộ 22 công cụ, TTHC `#545`/21 biểu thuế HS & bộ quét 4 chuyên ngành VN: [`examples/browser-extension/`](./examples/browser-extension/README.vi.md) · [`CHROMEWEBSTORE.md`](./examples/browser-extension/CHROMEWEBSTORE.md)), **VS Code / Cursor / Windsurf** (đồng bộ 22 công cụ MCP, TTHC `#545`/HS & chẩn đoán 4 chuyên ngành VN + Quick Fix: [`examples/vscode-extension/`](./examples/vscode-extension/README.vi.md)) và **Raycast** ([`examples/raycast-extension/`](./examples/raycast-extension/README.vi.md)), kèm **Hướng dẫn OpenTelemetry & SLO song ngữ** ([`docs/vi/observability.md`](./docs/vi/observability.md) · [English](./docs/observability.md)) và 3 mẫu OTLP/HTTP + W3C `traceparent` cho **TypeScript** ([`examples/observability-otel-ts/`](./examples/observability-otel-ts/README.vi.md)), **Python** ([`examples/observability-otel-python/`](./examples/observability-otel-python/README.vi.md)) và **Go** ([`examples/observability-otel-go/`](./examples/observability-otel-go/README.vi.md)).
- **Kiểm thử Hợp đồng Tự động, Phát hiện Trôi Schema & Ma trận 7 SDK/7 CLI (`docs/vi/contract-testing.md`):** Bộ kiểm thử smoke đa môi trường Prod/Beta (`scripts/smoke-live-contract.mjs`), bộ phát hiện trôi schema 3 chế độ (`scripts/detect-schema-drift.mjs`), bộ kiểm toán ma trận 7 SDK & 7 CLI (`scripts/verify-sdk-contract-matrix.mjs`) và 2 workflow GitHub Actions gia cố bảo mật (`.github/workflows/contract-smoke.yml`, `.github/workflows/schema-drift.yml`) — xem **Hướng dẫn Kiểm thử Hợp đồng & Trôi Schema song ngữ** ([`docs/vi/contract-testing.md`](./docs/vi/contract-testing.md) · [English](./docs/contract-testing.md)).
- **Kết nối ERP Việt Nam & Nâng cấp Bot Chat Pháp lý (`examples/`):** Bộ adapter fail-closed không phụ thuộc ngoài cho **MISA AMIS / meInvoice & Bravo 8R3** ([`examples/erp-misa-bravo-adapter/`](./examples/erp-misa-bravo-adapter/README.vi.md)) và **Odoo 17/18 Bản địa hóa Việt Nam (`l10n_vn`)** ([`examples/erp-odoo-vn/`](./examples/erp-odoo-vn/README.vi.md)), cùng các bot **Zalo OA** ([`examples/zalo-oa-law-bot/`](./examples/zalo-oa-law-bot/README.vi.md)), **Slack & Lark/Feishu** ([`examples/slack-lark-law-bot/`](./examples/slack-lark-law-bot/README.vi.md)) và **Telegram** ([`examples/telegram-law-bot/`](./examples/telegram-law-bot/README.vi.md)) nâng cấp lệnh `/anle`, `/mst` và `/hoadon`.
- **Mẫu tích hợp sẵn (`examples/`):** Công thức **Google Sheets** (`=LUAT_TRA_CUU`, `=LUAT_HIEU_LUC`, `=LUAT_XAC_MINH`, `=DOS_LAW_TEMPLATES`, `=DOS_LAW_CONTRACT_DOCX`) tại [`examples/google-sheets/`](./examples/google-sheets/README.vi.md), **Microsoft Excel Office Scripts** (`dos-law-excel.osts` + Power Automate hỗ trợ `tra_cuu_bieu_mau` & `hop_dong_mau`) tại [`examples/excel-office-scripts/`](./examples/excel-office-scripts/README.vi.md), bot **Telegram** không phụ thuộc ngoài ([`examples/telegram-law-bot/`](./examples/telegram-law-bot/README.vi.md)), cùng **Zalo OA** ([`examples/zalo-oa-law-bot/`](./examples/zalo-oa-law-bot/README.vi.md)), **Slack / Lark** ([`examples/slack-lark-law-bot/`](./examples/slack-lark-law-bot/README.vi.md)), **Discord** ([`examples/discord-law-bot/`](./examples/discord-law-bot/README.vi.md)) và **Microsoft Teams** ([`examples/teams-law-bot/`](./examples/teams-law-bot/README.vi.md)) hỗ trợ tra cứu, biểu mẫu `/bieumau` (`.gov.vn`), hợp đồng mẫu `.docx` `/hopdong` và phát cảnh báo Legal Watch `HMAC-SHA256`.
- **Kiểm thử tương thích chéo 8-SDK & Hợp đồng API hằng ngày:** `node --experimental-strip-types scripts/run-conformance.mjs` kiểm chứng đồng bộ **TypeScript + Python + Go + PHP + .NET + Java + Rust + Ruby** 8-SDK conformance (37 tuyến REST v1, 22 công cụ `MCP 2025-03-26`, Canonical URI, `TaxCode` và HMAC-SHA256); [`.github/workflows/contract-smoke.yml`](./.github/workflows/contract-smoke.yml) luôn chạy test smoke ngoại tuyến hằng ngày (`node --test tests/smoke-live-contract.test.mjs`) và kích hoạt đối chiếu trực tiếp OpenAPI v1 & 22 công cụ MCP theo lịch qua `ENABLE_LIVE_CONTRACT_SMOKE=true` (chạy thủ công `workflow_dispatch` luôn bật và tự động skip bước live nếu thiếu `DOS_API_KEY`). Theo dõi các cột mốc tại [`ROADMAP.vi.md`](./ROADMAP.vi.md) ([`ROADMAP.md`](./ROADMAP.md)).

### 7. Cổng tài liệu tương tác, Sandbox Explorer & Tài liệu chuẩn LLM (`site/`)

Mở cổng tài liệu trực tuyến tại **[https://dos.github.io/Luat/](https://dos.github.io/Luat/)** — tích hợp **Interactive API & MCP Sandbox Explorer** chạy 100% phía trình duyệt (`#sandbox-explorer` thử nghiệm 27 tuyến REST v1 & 14 công cụ `MCP 2025-03-26` + `initialize` + `tools/list`, chuyển Prod/Beta, kiểm tra URI & ngày ISO, thẻ `EvidencePack` trực quan, tab JSON thô, sao chép lệnh `$DOS_API_KEY` 1 chạm), trình kiểm tra Canonical URI và Web Crypto HMAC — hoặc cấp trực tiếp [`site/llms.txt`](./site/llms.txt) / [`site/llms-full.txt`](./site/llms-full.txt) cho các công cụ AI. Tạo bản cục bộ vào `site/dist/`:

```bash
node scripts/build-docs-site.mjs
# Tạo site/llms.txt, site/llms-full.txt và bản tĩnh đầy đủ trong site/dist/
```

---

## Giấy phép & Ghi nhận dữ liệu mở

- **Phần mềm, SDK, Đặc tả & Tài liệu trong `DOS/Luat`:** Được cấp phép theo [Apache License, Version 2.0](./LICENSE).
- **Văn bản quy phạm pháp luật Việt Nam chính thức:** Theo Khoản 2 Điều 15 Luật Sở hữu trí tuệ Việt Nam, văn bản quy phạm pháp luật không thuộc đối tượng bảo hộ quyền tác giả.
- **Ghi nhận tập dữ liệu mở khởi tạo (tách biệt với giấy phép phần mềm):** Pipeline dữ liệu pháp lý nền có tích hợp metadata/kho dữ liệu khởi tạo theo giấy phép mở từ [`th1nhng0/vietnamese-legal-documents`](https://huggingface.co/datasets/th1nhng0/vietnamese-legal-documents) theo giấy phép **CC BY 4.0**. Giấy phép dữ liệu hoàn toàn tách biệt với giấy phép `Apache-2.0` của repository này; không có bản sao kho dữ liệu (corpus dump) nào được lưu trữ trong `DOS/Luat`.
