# Lộ trình Phát triển Công khai (`DOS/Luat`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./ROADMAP.md) · [Tài liệu chính](./README.vi.md) · [Nhật ký thay đổi](./CHANGELOG.md)

Tài liệu này theo dõi lộ trình phát triển của **Hệ sinh thái Mở Pháp lý DOS (`DOS/Luat`)** — bao gồm các SDK công khai, bộ kết nối MCP, đặc tả OpenAPI/JSON Schema, công cụ dòng lệnh/CI, Agent Skills và bảng điểm Benchmark minh bạch kết nối tới **[Luat.app](https://luat.app)** và Gateway thống nhất (**REST `https://api.dos.ai/v1/law`**, **MCP `https://api.dos.ai/mcp/law`**, **[luat.app/api-mcp](https://luat.app/api-mcp)**).

---

## Ranh giới Kiến trúc: Lõi Đóng + Hệ sinh thái Mở (Closed Core + Open Ecosystem)

`DOS/Luat` (`Apache-2.0`) duy trì ranh giới tách bạch giữa **giao diện nhà phát triển công khai** và **hệ thống lõi độc quyền**:

| Tầng | Repository | Giấy phép | Phạm vi |
| --- | --- | --- | --- |
| **Hệ sinh thái Mở (Open Ecosystem)** | `DOS/Luat` | `Apache-2.0` | 8 SDK không phụ thuộc ngoài — TypeScript (`@dos.ai/law`), Python (`dos-law`), Go (`sdks/go`), PHP (`sdks/php`), C#/.NET (`sdks/dotnet`), Java/Kotlin (`sdks/java`), Rust (`sdks/rust`) & Ruby (`sdks/ruby`); CLI `dos-law-check` (7/7 SDK), `pre-commit` hook & GitHub Action (`actions/audit-citations/`); manifest 22 công cụ `MCP 2025-03-26`, 17 cấu hình client, Plugin Claude Code & bộ quy tắc AI (`mcp/`, `connectors/`, `server.json`); đặc tả OpenAPI v1 (37 tuyến trên 34 đường dẫn) & cổng tài liệu song ngữ (`docs/`, `site/`); 16 Agent Skills (`skills/`); mẫu workflow No-Code/bảng tính (`workflows/`, `collections/`, `examples/`); đặc tả Canonical URI, `EvidencePack`, Webhook & Benchmark (`specs/`, `benchmarks/`). |
| **Lõi Đóng (Closed Core)** | `DOS/DOS.AI` | Độc quyền (Proprietary) | Pipeline thu thập & chuẩn hóa kho văn bản pháp luật Việt Nam, Bitemporal Graph, engine truy xuất Hybrid GraphRAG, tổng hợp Legal Wiki, engine Quy tắc Tuân thủ được chuyên gia phê duyệt, quy trình kiểm chứng Gold, ứng dụng web `luat.app` và gateway thương mại `api.dos.ai` (DOS.Me OAuth 2.1, đo lường hạn mức, cô lập tenant). |

> **Lưu ý về giấy phép dữ liệu:** Theo Khoản 2 Điều 15 Luật Sở hữu trí tuệ Việt Nam, văn bản quy phạm pháp luật chính thức không thuộc đối tượng bảo hộ quyền tác giả. Ghi nhận nguồn metadata tập dữ liệu mở khởi tạo (`CC BY 4.0`, `th1nhng0/vietnamese-legal-documents`) tách biệt hoàn toàn với giấy phép phần mềm `Apache-2.0` của `DOS/Luat`; không có bản sao kho văn bản (corpus dump) nào được lưu trong repository này.

---

## Các cột mốc đã phát hành (`v0.1.0` – `v0.52.0`)

### `v0.1.0` (2026-12-11) — Nền tảng Đặc tả, MCP, SDK TypeScript/Python & Conformance
- Thiết lập cấu trúc repository Closed Core + Open Ecosystem (`Apache-2.0`) và kiểm tra ranh giới tự động.
- Công bố ngữ pháp Canonical ELI/AKN URI (15 mã `doc_type`, thứ tự độ sâu cấu trúc), JSON Schema cho `EvidencePack` + 12 mã lỗi `LawApiError`, schema `WebhookEvent`, Legal Ontology tổng quan và schema Báo cáo Benchmark công khai 8 trục (`1.0.0`).
- Công bố đặc tả OpenAPI 3.1.0 (`docs/openapi-v1.yaml`), manifest 11 công cụ `MCP 2025-03-26` (`mcp/tools.json`), bộ cấu hình client ban đầu, SDK TypeScript & Python mỏng (REST v1, Streamable HTTP MCP, xác minh webhook HMAC-SHA256), CLI `dos-law-check`, ví dụ chạy trực tiếp và bộ kiểm thử tương thích chéo SDK (`scripts/run-conformance.mjs`).

### `v0.2.0` (2026-12-11) — Tự động thử lại, Bộ chuyển đổi công cụ AI Agent & Tài liệu Tiếng Việt
- Đồng bộ các tuyến gateway thương mại (`feedback`, `annotations`, `openapi.json`, `entity_profile_id`) cùng cơ chế retry có giới hạn cho `429`/`503` (tôn trọng `Retry-After` và `X-Request-Id`).
- Bổ sung bộ chuyển đổi công cụ AI Agent không phụ thuộc ngoài (`toOpenAiTools`, `toAnthropicTools`, `toGeminiTools` và bản Python tương ứng) cùng lệnh CLI `dos-law-check rest-check` và `dos-law-check init <client>`.
- Bổ sung OpenAPI cho ChatGPT Custom GPT Actions (`connectors/chatgpt/`), tài liệu Tiếng Việt (`README.vi.md`, `docs/vi/quickstart.md`) và trình dựng bảng điểm Benchmark (`scripts/render-scoreboard.mjs`).

### `v0.3.0` (2026-12-12) — Python Bất đồng bộ, MCP Proxy, Chẩn đoán & Cổng tài liệu tĩnh
- Phát hành SDK Python `async`/`await` không phụ thuộc ngoài (`AsyncDosLawClient`, `AsyncDosLawMcpClient`, `async_execute_law_tool`).
- Phát hành cầu nối `dos-law-check mcp-proxy` (`stdio` sang Streamable HTTP) và lệnh chẩn đoán toàn diện `dos-law-check doctor`.
- Bổ sung các mẫu vòng lặp AI Agent thuần (OpenAI, Claude, Gemini), nâng cấp công cụ phát triển lên TypeScript 7 và ra mắt cổng tài liệu GitHub Pages song ngữ không phụ thuộc ngoài (`site/`, `scripts/build-docs-site.mjs`).

### `v0.4.0` (2026-12-15) — Gateway thống nhất `api.dos.ai`, Danh mục văn bản, 64 Tỉnh/Thành & Bộ sưu tập API
- **Hợp nhất Gateway (`DOS/DOS.AI#10581`):** Chuẩn hóa toàn bộ điểm cuối REST (`https://api.dos.ai/v1/law`), Streamable HTTP MCP (`https://api.dos.ai/mcp/law`) và trang hướng dẫn (`https://luat.app/api-mcp`) dùng chung **1 tên miền gốc + 1 API key `dos_sk_...`**.
- Chuẩn hóa tên gói phát hành chính thức (`@dos.ai/law` trên npm, `dos-law` trên PyPI) kèm quy trình phát hành không dùng mật khẩu tĩnh qua OIDC Trusted Publishing (`.github/workflows/release.yml`).
- Đồng bộ `GET /catalog` (`browseCatalog` / `browse_catalog`), làm giàu metadata & highlight trên `EvidenceItem`, mã lỗi thứ 13 `AI_DISABLED` + tham số `locale` (`vi` | `en`) trên `/as-of`, bộ lọc phạm vi ban hành `scope` + 64 mã tỉnh/thành `VietnamProvinceCode`, và 5 bộ lọc tìm kiếm nâng cao (`doc_type`, `status`, `issuer`, `year`, `search_in`).
- Hoàn thiện trọn bộ tài liệu Tiếng Việt (`docs/vi/`), mẫu tích hợp Vercel AI SDK / LangChain / OpenAI Agents SDK, bộ sưu tập Postman/Insomnia/Bruno (`collections/`) và công cụ kiểm tra Canonical URI + HMAC Web Crypto trên `site/`.

### `v0.5.0` (2026-12-16) — Go SDK, Agent Skills, Workflow No-Code, `audit-citations` & 13 MCP Clients
- Phát hành **Go SDK** không phụ thuộc ngoài (`sdks/go`, `github.com/DOS/Luat/sdks/go`) hỗ trợ đầy đủ 19 thao tác REST, Streamable HTTP MCP, Canonical URI và xác minh HMAC-SHA256.
- Công bố manifest cho Official MCP Registry (`server.json` cho `ai.dos/law`) và 3 Agent Skills pháp lý Việt Nam mở (`skills/`: `vn-law-research`, `vn-citation-verify`, `vn-compliance-check`).
- Mở rộng cấu hình MCP cục bộ lên **13 client** (thêm Windsurf, Zed, Cline/Roo Code, JetBrains AI, Cherry Studio) đồng bộ với `dos-law-check init` trên TypeScript & Python.
- Ra mắt mẫu workflow **n8n** & **Dify** (`workflows/`), công thức **Google Sheets** (`examples/google-sheets/`), **Telegram Law Bot** (`examples/telegram-law-bot/`), lệnh & thư viện `audit-citations` trên `@dos.ai/law` & `dos-law`, CI kiểm tra hợp đồng API hằng ngày (`.github/workflows/contract-smoke.yml`), bộ nhận diện SVG `#0AA06E` của Luat.app, `llms.txt` / `llms-full.txt` và trình tạo snippet API 1 chạm.

---

### `v0.6.0` (2026-12-16) — Sandbox Explorer, Go Conformance, Action `audit-citations`, CrewAI/LlamaIndex & Bot Zalo/Slack/Lark

Toàn bộ 5 hạng mục của đợt phát hành `v0.6.0` đã hoàn tất (**Shipped / Ready** trên `main`, đóng gói phát hành qua [`#129`](https://github.com/DOS/Luat/issues/129)):

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Bot Zalo OA & Slack/Lark kèm cảnh báo Legal Watch** | [`#119`](https://github.com/DOS/Luat/issues/119) (PR `#128`) | **Shipped:** Bộ khởi tạo Node 22+ không phụ thuộc ngoài (`examples/zalo-oa-law-bot/`, `examples/slack-lark-law-bot/`) hỗ trợ xác minh chữ ký webhook hằng thời gian (`X-ZEvent-Signature`, `X-Slack-Signature`, `X-Lark-Signature` / AES-256-CBC) và phát cảnh báo Legal Watch. |
| **GitHub Action `audit-citations` tái sử dụng & Roadmap song ngữ** | [`#120`](https://github.com/DOS/Luat/issues/120) (PR `#125`) | **Shipped:** Composite GitHub Action (`actions/audit-citations/`) với kiểm soát đường dẫn an toàn trong workspace, chế độ offline/live, annotation PR được escape chuẩn, bảng `$GITHUB_STEP_SUMMARY` và `ROADMAP.md` / `ROADMAP.vi.md`. |
| **Mẫu tích hợp Python cho CrewAI & LlamaIndex** | [`#121`](https://github.com/DOS/Luat/issues/121) (PR `#126`) | **Shipped:** Hướng dẫn và mẫu tích hợp Python (`docs/vi/integrations-{crewai,llamaindex}.md`, `examples/python/integration_{crewai,llamaindex}.py`) kiểm thử được ngoại tuyến & trực tiếp kết nối `dos-law` với CrewAI và LlamaIndex. |
| **Đồng bộ kiểm thử Conformance chéo cho Go SDK** | [`#122`](https://github.com/DOS/Luat/issues/122) (PR `#124`) | **Shipped:** Đưa `sdks/go/cmd/conformance` vào `scripts/run-conformance.mjs` và CI cùng với TypeScript và Python (3-SDK) trên các vector REST v1, `MCP 2025-03-26`, Canonical URI và HMAC-SHA256. |
| **Trình khám phá API & MCP Sandbox ngoại tuyến trên Docs Portal** | [`#123`](https://github.com/DOS/Luat/issues/123) (PR `#127`) | **Shipped:** Nâng cấp `site/` với Interactive API & MCP Sandbox Explorer (`#sandbox-explorer`) chạy 100% phía trình duyệt (không gọi mạng) để xem trước `EvidencePack`, JSON-RPC và lệnh `$DOS_API_KEY`. |

---

### `v0.7.0` (2026-12-17) — Bot Discord & Teams, Google ADK / PydanticAI / Claude Agent SDK, Hook `pre-commit`, 4 Bộ kịch bản & MCP Registry

Toàn bộ 5 hạng mục của đợt phát hành `v0.7.0` đã hoàn tất (**Shipped / Ready** trên `main`, đóng gói phát hành qua [`#141`](https://github.com/DOS/Luat/issues/141)):

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Bot Discord & Microsoft Teams kèm cảnh báo Legal Watch** | [`#131`](https://github.com/DOS/Luat/issues/131) (PR `#139`) | **Shipped:** Bộ khởi tạo Node 22+ không phụ thuộc ngoài (`examples/discord-law-bot/`, `examples/teams-law-bot/`) hỗ trợ xác minh Ed25519 (`crypto.verify`) / HMAC (`crypto.timingSafeEqual`), Discord Embeds, Teams Adaptive Card v1.4, chống SSRF và cảnh báo Legal Watch `HMAC-SHA256`. |
| **Hướng dẫn & Mẫu tích hợp Python cho Google ADK & PydanticAI** | [`#132`](https://github.com/DOS/Luat/issues/132) (PR `#138`) | **Shipped:** Hướng dẫn và mẫu tích hợp Python ngoại tuyến/trực tiếp (`docs/vi/integrations-{google-adk,pydantic-ai}.md`, `examples/python/integration_{google_adk,pydantic_ai}.py`) với `FunctionTool`/`BaseToolset` và `RunContext[DosLawDeps]` + `StructuredLegalAnswer` fail-closed. |
| **Mẫu Claude Agent SDK & `pre-commit` Hook kiểm toán trích dẫn** | [`#133`](https://github.com/DOS/Luat/issues/133) (PR `#140`) | **Shipped:** Mẫu tích hợp TypeScript (`examples/typescript/integration-claude-agent.ts`, `docs/vi/integrations-claude-agent-sdk.md`) với hook `PreToolUse`/`PostToolUse` fail-closed, cùng `.pre-commit-hooks.yaml`, `scripts/precommit-audit-citations.mjs` và tài liệu `docs/vi/pre-commit.md` / `docs/pre-commit.md`. |
| **4 Bộ kịch bản Quy trình Pháp lý Việt Nam thực tế** | [`#134`](https://github.com/DOS/Luat/issues/134) (PR `#136`) | **Shipped:** Bổ sung 4 bộ kịch bản nối tiếp 4 bước (`Thuế GTGT 2025 → 2026`, `Hóa đơn điện tử`, `Lao động & BHXH`, `Legal Watch`) trên Postman, Insomnia và Bruno (`collections/`, `scripts/generate-collections.mjs`, `tests/collections-scenarios.test.mjs`). |
| **Workflow phát hành Official MCP Registry, Validator & npm `mcpName`** | [`#135`](https://github.com/DOS/Luat/issues/135) (PR `#137`), [`#141`](https://github.com/DOS/Luat/issues/141) | **Shipped:** Bổ sung workflow opt-in `.github/workflows/mcp-registry-publish.yml`, trình kiểm tra `scripts/validate-mcp-registry.mjs` (`--require-mcp-name` trong CI), hướng dẫn song ngữ (`docs/vi/mcp-registry.md`, `docs/mcp-registry.md`) và `"mcpName": "ai.dos/law"` trong `sdks/typescript/package.json`. |

---

### `v0.8.0` (2026-12-17) — SDK PHP & .NET, Conformance 5-SDK, Excel Office Scripts, 6 Agent Skills, Make.com / Flowise, Plugin Claude Code & Bộ quy tắc AI

Toàn bộ các hạng mục của đợt phát hành `v0.8.0` đã hoàn tất (**Shipped / Ready** trên `main`, đóng gói phát hành qua [`#155`](https://github.com/DOS/Luat/issues/155)):

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Gating kiểm thử Contract Smoke theo lịch & `DOS_API_KEY` tùy chọn** | [`#143`](https://github.com/DOS/Luat/issues/143) (PR `#144`) | **Shipped:** Tách biệt test smoke ngoại tuyến luôn chạy với kiểm tra live OpenAPI/MCP theo lịch (`ENABLE_LIVE_CONTRACT_SMOKE == 'true'`) và bỏ qua an toàn khi chạy thủ công không có `DOS_API_KEY`. |
| **Microsoft Excel Office Scripts & 3 Agent Skills Doanh nghiệp** | [`#145`](https://github.com/DOS/Luat/issues/145) (PR `#152`) | **Shipped:** Bổ sung Office Script cho Excel (`examples/excel-office-scripts/dos-law-excel.osts` + Power Automate + test `dos-law-excel-core.mjs`) và mở rộng `skills/` lên **6 kỹ năng** (`vn-contract-review`, `vn-tax-deadline-check`, `vn-labor-hr-check`). |
| **SDK PHP 8.2+ không phụ thuộc ngoài (`sdks/php`, `dos-ai/law`)** | [`#146`](https://github.com/DOS/Luat/issues/146) (PR `#153`) | **Shipped:** SDK PHP thuần (`DosLawClient`, `DosLawMcpClient`, `Uri`, `Webhooks`, `Constants`, `Autoload.php`), unit test & `bin/conformance.php`. |
| **SDK C# / .NET 8+ không phụ thuộc ngoài (`sdks/dotnet`, `Dos.Law`)** | [`#147`](https://github.com/DOS/Luat/issues/147) (PR `#151`) | **Shipped:** SDK 100% .NET BCL (`DosLawClient`, `DosLawMcpClient`, `CanonicalUri`, `WebhookVerifier`, `LawConstants`), unit test & `Dos.Law.Conformance`. |
| **Blueprint Make.com & Agentflow / Custom Tools Flowise** | [`#148`](https://github.com/DOS/Luat/issues/148) (PR `#154`) | **Shipped:** Bổ sung blueprint Make.com tra cứu/xác minh & webhook Legal Watch (`workflows/make/`) cùng Flowise Agentflow V2 + 4 Custom Tools (`workflows/flowise/`). |
| **Plugin Claude Code (`dos-law`) & Bộ quy tắc AI Coding** | [`#149`](https://github.com/DOS/Luat/issues/149) (PR `#150`) | **Shipped:** Bổ sung `connectors/claude-code-plugin/` (`.mcp.json` + `/dos-law:luat-search`, `/dos-law:luat-verify`, `/dos-law:luat-audit`) và bộ quy tắc `connectors/ai-rules/` cho Cursor, Windsurf, Copilot & `CLAUDE.md`. |
| **Đồng bộ Conformance 5-SDK, CI Jobs & Docs Portal `v0.8.0`** | [`#155`](https://github.com/DOS/Luat/issues/155) | **Shipped:** Đưa PHP & .NET vào `scripts/run-conformance.mjs` (**5-SDK parity**), `.github/workflows/ci.yml` & `release.yml`, nâng phiên bản lên `0.8.0` và đồng bộ `site/` & `llms*.txt`. |

---

### `v0.9.0` (2026-12-17) — Tra cứu Rủi ro Doanh nghiệp & MST Watchlist, 26 tuyến OpenAPI, 13 công cụ MCP, OAuth 2.1 & Agent Skill thứ 7

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Business Risk & MST Watchlist trên 5 SDK (`TS`, `Python`, `Go`, `PHP`, `.NET`)** | [`#156`](https://github.com/DOS/Luat/issues/156)–[`#161`](https://github.com/DOS/Luat/issues/161) | **Shipped:** Bổ sung `GET /entitlements`, `POST /risk/lookup`, `POST /risk/invoice-check`, `GET/POST/DELETE /risk/watchlist`, `POST /risk/corrections`, công cụ MCP `check_business_risk` & `check_invoice_vendor_risk`, bộ kiểm tra `TaxCode` và sự kiện webhook `business.risk.detected`, `business.status.changed`. |
| **26 tuyến OpenAPI v1, 13 công cụ MCP, tài liệu OAuth 2.1 & Bộ kịch bản thứ 5** | [`#162`](https://github.com/DOS/Luat/issues/162) | **Shipped:** Đồng bộ OpenAPI v1 (26 tuyến + `DOSMeOAuth2` PKCE S256), `mcp/tools.json` (13 công cụ), schema `WebhookEvent` 4 nhánh, bộ sưu tập Postman/Insomnia/Bruno + kịch bản kiểm toán rủi ro hóa đơn & MST, và dữ liệu mẫu Sandbox Explorer ngoại tuyến. |
| **Agent Skill thứ 7 (`vn-invoice-vendor-risk-check`) & Mẫu TS Kiểm toán MST** | [`#163`](https://github.com/DOS/Luat/issues/163) (PR `#170`) | **Shipped:** Bổ sung `skills/vn-invoice-vendor-risk-check/` (ngưỡng thanh toán không dùng tiền mặt 5.000.000 VNĐ theo Luật 48/2024/QH15, Nghị định 125/2020/NĐ-CP) và mẫu TypeScript `examples/typescript/business-risk-audit.ts`. |

---

### `v0.10.0` (2026-12-19) — Đánh giá Tác động Quy định (`POST /compliance/impact`, 27 tuyến OpenAPI & 14 công cụ MCP)

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Đánh giá Tác động Quy định trên 5 SDK (`TS`, `Python`, `Go`, `PHP`, `.NET`)** | [`#173`](https://github.com/DOS/Luat/issues/173)–[`#177`](https://github.com/DOS/Luat/issues/177) (PR `#179`–`#183`) | **Shipped:** Bổ sung `POST /v1/law/compliance/impact` và công cụ MCP `assess_regulatory_impact` với kiểm tra đầu vào phía client (`date_a <= date_b`, chặn giả mạo `tenant_org_id`) cùng mô hình dữ liệu delta/diff chặt chẽ. |
| **27 tuyến OpenAPI v1, 14 công cụ MCP, Collections, Connectors & Docs Portal** | [`#178`](https://github.com/DOS/Luat/issues/178) (PR `#184`) | **Shipped:** Mở rộng OpenAPI lên 27 tuyến, `mcp/tools.json` lên 14 công cụ (vị trí chuẩn #12), bật mặc định đủ 14 công cụ trên bộ adapter AI Agent, tái tạo collections/AI rules/Plugin Claude Code/`site/` và mở rộng conformance 5-SDK. |

---

### `v0.11.0` (2026-12-19) — SDK Java 17+/Kotlin & Rust không phụ thuộc ngoài + Conformance chéo 7-SDK

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **SDK Java 17+ / Kotlin không phụ thuộc ngoài (`sdks/java`, `ai.dos:dos-law`)** | [`#185`](https://github.com/DOS/Luat/issues/185) (PR `#188`) | **Shipped:** Thuần thư viện chuẩn JDK 17+ (`java.net.http.HttpClient`, `javax.crypto.Mac`, zero `<dependencies>`) phủ đủ 27 tuyến REST v1, 14 công cụ `MCP 2025-03-26` (JSON + SSE), Canonical URI, `TaxCode`, webhook HMAC-SHA256, unit test & `ConformanceMain`. |
| **SDK Rust không phụ thuộc ngoài (`sdks/rust`, `dos-law`)** | [`#186`](https://github.com/DOS/Luat/issues/186) (PR `#189`) | **Shipped:** Thuần thư viện chuẩn Rust 1.75+ (`#![forbid(unsafe_code)]`, 0 crate phụ thuộc) phủ đủ 27 tuyến REST v1, 14 công cụ `MCP 2025-03-26`, Canonical URI, `TaxCode`, webhook HMAC-SHA256 hằng thời gian, unit/integration test & `src/bin/conformance.rs`. |
| **Đồng bộ Conformance 7-SDK, CI/Release & Docs Portal `v0.11.0`** | [`#187`](https://github.com/DOS/Luat/issues/187) | **Shipped:** Tích hợp job `java-sdk` & `rust-sdk` vào `.github/workflows/ci.yml` (10 CI checks) và `.github/workflows/release.yml`, mở rộng `scripts/run-conformance.mjs` lên **7-SDK parity** (TS/Python/Go/PHP/.NET/Java/Rust), nâng phiên bản lên `0.11.0` và đồng bộ README, Roadmap & `site/`. |

---

### `v0.12.0` (2026-12-19) — Tự động hóa phát hành đa Registry (NuGet, crates.io, Maven Central Portal, Packagist) & Trình kiểm tra Manifest 7-SDK

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Chuẩn hóa đóng gói NuGet (`Dos.Law`)** | [`#191`](https://github.com/DOS/Luat/issues/191) | **Shipped:** Bổ sung metadata phát hành cho `sdks/dotnet/src/Dos.Law/Dos.Law.csproj` (`PackageReadmeFile`, `IncludeSymbols`, `snupkg`, `Deterministic`). |
| **Chuẩn hóa đóng gói Rust crates.io (`dos-law`)** | [`#192`](https://github.com/DOS/Luat/issues/192) | **Shipped:** Bổ sung metadata phát hành cho `sdks/rust/Cargo.toml` (`authors`, `readme`, `include`, sẵn sàng `cargo package --offline`). |
| **Trình đóng gói Maven Central Portal không cần Maven (`scripts/pack-java-bundle.mjs`)** | [`#193`](https://github.com/DOS/Luat/issues/193) | **Shipped:** Script Node.js + JDK 17+/21 thuần sinh `.jar`, `-sources.jar`, `-javadoc.jar`, `.pom`, checksum `.md5`/`.sha1`, chữ ký GPG `.asc` tùy chọn và file `.zip` cho Central Portal không chứa `META-INF/MANIFEST.MF`. |
| **Chuẩn hóa metadata Packagist & Hướng dẫn phát hành đa Registry song ngữ** | [`#194`](https://github.com/DOS/Luat/issues/194) | **Shipped:** Chuẩn hóa `sdks/php/composer.json` (`authors`, `support`, `archive.exclude`, bỏ `"version"` để Packagist suy diễn từ Git tag) và bổ sung `docs/PUBLISHING.md` & `docs/vi/PUBLISHING.md` cho cả 8 kênh phát hành (npm, PyPI, Go Proxy, NuGet.org, crates.io, Maven Central Portal, Packagist, Official MCP Registry). |
| **Tích hợp `release.yml` đa Registry, Validator 7-SDK & Đồng bộ Docs Portal `v0.12.0`** | [`#195`](https://github.com/DOS/Luat/issues/195) | **Shipped:** Bổ sung `scripts/validate-package-manifests.mjs` & `tests/multi-registry-publishing.test.mjs` vào CI, nâng cấp `.github/workflows/release.yml` đính kèm đủ 6 nhóm artifact (`npm`, `python`, `nuget`, `rust`, `java`, `php`) cùng 4 job opt-in (`publish-nuget`, `publish-crates`, `publish-maven`, `publish-packagist`), nâng phiên bản lên `0.12.0` và đồng bộ tài liệu & `site/`. |

---

### `v0.13.0` (2026-12-19) — Đồng bộ `#11148` Provenance & Rào chắn VBHN trên cả 7 SDK, Agent Skill thứ 8 & Mẫu Đánh giá Tác động TS/Python

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Đồng bộ đặc tả OpenAPI, MCP & Canonical URI VBHN (`#11148`)** | PR `#207` | **Shipped:** Bổ sung `RegulatoryImpactBasis` (`mapped_obligations`, `unmapped_text_change`, `no_change`), `OperativeAmendingAct`, các trường `consolidated_source_doc_*` và quy tắc rào chắn `VBHN` không có hiệu lực sửa đổi trên `docs/openapi-v1.yaml`, `mcp/tools.json` và `specs/canonical-uri.md`. |
| **Đồng bộ `#11148` Provenance & `isConsolidatedLegalDocRef` trên cả 7 SDK** | PR `#208`–`#211` | **Shipped:** Đồng bộ `impact_basis`, `operative_amending_acts`, `consolidated_source_doc_*` và hàm `isConsolidatedLegalDocRef` / `is_consolidated_legal_doc_ref` trên TypeScript, Python, Rust, .NET, Java/Kotlin, Go và PHP kèm bộ vector kiểm thử VBHN chuẩn. |
| **Agent Skill thứ 8 (`vn-regulatory-impact`), Mẫu TS/Python, Conformance 7-SDK & chuẩn bị `v0.13.0`** | [`#206`](https://github.com/DOS/Luat/issues/206) | **Shipped:** Bổ sung `skills/vn-regulatory-impact/SKILL.md` (tổng 8 kỹ năng), mẫu chạy `--mock`/live (`examples/typescript/regulatory-impact-report.ts`, `examples/python/regulatory_impact_report.py`) + kiểm thử CI (`tests/regulatory-impact-starters.test.mjs`), nâng cấp conformance 7-SDK `#11148` trong `scripts/run-conformance.mjs`, nâng đủ 17 điểm neo phiên bản lên `0.13.0` và đồng bộ tài liệu & `site/`. |

---

### `v0.14.0` (2026-12-19) — 5 Bộ khởi tạo Enterprise Framework không phụ thuộc ngoài (Spring Boot/Kotlin, ASP.NET Core, Laravel/Symfony, Go Gin/Fiber, Rust Axum) & Bộ kiểm thử Hygiene CI

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Enterprise Starter Java Spring Boot 3 / Kotlin (`examples/java-spring-boot/`)** | [`#213`](https://github.com/DOS/Luat/issues/213) (PR `#222`) | **Shipped:** Thuần JDK 17+ gồm `WebhookReplayCache`, `DosLawWebhookVerifier`, `LegalComplianceGuard` (`EXECUTION_GATE_BLOCKED`, `impact_basis`, tách bạch `VBHN`), `DemoHttpServer`, adapter Spring Boot `OncePerRequestFilter` & Kotlin DSL cùng `SpringStarterTestRunner`. |
| **Enterprise Starter .NET 8+ ASP.NET Core (`examples/dotnet-aspnet-core/`)** | [`#214`](https://github.com/DOS/Luat/issues/214) (PR `#220`) | **Shipped:** Thuần .NET 8 BCL gồm middleware ASP.NET Core Minimal API, `WebhookReplayCache`, `DosLawWebhookGuard`, `LegalComplianceGuard` và bộ kiểm thử đầu-cuối ngoại tuyến (`Dos.Law.AspNetCore.Tests`). |
| **Enterprise Starter PHP 8.2+ Laravel 11 / Symfony (`examples/php-laravel/`)** | [`#215`](https://github.com/DOS/Luat/issues/215) (PR `#219`) | **Shipped:** Không phụ thuộc ngoài gồm `DeliveryIdStore`, `DosLawWebhookMiddleware`, `LegalComplianceGuard`, adapter Laravel middleware & Symfony `EventSubscriber` và kiểm thử ngoại tuyến (`tests/run.php`). |
| **Enterprise Starter Go 1.22+ `net/http`, Gin & Fiber (`examples/go-gin/`)** | [`#216`](https://github.com/DOS/Luat/issues/216) (PR `#221`) | **Shipped:** Thuần Go stdlib gồm `ReplayCache`, middleware webhook HMAC, bộ bảo vệ tuân thủ (`EXECUTION_GATE_BLOCKED`, `VBHN`, `impact_basis`), mẫu adapter Gin & Fiber và kiểm thử `-race` (`guard_test.go`). |
| **Enterprise Starter Rust 1.75+ Axum (`examples/rust-axum/`)** | [`#217`](https://github.com/DOS/Luat/issues/217) (PR `#223`) | **Shipped:** `#![forbid(unsafe_code)]` không crate ngoài gồm `ReplayCache`, `WebhookGuard`, `LegalComplianceService`, mẫu adapter router Axum và bộ kiểm thử tích hợp ngoại tuyến (`tests/starter_tests.rs`). |
| **Tích hợp CI Wave `v0.14.0`, Bộ kiểm thử Hygiene, Đồng bộ Docs/Portal & nâng `0.14.0`** | [`#218`](https://github.com/DOS/Luat/issues/218) | **Shipped:** Đưa đủ 5 enterprise starter vào đúng job ngôn ngữ trong `.github/workflows/ci.yml`, thêm `tests/enterprise-starters.test.mjs` vào `validate-specs`, cập nhật `.gitignore` & `validate-specs.mjs`, nâng đủ 17 điểm neo phiên bản lên `0.14.0`, và đồng bộ `examples/README.md`, `README*.md`, `ROADMAP*.md`, `CHANGELOG.md`, `docs/{,vi/}PUBLISHING.md` & `site/**`. |

---

### `v0.15.0` (2026-12-20) — Phân phối Thư mục AI/MCP (Glama, Smithery, PulseMCP), OpenAI Apps & Gemini CLI Extensions, và CLI `dos-law-check mcp-test` đồng bộ TS/Python

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Manifest & Playbook Thư mục Glama, Smithery, PulseMCP (`glama.json`, `smithery.yaml`, `connectors/directories/`)** | [`#225`](https://github.com/DOS/Luat/issues/225) (PR `#232`) | **Shipped:** Bổ sung `glama.json` & `smithery.yaml` ở gốc repo (cầu nối stdio `dos-law-check mcp-proxy`), danh mục 14 công cụ `pulsemcp-listing.json`, `awesome-mcp-entry.md` và playbook phân phối song ngữ (`README.md`, `README.vi.md`). |
| **OpenAI Apps SDK, Responses API Remote MCP & ChatGPT Connector (`connectors/openai-apps/`)** | [`#226`](https://github.com/DOS/Luat/issues/226) (PR `#231`) | **Shipped:** Bổ sung `responses-mcp.json` đủ 14 công cụ (`require_approval.always: ["subscribe_changes"]`), `chatgpt-connector.json` (OAuth 2.1 + hướng dẫn rào chắn fail-closed), `apps-sdk-manifest.json` (annotation cho 14 công cụ) và README song ngữ. |
| **Gói mở rộng Gemini CLI & Mẫu Vertex AI Agent Builder (`connectors/gemini-extensions/`)** | [`#227`](https://github.com/DOS/Luat/issues/227) (PR `#233`) | **Shipped:** Bổ sung `gemini-extension.json` (`name: "dos-law"`, Streamable HTTP `https://api.dos.ai/mcp/law`), rào chắn `GEMINI.md`, mẫu 14 công cụ `vertex-ai-tool.json` và README song ngữ. |
| **CLI TypeScript `dos-law-check mcp-test` kèm chế độ `--mock` ngoại tuyến (`sdks/typescript/`)** | [`#228`](https://github.com/DOS/Luat/issues/228) (PR `#234`) | **Shipped:** Bổ sung lệnh `dos-law-check mcp-test` hỗ trợ `--mock`, `--all`, `--json`, `--endpoint`, `--timeout` cùng máy chủ MCP giả lập loopback kiểm thử `initialize`, `tools/list` (14 công cụ) và 4 bước `tools/call` chỉ đọc (không bao giờ gọi `subscribe_changes`). |
| **CLI Python `dos-law-check mcp-test` kèm chế độ `--mock` ngoại tuyến (`sdks/python/`)** | [`#229`](https://github.com/DOS/Luat/issues/229) (PR `#235`) | **Shipped:** Bổ sung lệnh Python `dos-law-check mcp-test` (`dos_law.mcp_test`) đồng nhất 100% schema JSON và 6 bước kiểm thử với TypeScript, bỏ qua proxy loopback và không dùng thư viện ngoài. |
| **Bộ kiểm thử Parity Thư mục/CLI Wave `v0.15.0`, CI, Đồng bộ Docs Portal & nâng `0.15.0`** | [`#230`](https://github.com/DOS/Luat/issues/230) | **Shipped:** Thêm `tests/mcp-directories-and-cli.test.mjs` vào `.github/workflows/ci.yml` (`validate-specs` + `conformance`), kiểm chứng đồng bộ 14 công cụ trên các manifest & JSON schema TS/Python `mcp-test --mock --all --json`, nâng toàn bộ 17+ điểm neo phiên bản lên `0.15.0`, và đồng bộ `connectors/README*.md`, `README*.md`, `ROADMAP*.md`, `CHANGELOG.md`, `docs/{,vi/}PUBLISHING.md`, `scripts/build-docs-site.mjs` & `site/**`. |

---

### `v0.16.0` (2026-12-20) — Án lệ TANDTC (29 REST / 16 MCP), Agent Skill thứ 9 (`vn-precedent-research`) & Conformance 7-SDK

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **SDK TypeScript — Án lệ TANDTC (`sdks/typescript/`)** | [`#237`](https://github.com/DOS/Luat/issues/237) (PR `#243`) | **Shipped:** Bổ sung `CASE_LAW_STATUSES`, `CASE_LAW_DOMAINS`, `CASE_LAW_SLUG_REGEX`, `ANLE_SOURCE_URL_PREFIX`, `isValidCaseLawSlug`, REST `searchCaseLawPrecedents` / `getCaseLawPrecedent` và MCP `searchPrecedents` / `getPrecedent`. |
| **SDK Python — Án lệ TANDTC (`sdks/python/`)** | [`#238`](https://github.com/DOS/Luat/issues/238) (PR `#244`) | **Shipped:** Bổ sung REST/MCP đồng bộ & bất đồng bộ `search_case_law_precedents` / `get_case_law_precedent`, `search_precedents` / `get_precedent`, kiểm tra slug và hằng số/TypedDict Án lệ. |
| **SDK Go & PHP — Án lệ TANDTC (`sdks/go/`, `sdks/php/`)** | [`#239`](https://github.com/DOS/Luat/issues/239) (PR `#246`) | **Shipped:** Bổ sung phương thức REST/MCP Án lệ, kiểm tra slug chặt chẽ, unit test (`-race`) và hook conformance `enableCaseLaw` cho cả Go và PHP. |
| **SDK .NET & Java/Kotlin — Án lệ TANDTC (`sdks/dotnet/`, `sdks/java/`)** | [`#240`](https://github.com/DOS/Luat/issues/240) (PR `#247`) | **Shipped:** Bổ sung mô hình dữ liệu, phương thức REST/MCP Án lệ, hàm kiểm tra slug và hook conformance `enableCaseLaw` trên C#/.NET 8+ và Java 17+. |
| **SDK Rust — Án lệ TANDTC (`sdks/rust/`)** | [`#241`](https://github.com/DOS/Luat/issues/241) (PR `#245`) | **Shipped:** Bổ sung phương thức REST/MCP Án lệ không phụ thuộc ngoài (`#![forbid(unsafe_code)]`), `is_valid_case_law_slug`, hằng số và hook conformance trên Rust 1.75+. |
| **Chuyển đổi đồng bộ (`29` REST / `16` MCP), Skill thứ 9 (`vn-precedent-research`), Conformance 7-SDK & chuẩn bị `0.16.0`** | [`#242`](https://github.com/DOS/Luat/issues/242) | **Shipped:** Đồng bộ `docs/openapi-v1.yaml` (29 thao tác / 26 đường dẫn), `mcp/tools.json` (16 công cụ), adapter công cụ AI & `mcp-test` trên TS/Python, `CANONICAL_MCP_TOOLS` trên Java/Rust, conformance 7-SDK (`scripts/run-conformance.mjs` với `enableCaseLaw: true`), `collections/**`, toàn bộ connector/thư mục, Agent Skill thứ 9 (`skills/vn-precedent-research/SKILL.md`), tài liệu song ngữ, `site/**` và toàn bộ 17+ điểm neo phiên bản lên `0.16.0`. |

---

### `v0.17.0` (2026-12-20) — Mẫu Tự động hóa Pháp lý (`n8n`, `Make.com`, `Zapier` & `GitHub Actions`)

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Mẫu n8n Tác động Pháp lý + Án lệ & Rủi ro Hóa đơn/Nhà cung cấp (`workflows/n8n/`)** | [`#249`](https://github.com/DOS/Luat/issues/249) (PR `#256`) | **Shipped:** Bổ sung `regulatory-impact-and-precedents-watch.workflow.json` (HMAC-SHA256 + chống trùng + tách VBHN + lọc `anle.toaan.gov.vn`) và `invoice-vendor-risk-webhook.workflow.json` (cổng MST/CCCD + fail-closed `HOLD`) kèm README song ngữ. |
| **Blueprint Make.com Tác động Pháp lý + Án lệ & Rủi ro Hóa đơn (`workflows/make/`)** | [`#250`](https://github.com/DOS/Luat/issues/250) (PR `#257`) | **Shipped:** Bổ sung `regulatory-impact-and-precedents-watch.blueprint.json` và `invoice-vendor-risk-check.blueprint.json` (`metadata.version: 1`, `escapeJSON`, `handleErrors: false`, nhánh fail-closed) kèm README song ngữ. |
| **Mẫu Zapier, CLI Schema & Code by Zapier (`workflows/zapier/`)** | [`#251`](https://github.com/DOS/Luat/issues/251) (PR `#255`) | **Shipped:** Bổ sung `legal-watch-precedents-zap.json`, `invoice-vendor-risk-zap.json`, `dos-law-zapier-cli-schema.json` và 2 script Node.js (`verify-webhook-and-enrich.js`, `check-invoice-vendor-risk.js`) kèm README song ngữ. |
| **GitHub Action Legal Watch Digest tái sử dụng (`actions/legal-watch-digest/`)** | [`#252`](https://github.com/DOS/Luat/issues/252) (PR `#258`) | **Shipped:** Bổ sung composite GitHub Action không phụ thuộc ngoài theo dõi hiệu lực văn bản, tác động pháp lý (tách VBHN) và Án lệ TANDTC với dry-run ngoại tuyến, `require-live`, chống SSRF và unit test. |
| **GitHub Action Vendor & Invoice Risk Gate & Mẫu Workflow (`actions/vendor-risk-gate/`, `workflows/github-actions/`)** | [`#253`](https://github.com/DOS/Luat/issues/253) (PR `#259`) | **Shipped:** Bổ sung composite GitHub Action kiểm soát danh sách MST & manifest CSV/JSON (chống path-traversal/symlink & SSRF, fail-closed) cùng 2 mẫu `weekly-legal-watch-digest.yml` và `pr-vendor-risk-and-citation-gate.yml`. |
| **Bộ kiểm thử Tự động hóa Wave `v0.17.0`, CI, Validator, Docs Portal & chuẩn bị `0.17.0`** | [`#254`](https://github.com/DOS/Luat/issues/254) | **Shipped:** Thêm `tests/workflows-legal-automation.test.mjs` và `tests/legal-automation-actions.test.mjs` (Node `vm` + mock loopback + subprocess), gắn vào `.github/workflows/ci.yml` & `scripts/validate-specs.mjs`, cập nhật tài liệu song ngữ & Docs Portal (`site/**`), và nâng toàn bộ 17+ điểm neo phiên bản lên `0.17.0`. |

---

### `v0.18.0` (2026-12-20) — Tiện ích IDE/Desktop & Giám sát Production (`VS Code`, `Raycast` & `OpenTelemetry`)

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Mẫu Extension VS Code / Cursor / Windsurf (`examples/vscode-extension/`)** | [`#261`](https://github.com/DOS/Luat/issues/261) (PR `#271`) | **Shipped:** Bổ sung starter ESM không phụ thuộc ngoài với 4 lệnh (`searchLaws`, `searchPrecedents`, `verifySelection`, `checkEffectiveness`), hover & chẩn đoán Canonical URI, lưu khóa `SecretStorage`, chặn SSRF/redirect, tách VBHN, lọc `anle.toaan.gov.vn` và 14 test ngoại tuyến. |
| **Mẫu Extension Raycast Quick-Lookup (`examples/raycast-extension/`)** | [`#262`](https://github.com/DOS/Luat/issues/262) (PR `#268`) | **Shipped:** Bổ sung lõi Node 22 ESM không phụ thuộc ngoài + mẫu TSX với 4 lệnh (`search-laws`, `search-precedents`, `check-vendor-risk`, `verify-citation`), kiểm tra MST/CCCD, chặn SSRF/redirect, fail-closed `HOLD`/`REFUSE` và 22 test ngoại tuyến. |
| **Mẫu OpenTelemetry TypeScript / Node.js (`examples/observability-otel-ts/`)** | [`#263`](https://github.com/DOS/Luat/issues/263) (PR `#267`) | **Shipped:** Bổ sung wrapper OTLP/HTTP JSON (`/v1/traces`, `/v1/metrics`) + W3C `traceparent` không phụ thuộc ngoài cho `@dos.ai/law`, thuộc tính `dos.law.*`, bộ tổng hợp metric p50/p95 & risk/evidence, ẩn bí mật/PII, chặn SSRF và mẫu adapter `@opentelemetry/api`. |
| **Mẫu OpenTelemetry Python (`examples/observability-otel-python/`)** | [`#264`](https://github.com/DOS/Luat/issues/264) (PR `#269`) | **Shipped:** Bổ sung wrapper OTLP/HTTP JSON + W3C `traceparent` bằng thư viện chuẩn Python 3.11+ & adapter transport cho `dos-law`, tổng hợp metric an toàn luồng, ẩn bí mật/PII, chặn SSRF/redirect và 10 bài `unittest` ngoại tuyến. |
| **Hướng dẫn OpenTelemetry & SLO song ngữ + Mẫu Go OTel (`docs/{,vi/}observability.md`, `examples/observability-otel-go/`)** | [`#265`](https://github.com/DOS/Luat/issues/265) (PR `#270`) | **Shipped:** Bổ sung quy ước ngữ nghĩa `dos.law.*` (29 thao tác REST, 16 công cụ MCP, 7 sự kiện webhook), SLO & PromQL, cấu hình OTel Collector và Go `http.RoundTripper` + OTLP exporter không phụ thuộc ngoài kiểm chứng bằng `go test -race`. |
| **Bộ kiểm thử Wave `v0.18.0`, CI, Validator, Docs Portal & chuẩn bị `0.18.0`** | [`#266`](https://github.com/DOS/Luat/issues/266) | **Shipped:** Thêm `tests/ide-desktop-and-observability.test.mjs`, gắn cả 5 bộ test starter mới vào `.github/workflows/ci.yml` & `scripts/validate-specs.mjs`, cập nhật tài liệu song ngữ & Docs Portal (`site/**`), và nâng toàn bộ 17+ điểm neo phiên bản lên `0.18.0`. |

---

### `v0.19.0` (2026-12-20) — Kết nối ERP Việt Nam & Nâng cấp Bot Chat Nội bộ (`MISA/Bravo`, `Odoo VN`, `Zalo OA`, `Slack/Lark`, `Telegram`)

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Adapter Webhook ERP MISA AMIS / meInvoice & Bravo (`examples/erp-misa-bravo-adapter/`)** | [`#273`](https://github.com/DOS/Luat/issues/273) (PR `#281`) | **Shipped:** Bổ sung bộ adapter Node.js 22+ không phụ thuộc ngoài kết nối MISA AMIS/meInvoice & Bravo 8R3 với `POST /v1/law/risk/invoice-check`, `POST /v1/law/risk/lookup` và `GET /v1/law/case-law`, chống SSRF/redirect, xác minh HMAC-SHA256 Legal Watch + chống trùng, fail-closed `HOLD`, lọc `anle.toaan.gov.vn` và test ngoại tuyến. |
| **Mẫu Odoo 17/18 Bản địa hóa Việt Nam (`l10n_vn`) (`examples/erp-odoo-vn/`)** | [`#274`](https://github.com/DOS/Luat/issues/274) (PR `#283`) | **Shipped:** Bổ sung cầu nối Python 3.11+ stdlib + mẫu addon Odoo `account.move` sàng lọc MST `res.partner`, cổng `action_post()` fail-closed `HOLD`, cảnh báo Chatter Legal Watch ký HMAC-SHA256 (tách VBHN + lọc `anle.toaan.gov.vn`), chống SSRF/redirect và bộ `unittest` ngoại tuyến. |
| **Nâng cấp Bot Zalo OA — `/anle`, `/mst`, `/hoadon` (`examples/zalo-oa-law-bot/`)** | [`#275`](https://github.com/DOS/Luat/issues/275) (PR `#279`) | **Shipped:** Nâng cấp bot Zalo OA bổ sung lệnh `/anle` (Án lệ TANDTC + `anle.toaan.gov.vn`), `/mst` (rủi ro doanh nghiệp) và `/hoadon` (rủi ro hóa đơn theo mốc ngày), cảnh báo fail-closed `HOLD`, ẩn bí mật và mở rộng test ngoại tuyến. |
| **Nâng cấp Bot Slack & Lark/Feishu — `/luat anle\|mst\|hoadon` (`examples/slack-lark-law-bot/`)** | [`#276`](https://github.com/DOS/Luat/issues/276) (PR `#282`) | **Shipped:** Nâng cấp bot hợp nhất Slack Block Kit & Lark Interactive Card với lệnh `/luat anle`, `/luat mst`, `/luat hoadon`, kiểm tra chặt `anle.toaan.gov.vn`, fail-closed `HOLD`, ẩn bí mật và mở rộng test ngoại tuyến. |
| **Nâng cấp Bot Telegram — `/anle`, `/mst`, `/hoadon` (`examples/telegram-law-bot/`)** | [`#277`](https://github.com/DOS/Luat/issues/277) (PR `#280`) | **Shipped:** Nâng cấp bot Telegram với lệnh `/anle`, `/mst`, `/hoadon`, kiểm tra chặt liên kết HTML `anle.toaan.gov.vn`, cảnh báo fail-closed `HOLD`, ẩn bí mật và mở rộng test ngoại tuyến. |
| **Bộ kiểm thử Wave `v0.19.0`, CI, Validator, Docs Portal & chuẩn bị `0.19.0`** | [`#278`](https://github.com/DOS/Luat/issues/278) | **Shipped:** Thêm `tests/erp-and-chat-bots.test.mjs`, gắn các bộ test ERP & cross-starter vào `.github/workflows/ci.yml` & `scripts/validate-specs.mjs`, cập nhật tài liệu song ngữ & Docs Portal (`site/**`), và nâng toàn bộ 17+ điểm neo phiên bản lên `0.19.0`. |

---

### `v0.20.0` (2026-12-20) — Biểu mẫu Pháp lý Chính thức (`DOS/DOS.AI#11333`), Kỹ năng thứ 10 & Đồng bộ CI GitBook

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **TypeScript SDK (`@dos.ai/law`) Biểu mẫu Pháp lý REST & MCP (`sdks/typescript/`)** | [`#289`](https://github.com/DOS/Luat/issues/289) (PR `#295`) | **Shipped:** Bổ sung `listTemplates`, `getTemplateById`, `searchTemplates`, `getTemplate`, `isValidTemplateId` và bộ lọc URL chính thức `*.gov.vn`/`vbpl.vn`/`quochoi.vn`. |
| **Python SDK (`dos-law`) Biểu mẫu Pháp lý Sync/Async REST & MCP (`sdks/python/`)** | [`#290`](https://github.com/DOS/Luat/issues/290) (PR `#297`) | **Shipped:** Bổ sung đồng bộ & bất đồng bộ `list_templates`, `get_template_by_id`, `search_templates`, `get_template`, kiểm tra ID chuẩn và lọc URL chính thức. |
| **Go & PHP SDKs Biểu mẫu Pháp lý REST & MCP (`sdks/go/`, `sdks/php/`)** | [`#291`](https://github.com/DOS/Luat/issues/291) (PR `#298`) | **Shipped:** Bổ sung `ListTemplates`, `GetTemplateByID`, `SearchTemplates`, `GetTemplate` cùng runner conformance cho Go & PHP với kiểm tra UTF-8 & URL chính thức. |
| **.NET & Java/Kotlin SDKs Biểu mẫu Pháp lý REST & MCP (`sdks/dotnet/`, `sdks/java/`)** | [`#292`](https://github.com/DOS/Luat/issues/292) (PR `#299`) | **Shipped:** Bổ sung phương thức REST/MCP có kiểu dữ liệu đầy đủ, runner conformance và bộ lọc URL chính thức cho C#/.NET và Java 17+. |
| **Rust SDK (`dos-law`) Biểu mẫu Pháp lý REST & MCP (`sdks/rust/`)** | [`#293`](https://github.com/DOS/Luat/issues/293) (PR `#296`) | **Shipped:** Bổ sung `#![forbid(unsafe_code)]` `list_templates`, `get_template_by_id`, `search_templates`, `get_template` và runner conformance. |
| **Đồng bộ hệ sinh thái (`31 REST / 18 MCP`), Kỹ năng thứ 10 (`vn-legal-templates`), CI GitBook & chuẩn bị `0.20.0`** | [`#294`](https://github.com/DOS/Luat/issues/294) | **Shipped:** Nâng OpenAPI (`31 thao tác / 28 đường dẫn`), `mcp/tools.json` (`18 công cụ`), conformance 7 SDK (`enableTemplates: true`), collections (`32 thao tác`), connectors, kỹ năng thứ 10, hướng dẫn GitBook VI/EN + CI sync (`tests/gitbook-docs-sync.test.mjs`), Docs Portal (`site/**`), và nâng toàn bộ 17+ điểm neo phiên bản lên `0.20.0`. |

---

### `v0.21.0` (2026-12-20) — Hợp nhất Nguồn duy nhất GitBook (`Luật VI` Live), CLI Biểu mẫu/Án lệ & Trình kiểm tra Docs Portal

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Hợp nhất nguồn duy nhất GitBook (`docs/en/`) & Xuất bản `Luật VI` Live** | [`#301`](https://github.com/DOS/Luat/issues/301) (PR `#306`) | **Shipped:** Thay cây trùng lặp `docs/docs/` bằng script tất định `scripts/sync-gitbook-docs.mjs` (`docs/` -> `docs/en/`), xuất bản `Luật VI` live trên `docs/gitbook-docs.yaml` và mở rộng `tests/gitbook-docs-sync.test.mjs`. |
| **TypeScript CLI `templates` & `precedents` + Bộ kiểm tra ngoại tuyến (`sdks/typescript/`)** | [`#302`](https://github.com/DOS/Luat/issues/302) (PR `#307`) | **Shipped:** Bổ sung `dos-law-check templates` (tra cứu/chi tiết, `--validate-id`, `--check-url`) và `dos-law-check precedents` (tra cứu/chi tiết, `--validate-slug`) kèm chống SSRF và ẩn bí mật. |
| **Python CLI `templates` & `precedents` + Bộ kiểm tra ngoại tuyến (`sdks/python/`)** | [`#303`](https://github.com/DOS/Luat/issues/303) (PR `#308`) | **Shipped:** Bổ sung đồng nhất 100% lệnh Python `dos-law-check templates` & `precedents`, bộ kiểm tra ngoại tuyến, kiểm soát xung đột cờ và ẩn bí mật. |
| **Docs Portal Đếm động, Liên kết `docs.luat.app` & Trình kiểm tra Mã biểu mẫu/URL chính thức (`site/`)** | [`#304`](https://github.com/DOS/Luat/issues/304) (PR `#309`) | **Shipped:** Tự động đọc số tuyến OpenAPI/công cụ MCP từ đặc tả, gắn liên kết `docs.luat.app` và bổ sung trình kiểm tra mã biểu mẫu & URL `*.gov.vn`/`vbpl.vn`/`quochoi.vn` phía trình duyệt. |
| **Wave `v0.21.0` CI GitBook, Đồng bộ Tài liệu CLI, Dựng lại Docs Portal & chuẩn bị `0.21.0`** | [`#305`](https://github.com/DOS/Luat/issues/305) | **Shipped:** Gắn `scripts/sync-gitbook-docs.mjs --check` vào CI, cập nhật hướng dẫn CLI `templates`/`precedents` song ngữ VI/EN, dựng lại `site/**` & `docs/en/**`, và nâng toàn bộ 17+ điểm neo phiên bản lên `0.21.0`. |

---

### `v0.22.0` (2026-12-20) — Tiện ích Trình duyệt Chrome & Edge Manifest V3 (`Luat.app`)

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Lõi nhận diện vùng chọn & Client REST v1 (`examples/browser-extension/src/`)** | [`#311`](https://github.com/DOS/Luat/issues/311) (PR `#318`) | **Shipped:** Module ESM không phụ thuộc ngoài: nhận diện 6 ý định, 9 tuyến REST v1, chống SSRF/redirect, tách biệt VBHN, lọc URL `*.gov.vn`/`anle.toaan.gov.vn` và cổng rủi ro fail-closed `classifyRiskGate`. |
| **Manifest V3, Biểu tượng PNG & Service Worker phi trạng thái (`examples/browser-extension/`)** | [`#312`](https://github.com/DOS/Luat/issues/312) (PR `#319`) | **Shipped:** `manifest.json` chuẩn MV3 (không `<all_urls>`, không khóa V2), bộ icon PNG 16/48/128, 5 menu ngữ cảnh bôi đen, xóa badge qua `chrome.alarms` và xử lý thông điệp phi trạng thái. |
| **Giao diện Side Panel & Options song ngữ VI/EN an toàn CSP/XSS (`examples/browser-extension/`)** | [`#313`](https://github.com/DOS/Luat/issues/313) (PR `#317`) | **Shipped:** Side Panel 4 tab & trang Cài đặt không inline script / không `innerHTML`, song ngữ VI/EN, cảnh báo tách biệt VBHN và banner rủi ro fail-closed `HOLD`/`REFUSE`. |
| **README song ngữ, Hồ sơ xuất bản `CHROMEWEBSTORE.md` & Script đóng gói (`examples/browser-extension/`)** | [`#314`](https://github.com/DOS/Luat/issues/314) (PR `#316`) | **Shipped:** Bộ hồ sơ Chrome Web Store / Edge Add-ons, giải trình quyền, chính sách quyền riêng tư và công cụ đóng gói `package-extension.mjs --dry-run --strict`. |
| **Wave `v0.22.0` Kiểm thử E2E, CI Wiring, Đồng bộ GitBook/Docs Portal & chuẩn bị `0.22.0`** | [`#315`](https://github.com/DOS/Luat/issues/315) | **Shipped:** Kết nối `core.mjs`/`api-client.mjs` vào `service-worker.mjs`, thêm `tests/browser-extension.test.mjs`, gắn CI & `validate-specs.mjs`, đồng bộ `docs/en/**` & `site/**` và nâng toàn bộ 17+ điểm neo phiên bản lên `0.22.0`. |

---

### `v0.23.0` (2026-12-20) — Hợp đồng mẫu Tuyển chọn & Xuất tệp `.docx` Nhị phân (`DOS/DOS.AI#11357`)

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **TypeScript SDK (`@dos.ai/law`) & CLI Hợp đồng mẫu + Xuất `.docx` (`sdks/typescript/`)** | [`#322`](https://github.com/DOS/Luat/issues/322) (PR `#328`) | **Shipped:** Bổ sung `downloadTemplateDocx`, `isValidCuratedTemplateId`, `isValidDocxDownloadPath`, kiểu dữ liệu hợp đồng mẫu và `dos-law-check templates --download-docx`. |
| **Python SDK (`dos-law`) Sync/Async & CLI Hợp đồng mẫu + Xuất `.docx` (`sdks/python/`)** | [`#323`](https://github.com/DOS/Luat/issues/323) (PR `#330`) | **Shipped:** Bổ sung đồng bộ & bất đồng bộ `download_template_docx`, ghi tệp `.docx` nguyên tử, lọc tên tệp chặt chẽ và CLI `--download-docx`. |
| **Go & PHP SDKs Hợp đồng mẫu + Xuất `.docx` (`sdks/go/`, `sdks/php/`)** | [`#324`](https://github.com/DOS/Luat/issues/324) (PR `#332`) | **Shipped:** Bổ sung `DownloadTemplateDocx` / `downloadTemplateDocx`, xử lý `Content-Disposition` RFC 6266 / RFC 5987, helper hợp đồng mẫu và runner conformance. |
| **.NET & Java/Kotlin SDKs Hợp đồng mẫu + Xuất `.docx` (`sdks/dotnet/`, `sdks/java/`)** | [`#325`](https://github.com/DOS/Luat/issues/325) (PR `#329`) | **Shipped:** Bổ sung `DownloadTemplateDocxAsync` / `downloadTemplateDocx`, `TemplateDocxDownload`, helper hợp đồng mẫu và runner conformance. |
| **Rust SDK (`dos-law`) & Tiện ích Trình duyệt Hợp đồng mẫu + Xuất `.docx` (`sdks/rust/`, `examples/browser-extension/`)** | [`#326`](https://github.com/DOS/Luat/issues/326) (PR `#331`) | **Shipped:** Bổ sung `#![forbid(unsafe_code)]` `download_template_docx` + runner conformance, đồng thời hỗ trợ nhận diện `curated:<slug>` & tải `.docx` trên tiện ích Chrome/Edge MV3. |
| **Wave `v0.23.0` Đồng bộ Hệ sinh thái (`32 REST / 29 đường dẫn`), Conformance `.docx` 7 SDK, GitBook & chuẩn bị `0.23.0`** | [`#327`](https://github.com/DOS/Luat/issues/327) | **Shipped:** Nâng OpenAPI v1 (`32 thao tác / 29 đường dẫn`, `GET /v1/law/templates/{id}/docx`), cập nhật `mcp/tools.json`, bật conformance 7 SDK (`enableCuratedDocx: true`), dựng lại `collections/**` & `site/**`, đồng bộ GitBook VI/EN (`docs/en/**`), và nâng toàn bộ 17+ điểm neo phiên bản + manifest tiện ích trình duyệt lên `0.23.0`. |

---

### `v0.24.0` (2026-12-20) — Biểu mẫu (`/bieumau`) & Hợp đồng mẫu `.docx` (`/hopdong`) trên 5 Chat Bot & 2 Bảng tính

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Zalo OA Law Bot `/bieumau` & `/hopdong` (`examples/zalo-oa-law-bot/`)** | [`#334`](https://github.com/DOS/Luat/issues/334) (PR `#340`) | **Shipped:** Bổ sung lệnh `/bieumau` & `/hopdong` kèm lọc URL `.gov.vn`/`vbpl.vn`/`quochoi.vn`, kiểm tra `curated:<slug>` và liên kết tải `.docx` ghim origin. |
| **Slack & Lark/Feishu Law Bot `/luat bieumau` & `/luat hopdong` (`examples/slack-lark-law-bot/`)** | [`#335`](https://github.com/DOS/Luat/issues/335) (PR `#343`) | **Shipped:** Bổ sung `/luat bieumau` & `/luat hopdong` hiển thị Block Kit / Interactive Card kèm lọc URL chính thức và liên kết tải `.docx`. |
| **Telegram Law Bot `/bieumau` & `/hopdong` (`examples/telegram-law-bot/`)** | [`#336`](https://github.com/DOS/Luat/issues/336) (PR `#341`) | **Shipped:** Bổ sung `/bieumau` & `/hopdong` hỗ trợ cắt chuỗi an toàn Unicode, định dạng HTML, lọc URL `.gov.vn` và liên kết `.docx`. |
| **Discord & Microsoft Teams Law Bots `/bieumau` & `/hopdong` (`examples/{discord,teams}-law-bot/`)** | [`#337`](https://github.com/DOS/Luat/issues/337) (PR `#342`) | **Shipped:** Bổ sung `/luat bieumau` & `/luat hopdong` (Discord Embeds) và `/bieumau` & `/hopdong` (Teams Adaptive Card v1.4) kèm ghim origin `.docx`. |
| **Google Sheets & Excel Office Scripts Biểu mẫu & Hợp đồng `.docx` (`examples/{google-sheets,excel-office-scripts}/`)** | [`#338`](https://github.com/DOS/Luat/issues/338) (PR `#344`) | **Shipped:** Bổ sung công thức `=DOS_LAW_TEMPLATES`, `=DOS_LAW_CONTRACT_DOCX`, workflow hàng loạt Excel `tra_cuu_bieu_mau` / `hop_dong_mau` và `templates.test.mjs`. |
| **Wave `v0.24.0` Kiểm thử đồng nhất đa Starter, CI Wiring, Đồng bộ GitBook/Docs Portal & chuẩn bị `0.24.0`** | [`#339`](https://github.com/DOS/Luat/issues/339) | **Shipped:** Thêm `tests/bots-and-spreadsheets-templates.test.mjs`, gắn CI, đồng bộ GitBook VI/EN (`docs/en/**`) & Docs Portal (`site/**`), và nâng toàn bộ 17+ điểm neo phiên bản + manifest bot & tiện ích trình duyệt lên `0.24.0`. |

---

### `v0.25.0` (2026-12-20) — Tìm kiếm trong danh mục `GET /catalog` (`q`) + cờ `degraded` trên cả 7 SDK & Cấu hình PO Gatekeeper `DOS.Me`

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **TypeScript SDK (`@dos.ai/law`) & CLI `GET /catalog` `q` + `degraded` (`sdks/typescript/`)** | [`#346`](https://github.com/DOS/Luat/issues/346) (PR `#352`) | **Shipped:** Bổ sung tham số `q` tự cắt khoảng trắng (`1..160` ký tự, bỏ qua chuỗi rỗng, chặn `>160` phía client), cờ `degraded?: boolean` và `dos-law-check catalog --q`. |
| **Python SDK (`dos-law`) Sync/Async & CLI `GET /catalog` `q` + `degraded` (`sdks/python/`)** | [`#347`](https://github.com/DOS/Luat/issues/347) (PR `#355`) | **Shipped:** Bổ sung `browse_catalog(..., q=...)` đồng bộ & bất đồng bộ (`CATALOG_QUERY_MAX_LENGTH = 160`), cờ `degraded` và CLI `--q`. |
| **Go & PHP SDKs `GET /catalog` `q` + `degraded` (`sdks/go/`, `sdks/php/`)** | [`#348`](https://github.com/DOS/Luat/issues/348) (PR `#354`) | **Shipped:** Bổ sung `Q`/`Degraded` (`CatalogQueryMaxLength = 160`) trên Go và `q`/`degraded` (`CATALOG_QUERY_MAX_LENGTH = 160`) trên PHP kèm runner conformance. |
| **.NET & Java/Kotlin SDKs `GET /catalog` `q` + `degraded` (`sdks/dotnet/`, `sdks/java/`)** | [`#349`](https://github.com/DOS/Luat/issues/349) (PR `#356`) | **Shipped:** Bổ sung `Q`/`Degraded` (`CatalogQueryMaxLength = 160`) trên .NET và `q`/`degraded` (`CATALOG_QUERY_MAX_LENGTH = 160`) trên Java kèm runner conformance. |
| **Rust SDK (`dos-law`) `GET /catalog` `q` + `degraded` (`sdks/rust/`)** | [`#350`](https://github.com/DOS/Luat/issues/350) (PR `#353`) | **Shipped:** Bổ sung `#![forbid(unsafe_code)]` kiểm tra/cắt `q` (`CATALOG_QUERY_MAX_LENGTH = 160`), cờ `degraded` và runner conformance. |
| **Ranh giới Migration DB liên repo `DOS/DOS.Me` `#3084`/`#3083` (`docs/product-owner-config.md`)** | [`#321`](https://github.com/DOS/Luat/issues/321) | **Shipped:** Áp dụng quy trình Self-Serve PR Gatekeeper (`DOS/DOS.Me#3084`) & tự phát hiện kiểm thử pgTAP (`DOS/DOS.Me#3083`), giữ nguyên ranh giới 0-DB Closed Core của `DOS/Luat` và cập nhật ghi chú phát hành OIDC theo tag. |
| **Wave `v0.25.0` Đồng bộ OpenAPI, Conformance 7 SDK (`enableCatalogQuery: true`), GitBook/Docs Portal & chuẩn bị `0.25.0`** | [`#351`](https://github.com/DOS/Luat/issues/351) | **Shipped:** Cập nhật `docs/openapi-v1.yaml` & `connectors/chatgpt/openapi-custom-gpt.json`, dựng lại `collections/**`, bật `enableCatalogQuery: true` trên `scripts/run-conformance.mjs`, đồng bộ `docs/en/**` & `site/**`, và nâng toàn bộ 17+ điểm neo phiên bản + manifest starter/extension lên `0.25.0`. |

---

### `v0.26.0` (2026-12-20) — Gói Tích hợp 18 Công cụ cho AI Agent Frameworks (LangGraph, AutoGen v0.4+, Haystack 2.x & Vercel AI SDK v6+)

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Starter LangGraph 18 công cụ có trạng thái (`examples/python/integration_langgraph.py`)** | [`#358`](https://github.com/DOS/Luat/issues/358) (PR `#366`) | **Shipped:** Đồ thị `StateGraph` 4 node không phụ thuộc ngoài (`research_laws_node`, `vbhn_and_risk_guard_node`, `precedents_and_templates_node`, `verify_citations_node`), đủ 18 công cụ MCP (13 Free + 5 Paid), `build_langgraph_mcp_config`, cổng `HOLD`/`REFUSE` & phê duyệt `subscribe_changes`, và `tests/test_integrations_langgraph.py`. |
| **Đội Đa Tác Tử Microsoft AutoGen v0.4+ 18 công cụ (`examples/python/integration_autogen.py`)** | [`#359`](https://github.com/DOS/Luat/issues/359) (PR `#365`) | **Shipped:** `AutoGenLawToolkit` bất đồng bộ tương thích `FunctionTool`, đội 3 vai trò `AutoGenLegalTeam` (`ResearcherAgent`, `CitationVerifierAgent`, `RiskAndTemplateAuditorAgent`), cấu hình `McpWorkbench` (`StreamableHttpServerParams`), tín hiệu `APPROVE`/`HOLD`/`REFUSE` và `tests/test_integrations_autogen.py`. |
| **Pipeline Legal GraphRAG deepset Haystack 2.x & `MCPToolset` (`examples/python/integration_haystack.py`)** | [`#360`](https://github.com/DOS/Luat/issues/360) (PR `#368`) | **Shipped:** `HaystackLawToolset`, 3 component `@component` GraphRAG (`DosLawRetrieverComponent`, `CitationVerificationGateComponent`, `RegulatoryAndTemplateComponent`), trình tạo `MCPToolset` (`StreamableHttpServerInfo`), phê duyệt ngoài luồng cho `subscribe_changes` và `tests/test_integrations_haystack.py`. |
| **Nâng cấp Vercel AI SDK v6+ `ToolLoopAgent` & `@ai-sdk/mcp` (`examples/typescript/integration-vercel-ai.ts`)** | [`#361`](https://github.com/DOS/Luat/issues/361) (PR `#367`) | **Shipped:** Nâng cấp lên AI SDK v6 (`ToolLoopAgent`, `Output.object()`, `stepCountIs(6)`, `tool({ description, inputSchema, execute })`, `toUIMessageStreamResponse()`, `@ai-sdk/mcp`), đủ 18 công cụ MCP, hậu kiểm `validateGroundedLegalAnswer` và `tests/vercel-ai-sdk-integration.test.mjs`. |
| **Bộ cấu hình Streamable HTTP MCP 18 công cụ (`connectors/agent-frameworks/`)** | [`#362`](https://github.com/DOS/Luat/issues/362) (PR `#364`) | **Shipped:** 4 manifest MCP Streamable HTTP (`langgraph-mcp.json`, `autogen-mcp-workbench.json`, `haystack-mcp-toolset.json`, `vercel-ai-sdk-mcp.json`), README song ngữ, chính sách phê duyệt `subscribe_changes` fail-closed và `tests/agent-frameworks-connectors.test.mjs`. |
| **Wave `v0.26.0` Hướng dẫn GitBook song ngữ, CI Wiring, Đồng bộ GitBook/Docs Portal & chuẩn bị `0.26.0`** | [`#363`](https://github.com/DOS/Luat/issues/363) | **Shipped:** Xuất bản hướng dẫn GitBook song ngữ EN/VI cho LangGraph, AutoGen v0.4+, Haystack 2.x & Vercel AI SDK v6+, gắn đủ 4 bộ test Stage A còn lại vào CI, đồng bộ `docs/en/**` & `site/**`, và nâng toàn bộ 17+ điểm neo phiên bản + manifest starter/connector/extension lên `0.26.0`. |

---

### `v0.27.0` (2026-12-20) — Đồng bộ `/danhmuc` & `GET /catalog` `q` (`1..160`) + Cảnh báo `degraded` trên 2 ERP Việt Nam & 5 Chat Bot

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **ERP Việt Nam `GET /catalog` `q` + `degraded` (`examples/erp-misa-bravo-adapter/`, `examples/erp-odoo-vn/`)** | [`#370`](https://github.com/DOS/Luat/issues/370) (PR `#379`) | **Shipped:** Bổ sung `browseCatalog()` & `GET /v1/erp/catalog` (MISA/Bravo) cùng `browse_catalog()` + banner Chatter chống XSS (Odoo VN) với kiểm tra `q` (`1..160`) trước khi gọi HTTP, đánh dấu VBHN không thay thế văn bản gốc và cảnh báo `degraded` (`Cache-Control: no-store`). |
| **Zalo OA Bot `/danhmuc` `q` + Cảnh báo `degraded` (`examples/zalo-oa-law-bot/`)** | [`#371`](https://github.com/DOS/Luat/issues/371) (PR `#377`) | **Shipped:** Bổ sung `/danhmuc` kiểm tra `q` (`1..160`) trước HTTP, bộ lọc nội tuyến, tách bạch VBHN và biểu ngữ cảnh báo `degraded` (`Cache-Control: no-store`). |
| **Slack & Lark/Feishu Bot `/luat danhmuc` `q` + Cảnh báo `degraded` (`examples/slack-lark-law-bot/`)** | [`#372`](https://github.com/DOS/Luat/issues/372) (PR `#378`) | **Shipped:** Bổ sung `/luat danhmuc` trên Slack Block Kit & Lark Interactive Cards với kiểm tra `q` (`1..160`) trước HTTP, tách bạch VBHN và biểu ngữ `degraded` (`Cache-Control: no-store`). |
| **Telegram Bot `/danhmuc` `q` + Cảnh báo `degraded` (`examples/telegram-law-bot/`)** | [`#373`](https://github.com/DOS/Luat/issues/373) (PR `#376`) | **Shipped:** Bổ sung `/danhmuc` định dạng HTML với kiểm tra `q` (`1..160`) trước HTTP, lưu ý VBHN, URL chính thức `.gov.vn` và biểu ngữ `degraded` (`Cache-Control: no-store`). |
| **Discord & Microsoft Teams Bots `/danhmuc` `q` + Cảnh báo `degraded` (`examples/discord-law-bot/`, `examples/teams-law-bot/`)** | [`#374`](https://github.com/DOS/Luat/issues/374) (PR `#380`) | **Shipped:** Bổ sung `/luat danhmuc` (Discord) & `/danhmuc` (Teams Adaptive Card v1.4) với kiểm tra `q` (`1..160`) trước HTTP, tách bạch VBHN và khung cảnh báo `degraded` (`Cache-Control: no-store`). |
| **Wave `v0.27.0` Bộ kiểm thử chéo ERP & Chat Bot, CI Wiring, Đồng bộ GitBook/Docs Portal & chuẩn bị `0.27.0`** | [`#375`](https://github.com/DOS/Luat/issues/375) | **Shipped:** Bổ sung `tests/erp-and-bots-catalog-q.test.mjs` cho đủ 2 ERP + 5 Chat Bot, gắn vào CI, đồng bộ GitBook `docs/en/**` & Docs Portal `site/**`, và nâng toàn bộ 17+ điểm neo phiên bản + manifest starter/connector/extension lên `0.27.0`. |

---

### `v0.28.0` (2026-12-20) — CLI `dos-law-check` không phụ thuộc ngoài cho Go, Rust & .NET SDKs

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Go SDK CLI `dos-law-check` (`sdks/go/cmd/dos-law-check`)** | [`#382`](https://github.com/DOS/Luat/issues/382) (PR `#386`) | **Shipped:** CLI Go không phụ thuộc ngoài (`doctor`, `mcp-test`, `templates`, `catalog`) với ẩn bí mật, kiểm tra URL/ID nghiêm ngặt, kiểm tra `.docx` `PK\x03\x04` và `main_test.go`. |
| **Rust SDK Binary `dos-law-check` (`sdks/rust/src/bin/dos-law-check.rs`)** | [`#383`](https://github.com/DOS/Luat/issues/383) (PR `#387`) | **Shipped:** Binary Rust không phụ thuộc crate ngoài (`#![forbid(unsafe_code)]`) với đủ `doctor`, `mcp-test`, `templates`, `catalog`, ẩn bí mật trên mọi đường lỗi và `tests/cli_tests.rs`. |
| **.NET SDK Global Tool `Dos.Law.Cli` (`sdks/dotnet/src/Dos.Law.Cli/`)** | [`#384`](https://github.com/DOS/Luat/issues/384) (PR `#388`) | **Shipped:** Công cụ toàn cục .NET 8+ `dos-law-check` không phụ thuộc ngoài với đủ `doctor`, `mcp-test`, `templates`, `catalog`, ẩn bí mật và `tests/Dos.Law.Cli.Tests/`. |
| **Wave `v0.28.0` Kiểm thử chéo CLI Go/Rust/.NET, CI & Validator Wiring, Đồng bộ Docs & chuẩn bị `0.28.0`** | [`#385`](https://github.com/DOS/Luat/issues/385) | **Shipped:** Bổ sung `tests/cli-go-rust-dotnet-parity.test.mjs`, gắn kiểm thử CLI .NET & chéo 3 CLI vào CI, bổ sung `Dos.Law.Cli.csproj` vào `validate-package-manifests.mjs` (18 điểm neo), đồng bộ GitBook `docs/en/**` & Docs Portal `site/**`, và nâng toàn bộ phiên bản lên `0.28.0`. |

---

### `v0.29.0` (2026-12-20) — Hoàn thiện 7/7 SDK chính thức có CLI `dos-law-check` không phụ thuộc ngoài (PHP & Java/Kotlin)

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **PHP SDK CLI `dos-law-check` (`sdks/php/bin/dos-law-check`, `src/Cli.php`)** | [`#390`](https://github.com/DOS/Luat/issues/390) (PR `#394`) | **Shipped:** CLI PHP 8.2+ không phụ thuộc ngoài (`doctor`, `mcp-test`, `templates`, `catalog`) với ẩn bí mật, Composer `bin` + `src/Autoload.php`, kiểm tra `.docx` `PK\x03\x04` và `tests/cli_test.php`. |
| **Java / Kotlin SDK `DosLawCheckCli` (`sdks/java/src/main/java/ai/dos/law/DosLawCheckCli.java`)** | [`#391`](https://github.com/DOS/Luat/issues/391) (PR `#393`) | **Shipped:** CLI Java 17+ / Kotlin không phụ thuộc ngoài (`doctor`, `mcp-test`, `templates`, `catalog`) với ẩn bí mật, loopback mock `HttpServer` tích hợp và `CliTestRunner`. |
| **Wave `v0.29.0` Kiểm thử chéo CLI PHP & Java, CI Wiring, Tài liệu song ngữ 7/7 CLI & chuẩn bị `0.29.0`** | [`#392`](https://github.com/DOS/Luat/issues/392) | **Shipped:** Bổ sung `tests/cli-php-java-parity.test.mjs`, gắn kiểm thử CLI PHP/Java, `javadoc` & kiểm thử chéo vào CI, cập nhật tài liệu song ngữ mừng **7/7 SDK chính thức** đều có CLI `dos-law-check`, đồng bộ GitBook `docs/en/**` & Docs Portal `site/**`, và nâng toàn bộ 18 điểm neo & manifest lên `0.29.0`. |

---

### `v0.30.0` (2026-12-21) — 5 Bộ khởi tạo Ứng dụng Web Full-Stack không phụ thuộc ngoài (Next.js, Nuxt, SvelteKit, FastAPI & Django 5)

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Next.js App Router Full-Stack Starter (`examples/nextjs-app/`)** | [`#397`](https://github.com/DOS/Luat/issues/397) (PR `#405`) | **Shipped:** Bộ khởi tạo `@dos.ai/law` không phụ thuộc 3P với đủ 6 tuyến `/api/law/*`, `DOS_API_KEY` phía server, webhook HMAC + replay cache, `degraded` `Cache-Control: no-store`, nhãn VBHN, CSP/nosniff và `adapters/app/**`. |
| **Nuxt 3/4 Nitro Full-Stack Starter (`examples/nuxt-app/`)** | [`#398`](https://github.com/DOS/Luat/issues/398) (PR `#406`) | **Shipped:** Bộ khởi tạo Nitro `@dos.ai/law` với đủ 6 tuyến `/api/law/*`, webhook HMAC + replay cache, `degraded` `Cache-Control: no-store`, nhãn VBHN, CSP/nosniff và `adapters/server/api/law/[...path].ts.example`. |
| **SvelteKit 2 Full-Stack Starter (`examples/sveltekit-app/`)** | [`#399`](https://github.com/DOS/Luat/issues/399) (PR `#403`) | **Shipped:** Bộ khởi tạo SvelteKit 2 `@dos.ai/law` với đủ 6 tuyến `/api/law/*`, webhook HMAC + replay cache, `degraded` `Cache-Control: no-store`, nhãn VBHN, CSP/nosniff và `adapters/src/routes/**`. |
| **FastAPI Full-Stack Starter (`examples/fastapi-app/`)** | [`#400`](https://github.com/DOS/Luat/issues/400) (PR `#407`) | **Shipped:** Lõi Python 3.11+ stdlib `dos-law` + `adapters/main.py.example` FastAPI với đủ 6 tuyến `/api/law/*`, webhook HMAC + replay cache, `degraded` `Cache-Control: no-store`, nhãn VBHN và CSP/nosniff. |
| **Django 5 Full-Stack Starter (`examples/django-app/`)** | [`#401`](https://github.com/DOS/Luat/issues/401) (PR `#404`) | **Shipped:** Lõi Python 3.11+ stdlib `dos-law` + `adapters/{views,urls,settings_snippet}.py.example` với đủ 6 tuyến `/api/law/*`, webhook HMAC + replay cache, `degraded` `Cache-Control: no-store`, nhãn VBHN và CSP/nosniff. |
| **Wave `v0.30.0` Kiểm thử chéo 5 Web Starters, CI Wiring, Hướng dẫn GitBook/Docs Portal song ngữ & chuẩn bị `0.30.0`** | [`#402`](https://github.com/DOS/Luat/issues/402) | **Shipped:** Bổ sung `tests/fullstack-web-starters.test.mjs`, gắn cả 5 starter vào `.github/workflows/ci.yml`, xuất bản `docs/{,vi/}ecosystem/web-starters.md`, đồng bộ GitBook `docs/en/**` & Docs Portal `site/**`, và nâng toàn bộ 18 điểm neo & manifest lên `0.30.0`. |

---

### `v0.31.0` (2026-12-21) — Bộ Phát hiện Trôi Schema, Ma trận Smoke Prod/Beta, Kiểm toán Ma trận 7 SDK/7 CLI & Workflow Gia cố Bảo mật

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Bộ Phát hiện Trôi Schema Tự động (`scripts/detect-schema-drift.mjs`)** | [`#409`](https://github.com/DOS/Luat/issues/409) | **Shipped:** Bộ phát hiện drift 3 chế độ không phụ thuộc ngoài (`--internal` nhất quán 4 chiều, `--live-openapi`/`--live-mcp` đối chiếu gateway, `--upstream-policy` đọc chỉ đọc `policy.go`) với mã thoát `--fail-on-drift`/`--strict-breaking`, ẩn bí mật và `tests/schema-drift-detector.test.mjs`. |
| **Ma trận Smoke Hợp đồng Đa môi trường Prod/Beta (`scripts/smoke-live-contract.mjs`)** | [`#410`](https://github.com/DOS/Luat/issues/410) | **Shipped:** Nâng cấp kiểm thử smoke trực tiếp với `--env-matrix prod,beta`, `--targets`, thăm dò REST chỉ đọc chuyên sâu (`/catalog` `degraded` `Cache-Control: no-store`, `q > 160`, `anle.toaan.gov.vn`, `.docx`, `EvidencePack`) và 6 thăm dò MCP chỉ đọc chặn cứng `subscribe_changes`. |
| **Bộ Kiểm toán Ma trận Hợp đồng 7 SDK & 7 CLI (`scripts/verify-sdk-contract-matrix.mjs`)** | [`#412`](https://github.com/DOS/Luat/issues/412) | **Shipped:** Bộ kiểm toán không phụ thuộc ngoài xác minh cả 7 SDK chính thức và 7 CLI `dos-law-check` theo 13 nhóm endpoint REST, 18 công cụ MCP, `CATALOG_QUERY_MAX_LENGTH = 160`, hàm VBHN, 3 header webhook và URL chuẩn `api.dos.ai` (`tests/sdk-contract-matrix.test.mjs`). |
| **Wave `v0.31.0` Workflow Gia cố, CI Wiring, Tài liệu Kiểm thử Hợp đồng song ngữ & chuẩn bị `0.31.0`** | [`#411`](https://github.com/DOS/Luat/issues/411) | **Shipped:** Nâng cấp `.github/workflows/contract-smoke.yml`, bổ sung `.github/workflows/schema-drift.yml` & `tests/contract-workflows.test.mjs`, gắn kiểm tra vào `.github/workflows/ci.yml`, xuất bản `docs/{,vi/}contract-testing.md`, đồng bộ GitBook `docs/en/**` & Docs Portal `site/**`, và nâng toàn bộ 18 điểm neo & manifest lên `0.31.0`. |

---

### `v0.32.0` (2026-12-21) — 4 Bộ khởi tạo Di động & Edge Runtime không phụ thuộc ngoài (React Native/Expo, Flutter/Dart 3, Cloudflare Workers & Deno Deploy)

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **React Native / Expo Mobile Starter (`examples/react-native-expo/`)** | [`#417`](https://github.com/DOS/Luat/issues/417) (PR `#425`) | **Shipped:** Mobile BFF/Free-tier client dùng `@dos.ai/law` không phụ thuộc 3P, chặn cứng khóa `dos_sk_` trước HTTP, lọc cổng `https://anle.toaan.gov.vn/`, nhãn VBHN, LRU+TTL cache bỏ qua `degraded` / `no-store` và tệp `adapters/*.example`. |
| **Flutter / Dart 3 Mobile Starter (`examples/flutter-dart/`)** | [`#418`](https://github.com/DOS/Luat/issues/418) (PR `#426`) | **Shipped:** Client Dart 3 stdlib thuần (`pubspec.yaml` 0 thư viện ngoài, chạy `dart analyze` & kiểm thử ngoại tuyến), chặn cứng khóa `dos_sk_`, lọc `anle.toaan.gov.vn`, tách biệt VBHN, LRU+TTL cache bỏ qua `degraded` / `no-store` và tệp `adapters/lib/**.example`. |
| **Cloudflare Workers Edge BFF & Webhook Starter (`examples/cloudflare-workers/`)** | [`#419`](https://github.com/DOS/Luat/issues/419) (PR `#424`) | **Shipped:** Edge BFF thuần Web Standards (0 import `node:*`, `dependencies: {}`) với 6 tuyến `/api/law/*` + `/health`, xác minh webhook Web Crypto `crypto.subtle` HMAC-SHA256, replay cache tương thích KV, `degraded` `Cache-Control: no-store`, CSP + nosniff và `wrangler.jsonc` Logs + Traces. |
| **Deno Deploy Edge BFF & Webhook Starter (`examples/deno-deploy/`)** | [`#420`](https://github.com/DOS/Luat/issues/420) (PR `#423`) | **Shipped:** Edge BFF thuần Web Standards (`deno.json` `"lock": false`, 0 import `node:*`) với 6 tuyến `/api/law/*` + `/health`, xác minh webhook Web Crypto `crypto.subtle` HMAC-SHA256, replay cache tương thích Deno KV, `degraded` `Cache-Control: no-store`, CSP + nosniff và giao diện xem trước chống XSS. |
| **Wave `v0.32.0` Kiểm thử chéo Mobile & Edge, CI Wiring, Hướng dẫn GitBook/Docs Portal song ngữ & chuẩn bị `0.32.0`** | [`#421`](https://github.com/DOS/Luat/issues/421) | **Shipped:** Bổ sung `tests/mobile-and-edge-starters.test.mjs`, gắn cả 4 starter (`tsc --noEmit`, npm test, `dart analyze`/test, `deno check`/test) vào `.github/workflows/ci.yml`, xuất bản `docs/{,vi/}ecosystem/mobile-and-edge.md`, đồng bộ GitBook `docs/en/**` & Docs Portal `site/**`, và nâng toàn bộ 18 điểm neo & manifest lên `0.32.0`. |

---

### `v0.33.0` (2026-12-21) — Hướng dẫn Tương tác, 4 Mẫu Cloud Sandbox (StackBlitz/CodeSandbox) & 4 Kịch bản Demo Playwright

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **4 Mẫu Cloud Sandbox 1-Chạm StackBlitz & CodeSandbox (`examples/sandbox-templates/`)** | [`#428`](https://github.com/DOS/Luat/issues/428) (PR `#433`) | **Shipped:** 4 mẫu Node 22+ ESM không phụ thuộc 3P (`legal-search-ts`, `webhook-verifier-ts`, `mcp-agent-inspector`, `templates-and-vbhn`) kèm `catalog.json`, `.stackblitzrc`, `sandbox.config.json`, chế độ loopback `--mock`, bảo mật URL/ẩn bí mật và `tests/sandboxes.test.mjs`. |
| **Kịch bản Demo Playwright & Trình chạy Kiểm chứng Ngoại tuyến (`examples/playwright-demos/`)** | [`#429`](https://github.com/DOS/Luat/issues/429) (PR `#432`) | **Shipped:** Máy chủ demo loopback không phụ thuộc ngoài (`src/demo-server.mjs`), trình chạy xác định `src/walkthrough-runner.mjs` (`--markdown`/`--json`), 4 kịch bản `scenarios/01..04-*.spec.mjs.example` quay video/trace Playwright và `tests/playwright-demos.test.mjs`. |
| **Hướng dẫn Tương tác & Khởi chạy Cloud Sandbox trên Docs Portal (`site/`)** | [`#430`](https://github.com/DOS/Luat/issues/430) (PR `#434`) | **Shipped:** Mục song ngữ VI/EN `#interactive-walkthroughs` trong `site/index.html` & `site/app.js` với 4 kịch bản từng bước, mô phỏng dry-run ngoại tuyến và liên kết 1-chạm tới StackBlitz, CodeSandbox & Playwright. |
| **Wave `v0.33.0` Kiểm thử Toàn vẹn Liên kết, CI Wiring, Hướng dẫn GitBook song ngữ & chuẩn bị `0.33.0`** | [`#431`](https://github.com/DOS/Luat/issues/431) | **Shipped:** Bổ sung `tests/walkthroughs-and-sandboxes.test.mjs`, gắn cả 3 bộ kiểm thử vào `.github/workflows/ci.yml`, xuất bản `docs/{,vi/}ecosystem/interactive-walkthroughs.md`, đồng bộ GitBook `docs/en/**` & Docs Portal `site/**`, và nâng toàn bộ 18 điểm neo & manifest lên `0.33.0`. |

### `v0.34.0` (2026-12-21) — Tra cứu Mã HS & Biểu thuế FTA Việt Nam (35 REST / 32 Đường dẫn / 20 Công cụ MCP & 7 SDK)

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **OpenAPI v1 (`35 thao tác / 32 đường dẫn`), MCP (`20 công cụ`) & Đồng bộ 7 SDK Mã HS/FTA** | [`#441`](https://github.com/DOS/Luat/issues/441) (PR `#447`) | **Shipped:** Bổ sung `GET /hs-codes`, `GET /hs-codes/{code}`, `POST /hs-codes/calculate`, `search_hs_codes` và `get_hs_tariff` phủ 21 biểu thuế chuẩn (MFN/NORMAL/EXPORT/VAT/SCT + 16 FTA), hoàn thiện đủ 7 SDK (`#442`–`#446`), xuất bản `docs/{,vi/}luat-app/ma-hs-va-bieu-thue-fta.md` và phát hành `v0.34.0`. |

### `v0.35.0` (2026-12-22) — Kỹ năng thứ 11 (`vn-hs-tariff`), CLI `dos-law-check hs`, Kịch bản 6 & Miễn trừ Tư vấn Chuyên môn

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Khuyến cáo Miễn trừ Tư vấn Pháp lý/Thuế Song ngữ cho Store & Danh bạ MCP** | [`#449`](https://github.com/DOS/Luat/issues/449) (PR `#455`) | **Shipped:** Bổ sung khuyến cáo miễn trừ chuẩn EN/VI trên các connector, danh bạ MCP và kỹ năng thuế/hóa đơn/HS, bảo vệ bởi `tests/store-disclaimers.test.mjs`. |
| **CLI Tra cứu Mã HS & Tính thuế (`dos-law-check hs`)** | [`#450`](https://github.com/DOS/Luat/issues/450) (PR `#456`) | **Shipped:** Bổ sung lệnh con `dos-law-check hs search`, `hs detail`, `hs calc` cho CLI TypeScript (`@dos.ai/law`) và Python (`dos-law`) kèm kiểm thử ngoại tuyến/loopback. |
| **Kịch bản 6 HS/FTA & Hàm Google Sheets / Excel Office Scripts HS** | [`#451`](https://github.com/DOS/Luat/issues/451) (PR `#457`) | **Shipped:** Bổ sung Kịch bản 6 Postman/Insomnia/Bruno (`Tra cứu Mã HS & Biểu thuế FTA`), hàm Google Sheets (`=DOS_LAW_HS_SEARCH`, `=DOS_LAW_HS_DETAIL`, `=DOS_LAW_HS_CALCULATE`) & Excel Office Scripts HS, và `tests/hs-spreadsheets-and-scenarios.test.mjs`. |
| **Kỹ năng thứ 11 (`vn-hs-tariff`), Đồng bộ Ruleset, Gắn CI & Chuẩn bị `0.35.0`** | [`#453`](https://github.com/DOS/Luat/issues/453), [`#458`](https://github.com/DOS/Luat/issues/458) | **Shipped:** Đồng bộ required checks với Ruleset `#30191680` (PR `#454`), bổ sung `skills/vn-hs-tariff/SKILL.md`, nâng hệ sinh thái `10 -> 11 Agent Skills`, gắn kiểm thử mới vào `.github/workflows/ci.yml`, đồng bộ `docs/en/**` & `site/**`, và nâng toàn bộ 18 điểm neo & manifest lên `0.35.0`. |

### `v0.36.0` (2026-12-22) — Đồng bộ 7/7 CLI `dos-law-check hs`, 5 Bot, 3 Extension, 2 ERP, 3 Workflow & Docs Portal HS/FTA Inspector

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **CLI `dos-law-check hs` cho Go, Rust & .NET** | [`#461`](https://github.com/DOS/Luat/issues/461) (PR `#467`) | **Shipped:** Bổ sung `dos-law-check hs` (`search`, `detail`, `calc`, `--normalize`) cho CLI Go, Rust và .NET kèm kiểm thử đầy đủ. |
| **CLI `dos-law-check hs` cho PHP & Java/Kotlin (Đủ 7/7 CLI)** | [`#462`](https://github.com/DOS/Luat/issues/462) (PR `#466`) | **Shipped:** Bổ sung `dos-law-check hs` (`search`, `detail`, `calc`, `--normalize`) cho CLI PHP và Java/Kotlin, hoàn tất đồng bộ 7/7 CLI chính thức. |
| **Nhận diện Mã HS & Biểu thuế FTA trên 3 Extension** | [`#460`](https://github.com/DOS/Luat/issues/460) (PR `#468`) | **Shipped:** Bổ sung chuẩn hóa Mã HS, tra cứu 21 biểu thuế FTA và khuyến cáo miễn trừ song ngữ trên Chrome/Edge, VS Code và Raycast. |
| **Lệnh `/hs` (`/luat hs`) trên 5 Chat Bot** | [`#463`](https://github.com/DOS/Luat/issues/463) (PR `#470`) | **Shipped:** Bổ sung tra cứu Mã HS & Biểu thuế FTA cùng khuyến cáo miễn trừ trên Zalo OA, Slack/Lark, Telegram, Discord và Microsoft Teams. |
| **Tra cứu Mã HS & Thuế Hải quan trên 2 ERP & 3 Bộ Workflow No-Code** | [`#464`](https://github.com/DOS/Luat/issues/464) (PR `#469`) | **Shipped:** Bổ sung tra cứu Mã HS & thuế XNK/FTA trên MISA/Bravo ERP, Odoo 17/18 VN, n8n, Make.com và Zapier kèm khuyến cáo miễn trừ song ngữ. |
| **Docs Portal HS/FTA Inspector Ngoại tuyến, Kiểm thử chéo, Gắn CI & `0.36.0`** | [`#465`](https://github.com/DOS/Luat/issues/465) | **Shipped:** Bổ sung `#hs-fta-inspector` chạy 100% cục bộ trên `site/`, thêm `tests/hs-ecosystem-parity.test.mjs`, nâng `verify-sdk-contract-matrix.mjs` lên 5/5 lệnh CLI, gắn CI, đồng bộ `docs/en/**` & `site/**`, và nâng toàn bộ 18 điểm neo & manifest lên `0.36.0`. |

### `v0.37.0` (2026-12-23) — Thủ tục hành chính Việt Nam (TTHC — 37 REST / 34 Đường dẫn / 22 Công cụ MCP, Kỹ năng thứ 12 & 7 SDK)

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **OpenAPI v1 (`37 thao tác / 34 đường dẫn`), MCP (`22 công cụ`), Kỹ năng thứ 12 (`vn-admin-procedures`) & 7 SDK TTHC** | [`#472`](https://github.com/DOS/Luat/issues/472)–[`#477`](https://github.com/DOS/Luat/issues/477) (PR `#478`–`#483`) | **Shipped:** Bổ sung `GET /procedures`, `GET /procedures/{codeOrSlug}`, `search_procedures` và `get_procedure` cho 7.145 thủ tục DVCQG kèm Cảnh báo độ trễ căn cứ pháp lý, hoàn thiện đủ 7 SDK + conformance 7/7, thêm kỹ năng thứ 12 `skills/vn-admin-procedures/SKILL.md`, xuất bản `docs/{,vi/}luat-app/*` và phát hành `v0.37.0`. |

### `v0.38.0` (2026-12-23) — Microsoft Word Add-in, Đồng bộ 7/7 CLI `procedures`, 5 Bot `/thutuc`, 3 Extension, Kịch bản 7 / Sheets / Excel / 3 Workflow & Docs Portal TTHC Inspector

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Microsoft Word Add-in Starter cho Pháp chế Doanh nghiệp (`examples/word-addin/`)** | [`#487`](https://github.com/DOS/Luat/issues/487) (PR `#497`) | **Shipped:** Bộ khởi tạo Office.js không phụ thuộc ngoài hỗ trợ kiểm chứng trích dẫn hợp đồng, tra cứu rủi ro MST đối tác và tra cứu TTHC với huy hiệu fail-closed, 0 `innerHTML` và khuyến cáo miễn trừ song ngữ. |
| **Đồng bộ 7/7 CLI `dos-law-check procedures` (`Go`, `Rust`, `.NET`, `PHP`, `Java/Kotlin`)** | [`#489`](https://github.com/DOS/Luat/issues/489) (PR `#494`) | **Shipped:** Bổ sung `dos-law-check procedures` (`--validate-code`, `search`, `detail`, `--mock`) cho CLI Go, Rust, .NET, PHP và Java/Kotlin, hoàn tất đồng bộ 7/7 CLI chính thức. |
| **Nhận diện & Tra cứu TTHC DVCQG trên 3 Extension** | [`#490`](https://github.com/DOS/Luat/issues/490) (PR `#493`) | **Shipped:** Bổ sung nhận diện URL `https://dichvucong.gov.vn/`, kiểm tra `ProcedureCodeOrSlug`, tra cứu TTHC và khuyến cáo miễn trừ song ngữ trên Chrome/Edge, VS Code và Raycast. |
| **Lệnh `/thutuc` (`/luat thutuc`) trên 5 Chat Bot** | [`#488`](https://github.com/DOS/Luat/issues/488) (PR `#495`) | **Shipped:** Bổ sung tra cứu TTHC, thành phần hồ sơ và cảnh báo độ trễ căn cứ pháp lý trên Zalo OA, Slack/Lark, Telegram, Discord và Microsoft Teams. |
| **Kịch bản 7 Kiểm toán TTHC, Hàm Sheets/Excel & 3 Bộ Workflow n8n/Make/Zapier** | [`#491`](https://github.com/DOS/Luat/issues/491) (PR `#496`) | **Shipped:** Bổ sung Kịch bản 7 trên Bruno/Postman/Insomnia, hàm TTHC trên Google Sheets & Excel Office Scripts, cùng mẫu cảnh báo độ trễ TTHC cho n8n, Make.com và Zapier. |
| **Docs Portal TTHC Inspector Ngoại tuyến, Kiểm thử chéo, Gắn CI & `0.38.0`** | [`#492`](https://github.com/DOS/Luat/issues/492) | **Shipped:** Bổ sung `#tthc-inspector` chạy 100% cục bộ trên `site/`, thêm `tests/tthc-ecosystem-parity.test.mjs`, nâng `verify-sdk-contract-matrix.mjs` lên 6/6 lệnh CLI, gắn CI, đồng bộ `docs/en/**` & `site/**`, và nâng toàn bộ 18 điểm neo & manifest lên `0.38.0`. |

### `v0.39.0` (2026-12-23) — Playbook Pháp chế Doanh nghiệp trên Word Add-in & Đồng bộ 100% HS/TTHC trên Web, Mobile, Edge, ERP & Cloud Sandbox

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Playbook Pháp chế Doanh nghiệp (JSON Ruleset) & Checklist Redline trên Microsoft Word Add-in** | [`#499`](https://github.com/DOS/Luat/issues/499) (PR `#509`) | **Shipped:** Bổ sung bộ quy tắc Playbook pháp chế xác định (Thương mại, Lao động, SaaS/PDPA 91/2025, NDA, bẫy phạt >8% Luật Thương mại) + checklist redline trên `examples/word-addin/` và `skills/vn-contract-review/SKILL.md` với 0 `innerHTML` và miễn trừ song ngữ. |
| **Tuyến Tra cứu Mã HS/FTA & TTHC trên 5 Bộ khởi tạo Web Full-Stack** | [`#500`](https://github.com/DOS/Luat/issues/500) (PR `#508`) | **Shipped:** Bổ sung các tuyến `/api/law/hs-codes*` và `/api/law/procedures*` kèm kiểm tra đầu vào, `Cache-Control: no-store`, cảnh báo độ trễ và miễn trừ song ngữ trên Next.js, Nuxt, SvelteKit, FastAPI và Django. |
| **Hỗ trợ Mã HS/FTA & TTHC trên 4 Bộ khởi tạo Di động & Edge** | [`#501`](https://github.com/DOS/Luat/issues/501) (PR `#507`) | **Shipped:** Bổ sung tra cứu Mã HS/FTA và TTHC DVCQG kèm chặn `dos_sk_`, lọc URL `dichvucong.gov.vn` và miễn trừ song ngữ trên React Native/Expo, Flutter/Dart 3, Cloudflare Workers và Deno Deploy. |
| **Tra cứu TTHC & Cảnh báo Độ trễ Căn cứ Pháp lý trên 2 ERP Việt Nam** | [`#502`](https://github.com/DOS/Luat/issues/502) (PR `#505`) | **Shipped:** Bổ sung tra cứu TTHC & cảnh báo độ trễ căn cứ pháp lý fail-closed trên bộ khởi tạo MISA/Bravo và Odoo 17/18 VN. |
| **Cloud Sandboxes (22 Công cụ MCP) & Kịch bản Playwright 5 (`HS Tariff & TTHC Drift`)** | [`#503`](https://github.com/DOS/Luat/issues/503) (PR `#506`) | **Shipped:** Nâng cấp `mcp-agent-inspector` lên 22 công cụ MCP (10 lệnh đọc an toàn) và bổ sung Kịch bản Playwright 5 (`05-hs-and-tthc.spec.mjs.example`) cùng tuyến máy chủ demo HS/TTHC. |
| **Kịch bản 5 trên Docs Portal, Đồng bộ GitBook Song ngữ & Chuẩn bị `0.39.0`** | [`#504`](https://github.com/DOS/Luat/issues/504) | **Shipped:** Tích hợp Kịch bản 5 (`hs-and-tthc`) vào `#interactive-walkthroughs` trên `site/` kèm khuyến cáo miễn trừ song ngữ, đồng bộ `docs/en/**` & `site/**`, và nâng toàn bộ 18 điểm neo & manifest lên `0.39.0`. |

### `v0.40.0` (2026-12-23) — Đồng bộ 100% 22 Công cụ MCP trên 9 AI Agent Frameworks, 5 Enterprise Starters, 3 OpenTelemetry Starters & GitHub Actions

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Nâng cấp 4 Bộ khởi tạo AI Agent lên 22 Công cụ MCP (`LangGraph`, `AutoGen v0.4+`, `Haystack 2.x`, `Vercel AI SDK v6+`)** | [`#511`](https://github.com/DOS/Luat/issues/511) (PR `#519`) | **Shipped:** Nâng cấp cả 4 bộ khởi tạo lên đủ 22 công cụ `MCP 2025-03-26` (`search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure`) kèm làm giàu HS/TTHC tùy chọn, cảnh báo độ trễ và khuyến cáo miễn trừ song ngữ bắt buộc. |
| **Nâng cấp 5 Bộ khởi tạo AI Agent lên 22 Công cụ MCP (`CrewAI`, `LlamaIndex`, `Google ADK`, `PydanticAI`, `Claude Agent SDK`)** | [`#512`](https://github.com/DOS/Luat/issues/512) (PR `#517`) | **Shipped:** Nâng cấp cả 5 bộ khởi tạo còn lại lên đủ 22 công cụ `MCP 2025-03-26` kèm kiểm thử loopback ngoại tuyến xác định. |
| **Bộ bảo vệ Mã HS/FTA & Độ trễ Căn cứ Pháp lý TTHC trên 5 Bộ khởi tạo Enterprise Backend** | [`#513`](https://github.com/DOS/Luat/issues/513) (PR `#521`) | **Shipped:** Bổ sung hàm kiểm tra biểu thuế HS/FTA (`rates[]` & `co_form`) và cảnh báo độ trễ căn cứ pháp lý TTHC fail-closed trên Java Spring Boot, .NET ASP.NET Core, PHP Laravel, Go Gin và Rust Axum. |
| **Nâng cấp 3 Bộ khởi tạo OpenTelemetry & Hướng dẫn SLO Song ngữ lên 37 REST / 22 MCP** | [`#514`](https://github.com/DOS/Luat/issues/514) (PR `#520`) | **Shipped:** Nâng cấp bộ khởi tạo OTLP/HTTP JSON (TS, Python, Go) và `docs/{,vi/}observability.md` lên chuẩn ngữ nghĩa 37 REST / 22 MCP, trích xuất mức độ `has_drift_alert` và mẫu số PromQL/SLO. |
| **Chế độ Kiểm toán Độ trễ Căn cứ Pháp lý TTHC (`procedure-codes`) cho GitHub Action `legal-watch-digest`** | [`#515`](https://github.com/DOS/Luat/issues/515) (PR `#518`) | **Shipped:** Bổ sung đầu vào `procedure-codes`, kiểm tra mã/slug DVCQG nghiêm ngặt, kiểm toán độ trễ qua `GET /procedures/{codeOrSlug}?as_of_date=...` và cập nhật `workflows/github-actions/weekly-legal-watch-digest.yml` (`@v0.40.0`). |
| **Kiểm chứng 37 REST / 22 MCP, Đồng bộ GitBook Song ngữ & Chuẩn bị `0.40.0`** | [`#516`](https://github.com/DOS/Luat/issues/516) | **Shipped:** Kiểm chứng đồng bộ 100% 37 REST / 22 MCP trên toàn bộ hạng mục Wave `v0.40.0`, cập nhật tài liệu song ngữ & `actions/legal-watch-digest/README*.md`, đồng bộ `docs/en/**` & `site/**`, và nâng toàn bộ 18+ điểm neo & manifest lên `0.40.0`. |

### `v0.41.0` (2026-12-24) — Dify/Flowise 37 REST / 22 MCP, IDE AI Rules, ChatGPT/Gemini, Kiểm toán Trích dẫn TTHC/HS & Google Docs Add-on Starter

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Nâng cấp Workflow Dify & Flowise lên 37 REST / 22 MCP (HS/FTA & TTHC)** | [`#523`](https://github.com/DOS/Luat/issues/523) (PR `#531`) | **Shipped:** Nâng cấp `workflows/dify/` và `workflows/flowise/` với định tuyến tiền kiểm HS/FTA & TTHC DVCQG, xử lý `drift_alert` fail-closed và khuyến cáo miễn trừ song ngữ. |
| **Nâng cấp Bộ quy tắc IDE AI Rules lên 22 Công cụ MCP & Rào chắn HS/TTHC/VBHN** | [`#524`](https://github.com/DOS/Luat/issues/524) (PR `#529`) | **Shipped:** Nâng cấp bộ quy tắc Cursor (`.mdc`), Windsurf, GitHub Copilot và `CLAUDE.md` tại `connectors/ai-rules/` lên đủ 22 công cụ `MCP 2025-03-26`. |
| **Kết nối ChatGPT Custom GPT 14 Thao tác & Gemini Function Calling / Vertex AI** | [`#525`](https://github.com/DOS/Luat/issues/525) (PR `#530`) | **Shipped:** Mở rộng `connectors/chatgpt/openapi-custom-gpt.json` lên 14 thao tác (bổ sung HS/FTA & TTHC), thêm schema `connectors/gemini/` cho Function Calling & Vertex AI và gắn `tests/chatgpt-gemini-connectors.test.mjs` vào CI. |
| **Chế độ Kiểm toán Mã TTHC & Mã HS tùy chọn (`actions/audit-citations/` & `pre-commit`)** | [`#526`](https://github.com/DOS/Luat/issues/526) (PR `#533`) | **Shipped:** Bổ sung chế độ tùy chọn `audit-procedures` / `--audit-procedures` và `audit-hs-codes` / `--audit-hs-codes` với bộ phân tích bảng GFM an toàn ReDoS, giới hạn kích thước fail-closed, xác minh REST trực tiếp và khuyến cáo miễn trừ song ngữ. |
| **Google Docs Apps Script Add-on Starter (`examples/google-docs-addon/`)** | [`#527`](https://github.com/DOS/Luat/issues/527) (PR `#532`) | **Shipped:** Bộ khởi tạo Google Workspace Apps Script V8 không phụ thuộc ngoài với quyền OAuth tối thiểu, `urlFetchWhitelist` cố định, kiểm chứng trích dẫn, nhận diện VBHN, Playbook pháp chế doanh nghiệp & checklist redline, tra cứu HS/FTA & TTHC, 0 `innerHTML` và khuyến cáo miễn trừ song ngữ. |
| **Gắn CI Wave `v0.41.0`, Đồng bộ GitBook Song ngữ, Docs Portal & Chuẩn bị `0.41.0`** | [`#528`](https://github.com/DOS/Luat/issues/528) | **Shipped:** Gắn kiểm thử Google Docs Add-on vào `.github/workflows/ci.yml`, cập nhật tài liệu song ngữ (`actions/audit-citations/README*.md`, `docs/{,vi/}pre-commit.md`, `examples/README.md`, `docs/{,vi/}ecosystem/*`), đồng bộ `docs/en/**` & `site/**`, và nâng toàn bộ 18+ điểm neo & manifest lên `0.41.0`. |

### `v0.42.0` (2026-12-24) — Gemini/OpenAI/Claude 22 MCP, Cổng Rủi ro Nhà cung cấp HS/TTHC, 4 Lệnh Slash Claude Code, Đồng bộ Notion Legal Register, Docs Portal Playbook Inspector & Đồng bộ Mẫu `#545`

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Nâng cấp Gemini CLI Extension, OpenAI Apps SDK & Claude Desktop lên 22 Công cụ MCP** | [`#535`](https://github.com/DOS/Luat/issues/535) (PR `#544`) | **Shipped:** Nâng cấp `connectors/gemini-extensions/`, `connectors/openai-apps/` và cấu hình Claude Desktop lên đủ 22 công cụ `MCP 2025-03-26` (HS/FTA & TTHC), gắn `tests/connectors-22-mcp-parity.test.mjs` vào CI. |
| **Cổng Tuân thủ Mã HS/FTA & Giấy phép con TTHC tùy chọn trong `vendor-risk-gate`** | [`#536`](https://github.com/DOS/Luat/issues/536) (PR `#542`) | **Shipped:** Bổ sung kiểm tra biểu thuế HS/FTA & độ trễ căn cứ pháp lý TTHC tùy chọn vào `actions/vendor-risk-gate/` (`@v0.42.0`) với báo cáo `HOLD`/`WARN` fail-closed và khuyến cáo miễn trừ song ngữ. |
| **4 Lệnh Slash Song ngữ cho Claude Code (`/luat-check`, `/luat-hs`, `/luat-thutuc`, `/luat-contract`)** | [`#537`](https://github.com/DOS/Luat/issues/537) (PR `#541`) | **Shipped:** Bổ sung 4 lệnh slash song ngữ vào `connectors/claude-code-plugin/` kèm rào chắn trích dẫn, VBHN, HS/FTA, độ trễ TTHC và Playbook hợp đồng fail-closed. |
| **Docs Portal Playbook Pháp chế & Kiểm tra Trích dẫn Tương tác (`#contract-playbook-inspector`)** | [`#538`](https://github.com/DOS/Luat/issues/538) (PR `#548`) | **Shipped:** Tích hợp `#contract-playbook-inspector` chạy 100% cục bộ trên `site/` (NDA, SaaS, Game/Tech Licensing, FCT, PDPA, IP, trần phạt 8% Luật Thương mại, 0 `innerHTML`, miễn trừ song ngữ). |
| **Bộ khởi tạo Đồng bộ Sổ đăng ký Pháp lý Notion không phụ thuộc ngoài (`examples/notion-legal-sync/`)** | [`#539`](https://github.com/DOS/Luat/issues/539) (PR `#543`), [`#546`](https://github.com/DOS/Luat/issues/546) (PR `#547`) | **Shipped:** Bổ sung bộ khởi tạo Node.js 20+ đồng bộ văn bản, TTHC DVCQG và mã HS/FTA sang Notion kèm cảnh báo độ trễ căn cứ pháp lý, ngày mặc định `Asia/Ho_Chi_Minh` & Sync Hash ổn định (`#546`), gắn kiểm thử offline vào CI. |
| **Đồng bộ Mẫu TTHC Ngoại tuyến (`#545`), Gắn CI Wave `v0.42.0`, GitBook/Portal & Chuẩn bị `0.42.0`** | [`#540`](https://github.com/DOS/Luat/issues/540), [`#545`](https://github.com/DOS/Luat/issues/545) (PR `#549`) | **Shipped:** Chuẩn hóa toàn bộ mẫu offline trên 7 CLI, GitHub Actions, Docs Portal, Notion, Playwright, Cloud Sandbox và AI Agent cho Nghị định `01/2021/NĐ-CP` hết hiệu lực (`168/2025/NĐ-CP`) & mã DVCQG chính thức (`1.001193`, `1.004602`), gắn test Notion vào CI, đồng bộ `docs/en/**` & `site/**`, và nâng toàn bộ 18+ điểm neo & manifest lên `0.42.0`. |

### `v0.43.0` (2026-12-24) — Power Automate & M365 Copilot, Sổ đăng ký Pháp lý Airtable, Kho nghiên cứu Obsidian, Dòng thời gian Song thời trên Docs Portal & Enterprise MCP Gateway Docker/K8s

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Microsoft Power Automate Custom Connector & M365 Copilot Declarative Agent (`examples/power-automate-copilot/`)** | [`#551`](https://github.com/DOS/Luat/issues/551) (PR `#560`) | **Shipped:** Bộ khởi tạo không phụ thuộc ngoài gồm Power Platform Custom Connector (`apiDefinition.swagger.json`, `apiProperties.json`, luồng duyệt hợp đồng SharePoint) và M365 Copilot Declarative Agent (`declarativeAgent.json`, `ai-plugin.json`, `openapi-copilot.json`) với 10 thao tác chỉ đọc khớp schema `docs/openapi-v1.yaml`, rào chắn trích dẫn/hiệu lực/độ trễ TTHC fail-closed và kiểm thử offline gắn CI. |
| **Bộ khởi tạo Đồng bộ Sổ đăng ký Pháp lý Airtable (`examples/airtable-legal-register/`)** | [`#552`](https://github.com/DOS/Luat/issues/552) (PR `#558`) | **Shipped:** CLI Node.js 20+ không phụ thuộc ngoài + Airtable Scripting Extension đồng bộ văn bản pháp luật, TTHC DVCQG và mã HS/FTA sang Airtable với chống trùng theo khóa chuẩn hóa, flush theo lô, rào chắn payload/SSRF fail-closed và kiểm thử offline gắn CI. |
| **Bộ kiểm toán Trích dẫn Kho nghiên cứu Pháp lý Obsidian (`examples/obsidian-legal-vault/`)** | [`#553`](https://github.com/DOS/Luat/issues/553) (PR `#561`) | **Shipped:** CLI Node.js 20+ và Obsidian Community Plugin tương thích di động (`manifest.json`, `versions.json`, `main.js`) quét vault Markdown tìm URI `vn/...`, nghị định hết hiệu lực (`01/2021/NĐ-CP` → `168/2025/NĐ-CP`), mã TTHC DVCQG và mã HS/FTA, tự động ghi callout/frontmatter an toàn và kiểm thử offline gắn CI. |
| **Trình trực quan hóa Dòng thời gian Pháp lý Song thời trên Docs Portal (`#bitemporal-timeline-inspector`)** | [`#554`](https://github.com/DOS/Luat/issues/554) (PR `#557`) | **Shipped:** Tích hợp `#bitemporal-timeline-inspector` chạy 100% cục bộ trên `site/` trực quan hóa lịch sử sửa đổi/thay thế Đăng ký doanh nghiệp, Bảo vệ dữ liệu cá nhân (PDPA) và Thuế GTGT/Hóa đơn điện tử với thanh trượt `as_of_date`, lệnh CLI/REST theo mốc ngày, 0 `innerHTML` và miễn trừ song ngữ. |
| **Enterprise MCP Gateway Docker / Compose / Kubernetes gia cố bảo mật (`examples/mcp-proxy-docker/`)** | [`#555`](https://github.com/DOS/Luat/issues/555) (PR `#559`) | **Shipped:** Reverse-proxy gateway Streamable HTTP `MCP 2025-03-26` (22 công cụ) bằng Node.js 22+ không phụ thuộc ngoài (`node:22-alpine` UID `10001`, Docker Compose, K8s `Deployment`/`Service`/`NetworkPolicy`) tích hợp W3C `traceparent` + OTLP/HTTP JSON, probe `/healthz` + `/readyz` và kiểm thử offline gắn CI. |
| **Gắn CI 4 Bộ khởi tạo Wave `v0.43.0`, Đồng bộ GitBook/Portal & Chuẩn bị `0.43.0`** | [`#556`](https://github.com/DOS/Luat/issues/556) | **Shipped:** Gắn đủ 4 bộ kiểm thử mới vào `.github/workflows/ci.yml`, cập nhật tài liệu song ngữ README/Roadmap/Examples/Ecosystem, đồng bộ `docs/en/**` & `site/**`, và nâng toàn bộ 18+ điểm neo & manifest lên `0.43.0`. |

### `v0.44.0` (2026-12-24) — Tự động Công bố Phát hành DOS Claw, Sổ đăng ký Lark Base, Adapter ERP SAP/NetSuite, Bộ Blueprint DOS Claw Agent, Bộ công cụ JetBrains MCP & Công cụ Lập kế hoạch Sử dụng 22-MCP

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Tự động Công bố Phát hành qua DOS Claw (`scripts/announce-dosclaw-release.mjs` & Workflows)** | [`#563`](https://github.com/DOS/Luat/issues/563) (PR `#564`) | **Shipped:** Bộ phát tin phát hành opt-in (`ENABLE_DOSCLAW_RELEASE_ANNOUNCE=true`, `continue-on-error: true`) gọi DOS Claw Direct Agent Chat API với `Idempotency-Key` xác định, chế độ `auto`/`draft`, `workflow_dispatch` (`dry_run: true` mặc định), ẩn bí mật và `tests/announce-dosclaw-release.test.mjs` gắn CI. |
| **Bộ khởi tạo Đồng bộ Sổ đăng ký Pháp lý Lark Base / Bitable (`examples/lark-base-legal-sync/`)** | [`#565`](https://github.com/DOS/Luat/issues/565) (PR `#571`) | **Shipped:** CLI Node.js 20+ không phụ thuộc ngoài đồng bộ văn bản pháp luật, TTHC DVCQG và mã HS/FTA sang Lark Base / Feishu Bitable với xác thực `tenant_access_token`, chống trùng khóa chuẩn hóa, cảnh báo độ trễ căn cứ pháp lý, rào chắn SSRF/bí mật và kiểm thử offline gắn CI. |
| **Adapter Tuân thủ ERP SAP Business One & Oracle NetSuite + HMAC Webhook (`examples/erp-sap-netsuite-adapter/`)** | [`#566`](https://github.com/DOS/Luat/issues/566) (PR `#575`) | **Shipped:** Adapter HTTP & batch Node.js 22+ không phụ thuộc ngoài kết nối SAP Business One và Oracle NetSuite với cổng tiền ghi sổ rủi ro hóa đơn fail-closed, kiểm tra tỷ giá VND, tra cứu HS/FTA & độ trễ TTHC, xác minh webhook Legal Watch HMAC-SHA256 chống phát lại và kiểm thử offline gắn CI. |
| **Bộ Blueprint Trợ lý Pháp lý DOS Claw / OpenClaw & Phát tin Đa kênh (`examples/dosclaw-luat-agent-kit/`)** | [`#567`](https://github.com/DOS/Luat/issues/567) (PR `#573`) | **Shipped:** Bộ blueprint Node.js 20+ không phụ thuộc ngoài (`SOUL.md`, `AGENTS.md`, `mcp-tool-guardrails.json`, mẫu Telegram/Zalo/Facebook/Discord, CLI & harness Direct Agent Chat) kèm rào chắn 22 công cụ MCP fail-closed, khóa idempotency theo phạm vi, ẩn bí mật JSON sâu và kiểm thử offline gắn CI. |
| **Bộ công cụ JetBrains IDEs MCP & Kiểm toán Trích dẫn Ngoại vi (`examples/jetbrains-mcp-kit/`)** | [`#568`](https://github.com/DOS/Luat/issues/568) (PR `#574`) | **Shipped:** Bộ công cụ Node.js 20+ cho JetBrains IDEs (`jetbrains/mcp.json`, `DOS_Law_Tools.xml`, `DOS_Law_Vietnamese_ELI.xml`, `src/audit-file.mjs`) quét mã nguồn TS/JS/Kotlin/Java/Python/Go/PHP/Rust & Markdown tìm Canonical URI (`vn/...`), nghị định hết hiệu lực, mã TTHC DVCQG và mã HS/FTA kèm kiểm thử offline gắn CI. |
| **Công cụ Lập kế hoạch Sử dụng 22-MCP Free vs Paid trên Docs Portal (`#api-usage-estimator`)** | [`#569`](https://github.com/DOS/Luat/issues/569) (PR `#572`) | **Shipped:** Tích hợp `#api-usage-estimator` chạy 100% cục bộ trên `site/` đồng bộ chính xác 17 Free / 5 Paid từ `mcp/tools.json`, cấu hình số ghế/môi trường/client, không bịa bảng giá, sinh lệnh REST/MCP an toàn shell, 0 `innerHTML` và miễn trừ song ngữ. |
| **Gắn CI 4 Bộ khởi tạo Wave `v0.44.0`, Đồng bộ GitBook/Portal & Chuẩn bị `0.44.0`** | [`#570`](https://github.com/DOS/Luat/issues/570) | **Shipped:** Gắn đủ 4 bộ kiểm thử mới song song `announce-dosclaw-release` vào `.github/workflows/ci.yml`, cập nhật tài liệu song ngữ README/Roadmap/Publishing/Examples/Ecosystem, đồng bộ `docs/en/**` & `site/**`, và nâng toàn bộ 18+ điểm neo & manifest lên `0.44.0`. |

### `v0.45.0` (2026-12-24) — Mẫu GitLab CI & Bitbucket Pipelines, Đồng bộ Jira/Linear & Confluence, Helm/Terraform Enterprise MCP Gateway, Bộ mô phỏng Webhook trên Docs Portal & Nâng cấp GitHub Actions Node 24

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Mẫu Cổng Tuân thủ GitLab CI & Bitbucket Pipelines (`workflows/gitlab-ci/`, `workflows/bitbucket-pipelines/`)** | [`#577`](https://github.com/DOS/Luat/issues/577) (PR `#587`) | **Shipped:** Bộ chạy ESM Node.js 20+ không phụ thuộc ngoài (`node:22-alpine`, `@dos.ai/law@0.45.0`) cho GitLab CI (`legal-citation-audit.yml`, `vendor-risk-gate.yml`, `legal-watch-digest.yml`) và Bitbucket Pipelines (`bitbucket-pipelines.yml` xuất Bitbucket Code Insights JSON) với cổng fail-closed kiểm toán trích dẫn/TTHC/HS/rủi ro hóa đơn, chống symlink/ẩn bí mật và kiểm thử offline gắn CI. |
| **Bộ khởi tạo Đồng bộ Webhook Legal Watch sang Jira Cloud & Linear (`examples/jira-linear-legal-sync/`)** | [`#578`](https://github.com/DOS/Luat/issues/578) (PR `#586`) | **Shipped:** Máy chủ nhận webhook & CLI batch Node.js 20+ không phụ thuộc ngoài xác minh `HMAC-SHA256` Legal Watch (cửa sổ ±300s, chống phát lại `delivery_id`, giới hạn drain `413`, rào chắn SSRF/bí mật) và tự động tạo/cập nhật issue tuân thủ chống trùng trên Jira Cloud (REST v3) & Linear (GraphQL) kèm kiểm thử offline gắn CI. |
| **Bộ khởi tạo Đồng bộ Kho tri thức Pháp lý Confluence Cloud (`examples/confluence-legal-sync/`)** | [`#579`](https://github.com/DOS/Luat/issues/579) (PR `#583`) | **Shipped:** CLI Node.js 20+ không phụ thuộc ngoài đồng bộ văn bản pháp luật, TTHC DVCQG và mã HS/FTA sang trang XHTML storage-format trên Confluence Cloud (REST v2) với chống trùng khóa chuẩn hóa, cảnh báo độ trễ căn cứ pháp lý, rào chắn SSRF/bí mật, chế độ `--offline` và kiểm thử offline gắn CI. |
| **Bộ mô phỏng Webhook Legal Watch trên Docs Portal (`#webhook-simulator`) & `Idempotency-Key` theo chế độ cho DOS Claw** | [`#580`](https://github.com/DOS/Luat/issues/580) (PR `#585`) | **Shipped:** Tích hợp `#webhook-simulator` dùng Web Crypto (`crypto.subtle`) `HMAC-SHA256` chạy 100% cục bộ trên `site/` cho đủ 4 nhánh `WebhookEvent`, kiểm tra sai lệch thời gian/chống phát lại, 0 `innerHTML` và miễn trừ song ngữ; tách `Idempotency-Key` theo chế độ (`-draft` & tùy chọn ghi đè) trong `scripts/announce-dosclaw-release.mjs`. |
| **Bộ Blueprint Helm Chart & Terraform chuẩn Production cho Enterprise MCP Gateway (`examples/mcp-proxy-helm-terraform/`)** | [`#582`](https://github.com/DOS/Luat/issues/582) (PR `#584`) | **Shipped:** Helm Chart v2 gia cố cho Kubernetes (`charts/dos-law-mcp-gateway/` đạt Restricted PSS UID/GID `10001`, `values.schema.json`, `NetworkPolicy`, `HPA`, `PDB`, `Ingress`, `ExternalSecret`, OTLP) kèm module Terraform tái sử dụng (`terraform/*.tf`), trình kiểm định không phụ thuộc ngoài và kiểm thử offline gắn CI. |
| **Gắn CI 4 Bộ khởi tạo Wave `v0.45.0`, Nâng cấp GitHub Actions Node 24, Đồng bộ GitBook/Portal & Chuẩn bị `0.45.0`** | [`#581`](https://github.com/DOS/Luat/issues/581) | **Shipped:** Gắn đủ 4 bộ kiểm thử mới vào `.github/workflows/ci.yml`, nâng cấp toàn bộ GitHub Actions Node 20 lỗi thời trên `.github/workflows/*.yml` sang bản Node 24, cập nhật tài liệu song ngữ README/Roadmap/Publishing/Examples/Workflows/Ecosystem, đồng bộ `docs/en/**` & `site/**`, và nâng toàn bộ 18+ điểm neo & manifest lên `0.45.0`. |

### `v0.46.0` (2026-12-24) — Gmail Workspace Add-on, Zalo Mini App Tuân thủ TMĐT, CLI Redline Hợp đồng Độc lập, Đồng bộ HS/FTA & TTHC cho Sheets/Excel & Trình mô phỏng Thuế Hải quan HS/FTA trên Docs Portal

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Bộ khởi tạo Gmail Workspace Add-on không phụ thuộc ngoài (`examples/gmail-addon/`)** | [`#589`](https://github.com/DOS/Luat/issues/589) (PR `#599`) | **Shipped:** Google Apps Script V8 & `CardService` Gmail Add-on (`Code.gs`, `appsscript.json`, lõi Node.js 22+ kiểm thử được) với quyền OAuth tối thiểu đọc 1 email đang mở (`gmail.addons.current.message.readonly`), `urlFetchWhitelist` cố định, tự động sàng lọc MST nhà cung cấp (`HOLD`/`WARN`/`ALLOW`), xác minh trích dẫn & tách VBHN, cảnh báo độ trễ TTHC DVCQG, tra cứu HS/FTA, 0 `innerHTML` và kiểm thử offline gắn CI. |
| **Bộ khởi tạo Zalo Mini App & Tuân thủ Người bán TMĐT Việt Nam (`examples/zalo-miniapp-compliance/`)** | [`#590`](https://github.com/DOS/Luat/issues/590) (PR `#597`) | **Shipped:** Zalo Mini App (`app-config.json`, giao diện DOM thuần trong `public/`, 0 `innerHTML`) + máy chủ BFF Node.js 20+ ESM gia cố cho nhà bán hàng Shopee/TikTok Shop/Lazada hỗ trợ tính thuế nhập khẩu 21 biểu thuế HS/FTA, kiểm tra giấy phép con & độ trễ TTHC DVCQG (`1.001193`, `1.004602`, `2.002043`), và cổng rủi ro MST + hóa đơn không tiền mặt `5.000.000 VND` Luật `48/2024/QH15` kèm chặn cứng `dos_sk_` trước HTTP và kiểm thử offline gắn CI. |
| **Bộ khởi tạo CLI Redline Hợp đồng & Playbook Pháp chế Độc lập (`examples/contract-redline-cli/`)** | [`#591`](https://github.com/DOS/Luat/issues/591) (PR `#596`) | **Shipped:** CLI Node.js 20+ ESM không phụ thuộc ngoài kiểm toán hợp đồng `.docx` (bộ đọc OOXML thuần `node:zlib` có rào chắn zip-bomb/CRC-32/XXE — không cần Word/LibreOffice), `.md`, `.txt` theo 8 nhóm Playbook Pháp chế Việt Nam kèm xác minh trích dẫn/VBHN live & `--offline`, xuất SARIF 2.1.0 / JSON / Markdown, cổng CI `--fail-on-severity` và kiểm thử offline gắn CI. |
| **Đồng bộ Đầy đủ HS/FTA & TTHC DVCQG trên Google Sheets & Excel Office Scripts (`examples/google-sheets/`, `examples/excel-office-scripts/`)** | [`#592`](https://github.com/DOS/Luat/issues/592) (PR `#598`) | **Shipped:** Nâng cấp `Code.gs` (+ `sheets-core.mjs`) thêm 8 hàm công thức HS/FTA & TTHC DVCQG, chặn cache khi `degraded`/`no-store` và mặc định múi giờ `Asia/Ho_Chi_Minh`; nâng cấp `dos-law-excel.osts` (+ `dos-law-excel-core.mjs` & `power-automate-hs-tthc-flow.example.json`) thêm 7 thao tác HS/FTA & TTHC, đồng bộ cảnh báo độ trễ `#545` và gắn `tests/sheets-excel-hs-tthc.test.mjs` vào CI. |
| **Trình mô phỏng Thuế Hải quan & Biểu thuế HS/FTA trên Docs Portal (`#hs-fta-calculator`)** | [`#593`](https://github.com/DOS/Luat/issues/593) (PR `#595`) | **Shipped:** Tích hợp `#hs-fta-calculator` chạy 100% cục bộ trên `site/` so sánh thuế MFN với các FTA ưu đãi (`EVFTA`, `ATIGA`, `CPTPP`, `RCEP`, `ACFTA`, `AKFTA`, `UKVFTA`), nhắc mẫu C/O, tính chi tiết thuế nhập khẩu/TTĐB/GTGT theo CIF VND/USD, sinh lệnh REST/CLI an toàn shell, 0 `innerHTML` và miễn trừ song ngữ. |
| **Gắn CI 4 Bộ khởi tạo Wave `v0.46.0`, Đồng bộ GitBook/Portal & Chuẩn bị `0.46.0`** | [`#594`](https://github.com/DOS/Luat/issues/594) | **Shipped:** Gắn đủ 4 bộ kiểm thử mới (`gmail-addon`, `zalo-miniapp-compliance`, `contract-redline-cli`, `sheets-excel-hs-tthc`) vào `.github/workflows/ci.yml`, cập nhật tài liệu song ngữ README/Roadmap/Publishing/Examples/Ecosystem, đồng bộ `docs/en/**` & `site/**`, và nâng toàn bộ 18+ điểm neo & manifest lên `0.46.0`. |

### `v0.47.0` (2026-12-25) — Bộ Đánh giá Trích dẫn Langfuse/Phoenix, Bộ Kiểm định 22 Công cụ MCP, Gia cố Bảo mật Enterprise/Hạ tầng & Trình kiểm tra Đánh giá Trích dẫn trên Docs Portal

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Bộ Đánh giá Trích dẫn Pháp lý Langfuse & Arize Phoenix không phụ thuộc ngoài (`examples/eval-langfuse-phoenix/`)** | [`#601`](https://github.com/DOS/Luat/issues/601) (PR `#609`) | **Shipped:** Bộ chấm điểm xác định 5 trục bằng Node.js 20+ ESM (`citation_grounding`, `superseded_decree`, `vbhn_primary_source`, `tthc_drift`, `disclaimer_presence`) với `as_of_date`, `#545` Nghị định `01/2021/NĐ-CP` → `168/2025/NĐ-CP` (`2025-07-01`), TTHC DVCQG (`1.001193`/`1.004602`/`2.002043`), xuất dữ liệu sang Langfuse Batch Ingestion & Arize Phoenix OpenInference OTLP/HTTP JSON, rào chắn SSRF/ẩn bí mật và kiểm thử offline gắn CI. |
| **Bộ Kiểm định Tương thích 22 Công cụ `MCP 2025-03-26` & Rào chắn AI Agent (`examples/mcp-conformance-harness/`)** | [`#602`](https://github.com/DOS/Luat/issues/602) (PR `#610`) | **Shipped:** CLI & thư viện Node.js 20+ ESM kiểm định tương thích 1:1 đủ 22 công cụ (17 Free + 5 Paid) trên cả JSON & SSE Streamable HTTP, máy chủ mock loopback chèn lỗi, kiểm tra `EvidencePack`/VBHN/`#545`/TTHC, chặn fail-closed `subscribe_changes` SSRF & `tenant_org_id`, xuất báo cáo JSON/Markdown/JUnit XML và kiểm thử offline gắn CI. |
| **Gia cố Bảo mật & Đồng thời cho Bộ khởi tạo Doanh nghiệp (`jira-linear-legal-sync`, `erp-sap-netsuite-adapter`, `zalo-miniapp-compliance`)** | [`#603`](https://github.com/DOS/Luat/issues/603) (PR `#608`) | **Shipped:** Tuần tự hóa upsert theo khóa ngoài, `reconcileIssues` & xóa hạn cũ trên `jira-linear-legal-sync`; mặc định handler fail-closed, dọn bộ đệm chống phát lại, `fdi_compliance_enriched` & giới hạn kích thước body trên `erp-sap-netsuite-adapter`; áp dụng vô điều kiện ngưỡng thanh toán không tiền mặt `5.000.000 VND` Luật `48/2024/QH15` trên `zalo-miniapp-compliance`. |
| **Gia cố Helm/Terraform `NetworkPolicy` & Tách Không gian Khóa Nháp DOS Claw (`examples/mcp-proxy-helm-terraform/`, `scripts/announce-dosclaw-release.mjs`)** | [`#604`](https://github.com/DOS/Luat/issues/604) (PR `#607`) | **Shipped:** Rào chắn CIDR `except` rỗng, luật Ingress & label selector cho controller trong Helm `NetworkPolicy`, dọn cờ `sensitive` phi bí mật trên Terraform, và tách khóa nháp thành `dos-luat-release-draft-<tag>`. |
| **Trình kiểm tra Độ tin cậy Trích dẫn AI Pháp lý trên Docs Portal (`#citation-eval-playground`) & Hoàn thiện Portal (`site/`)** | [`#605`](https://github.com/DOS/Luat/issues/605) (PR `#611`) | **Shipped:** Tích hợp `#citation-eval-playground` chạy 100% cục bộ không gọi mạng (4 kịch bản mẫu, chấm điểm 4 trụ cột 0–100, kiểm tra `#545`/VBHN/TTHC/miễn trừ EN-VI, sinh lệnh CLI/Eval/MCP/REST), gia cố `#webhook-simulator` (trả `400` cho JSON lỗi, snippet Go/Node/Python) và đồng bộ thuế suất Apply tùy chỉnh trên `#hs-fta-calculator`. |
| **Gắn CI Bộ khởi tạo Wave `v0.47.0`, Đồng bộ Không gian Khóa Nháp `PUBLISHING.md`, GitBook/Portal & Chuẩn bị `0.47.0`** | [`#606`](https://github.com/DOS/Luat/issues/606) | **Shipped:** Gắn bộ kiểm thử `eval-langfuse-phoenix` & `mcp-conformance-harness` vào `.github/workflows/ci.yml`, cập nhật không gian khóa nháp trong `docs/{,en/,vi/}PUBLISHING.md`, cập nhật tài liệu song ngữ README/Roadmap/Examples/Ecosystem, đồng bộ `docs/en/**` & `site/**`, và nâng toàn bộ 18+ điểm neo & manifest lên `0.47.0`. |

### `v0.48.0` (2026-12-25) — Cầu nối Hóa đơn điện tử MISA/Fast/Base.vn, Outlook & M365 Add-in, Đồng bộ 22 Công cụ MCP trên n8n/Dify, Gia cố Bộ Kiểm định MCP & Trình mô phỏng Rủi ro Hóa đơn điện tử trên Docs Portal

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Cầu nối Tuân thủ Hóa đơn điện tử & MST cho MISA AMIS, Fast Accounting & Base.vn (`examples/vn-accounting-einvoice-bridge/`)** | [`#613`](https://github.com/DOS/Luat/issues/613) (PR `#621`) | **Shipped:** Cầu nối HTTP/webhook & CLI Node.js 20+ ESM không phụ thuộc ngoài thực thi cổng tiền ghi sổ `HOLD`/`WARN`/`ALLOW` fail-closed, ngưỡng thanh toán không dùng tiền mặt `5.000.000 VND` Luật `48/2024/QH15`, lộ trình Nghị định `123/2020/NĐ-CP` → `70/2025/NĐ-CP` → `254/2026/NĐ-CP`, kiểm tra độ trễ `#545` & TTHC DVCQG (`1.001193`/`1.004602`/`2.002043`), chống phát lại HMAC-SHA256/SSRF/ẩn bí mật và kiểm thử offline gắn CI. |
| **Microsoft Outlook & M365 Email Legal Compliance Add-in không phụ thuộc ngoài (`examples/outlook-addin/`)** | [`#614`](https://github.com/DOS/Luat/issues/614) (PR `#623`) | **Shipped:** Outlook/M365 Add-in (`manifest.xml` quyền tối thiểu `ReadItem`, giao diện taskpane song ngữ 0 `innerHTML`) + BFF Node.js gia cố kiểm toán Canonical ELI/AKN URI theo từng mệnh đề, nghị định hết hiệu lực `#545`, VBHN, TTHC, HS/FTA và rủi ro MST + thanh toán không tiền mặt 5 triệu VNĐ đa hóa đơn kèm kiểm thử offline gắn CI. |
| **Nâng cấp Bộ mẫu No-Code n8n & Dify lên 22 Công cụ `MCP 2025-03-26` + REST v1 (`workflows/n8n/mcp-22tools/`, `workflows/dify/`)** | [`#615`](https://github.com/DOS/Luat/issues/615) (PR `#622`) | **Shipped:** Bổ sung bộ mẫu 22 công cụ `MCP 2025-03-26` + REST v1 cho cả n8n và Dify (Hải quan HS/FTA & C/O, giám sát độ trễ TTHC DVCQG & `#545`, cổng tiền ghi sổ Hóa đơn/MST, Đánh giá tác động/Án lệ/Biểu mẫu, hướng dẫn n8n 2.x Header Auth & rebind `ApiToolProvider.id` trên Dify) kèm `tests/workflows-n8n-dify-22tools.test.mjs` gắn CI. |
| **Gia cố Bộ Kiểm định 22 Công cụ MCP: Fallback Schema, Đệ quy JSON Schema & Tách `id` SSE (`examples/mcp-conformance-harness/`)** | [`#616`](https://github.com/DOS/Luat/issues/616) (PR `#619`) | **Shipped:** Gia cố `examples/mcp-conformance-harness/` với fallback schema chuẩn 1:1 khi chạy độc lập, kiểm định đệ quy toàn bộ từ khóa validation JSON Schema và tách phản hồi chống trùng `id` SSE hai chiều. |
| **Trình mô phỏng Rủi ro Hóa đơn điện tử & Ngưỡng 5 Triệu VNĐ trên Docs Portal (`#einvoice-risk-playground`) & Sửa lỗi Citation Eval (`site/`)** | [`#617`](https://github.com/DOS/Luat/issues/617) (PR `#620`) | **Shipped:** Tích hợp `#einvoice-risk-playground` chạy 100% cục bộ không gọi mạng (4 kịch bản mẫu, kiểm tra chữ số kiểm tra MST Việt Nam, lộ trình Nghị định `123/2020` → `70/2025` → `254/2026`, snippet REST/MCP/CLI/MISA-Base.vn, 0 `innerHTML`) và sửa lỗi đối chiếu ngữ cảnh lịch sử thay thế dạng URI trên `#citation-eval-playground`. |
| **Đồng bộ Hệ sinh thái Wave `v0.48.0`, Gắn CI Bộ khởi tạo, Đồng bộ GitBook/Portal & Chuẩn bị `0.48.0`** | [`#618`](https://github.com/DOS/Luat/issues/618) | **Shipped:** Gắn 3 bộ kiểm thử mới (`vn-accounting-einvoice-bridge`, `outlook-addin`, `workflows-n8n-dify-22tools`) vào `.github/workflows/ci.yml`, cập nhật tài liệu song ngữ README/Roadmap/Examples/Workflows/Ecosystem/Store, đồng bộ `docs/en/**` & `site/**`, và nâng toàn bộ 18+ điểm neo & manifest lên `0.48.0`. |

### `v0.49.0` (2026-12-25) — 17 MCP Clients, Gói Giám sát Grafana/Datadog OTel, Đồng bộ 22 Công cụ MCP trên Make/Flowise, Trình Khám phá Độ trễ TTHC trên Docs Portal & Gia cố P2

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Mở rộng lên 17 MCP Client cục bộ & Đồng bộ `dos-law-check init` TS/Python (`mcp/configs/`, `sdks/typescript`, `sdks/python`)** | [`#625`](https://github.com/DOS/Luat/issues/625) (PR `#633`) | **Shipped:** Mở rộng bộ kết nối MCP cục bộ và đồng bộ `dos-law-check init` trên TypeScript/Python từ 13 lên **17 client** (bổ sung **OpenCode**, **Goose**, **Continue.dev** và **Amazon Q Developer**) với `--list`, `--format`, `--dry-run`, gộp JSON an toàn không phá hủy (TOML/YAML chỉ ghi đè khi truyền `--force`), ẩn bí mật giữ nguyên placeholder và `tests/mcp-17-clients.test.mjs` gắn CI. |
| **Gói Giám sát Grafana, Datadog & OpenTelemetry GenAI cho MCP Gateway (`examples/otel-grafana-datadog-dashboards/`)** | [`#626`](https://github.com/DOS/Luat/issues/626) (PR `#634`) | **Shipped:** Bổ sung pipeline ẩn bí mật OTel Collector (`RE2`/OTTL), dashboard Grafana + cảnh báo SLO burn-rate Prometheus, dashboard Datadog + 10 monitor, trình phát OTLP/HTTP JSON tổng hợp & CLI kiểm định 22 công cụ (`dos-law-obs`) với rào chắn SSRF/cleartext-auth và kiểm thử offline gắn CI. |
| **Nâng cấp Bộ mẫu No-Code Make.com & Flowise lên 22 Công cụ `MCP 2025-03-26` + REST v1 (`workflows/make/`, `workflows/flowise/`)** | [`#627`](https://github.com/DOS/Luat/issues/627) (PR `#635`) | **Shipped:** Nâng cấp Make.com với blueprint bộ kết nối Streamable HTTP 22 công cụ MCP & blueprint biểu mẫu/án lệ/so sánh phiên bản, nâng cấp Flowise với Agentflow V2 22 công cụ & bộ Custom Tools 22 công cụ, gia cố cổng fail-closed/xuất xứ và gắn `tests/workflows-make-flowise-22tools.test.mjs` vào CI. |
| **Đợt Gia cố Bảo mật & Độ tin cậy P2 Wave `v0.48.0` (`vn-accounting-einvoice-bridge`, `mcp-conformance-harness`, `dify`/`n8n`)** | [`#628`](https://github.com/DOS/Luat/issues/628) (PR `#631`) | **Shipped:** Cô lập tổng lô thanh toán cùng ngày Fast Accounting theo từng tổ chức (`org`), bổ sung báo cáo tràn độ sâu đệ quy & chuẩn hóa bản đồ schema `$defs`/`definitions` cho `mcp-conformance-harness`, và gia cố kiểm tra fail-closed thiếu `triggering_notices`/`confirmed_signals` cùng theo dõi xác minh TTHC độc lập trên workflow 22 công cụ Dify & n8n. |
| **Trình Khám phá TTHC DVCQG & Độ trễ Căn cứ Pháp lý `#545` trên Docs Portal (`#tthc-drift-explorer`, `site/`)** | [`#629`](https://github.com/DOS/Luat/issues/629) (PR `#632`) | **Shipped:** Tích hợp `#tthc-drift-explorer` chạy 100% cục bộ không gọi mạng vào `site/` với các kịch bản DVCQG chuẩn (`2.002043` Đăng ký doanh nghiệp `#545`, `1.001193` Đăng ký khai sinh, `1.004602` Lữ hành quốc tế, kiểm toán tùy chỉnh), chuyển mốc `as_of_date`, rào chắn fail-closed `>25` trích dẫn, liên kết `dichvucong.gov.vn` đã lọc, snippet REST/MCP/CLI/Webhook và 0 `innerHTML`. |
| **Đồng bộ Hệ sinh thái Wave `v0.49.0`, Gắn CI Bộ khởi tạo, Đồng bộ GitBook/Portal & Chuẩn bị `0.49.0`** | [`#630`](https://github.com/DOS/Luat/issues/630) | **Shipped:** Gắn 3 bộ kiểm thử mới (`mcp-17-clients`, `otel-grafana-datadog-dashboards`, `workflows-make-flowise-22tools`) vào `.github/workflows/ci.yml`, cập nhật số lượng MCP client hiện tại (`13` → `17`) & tài liệu song ngữ README/Roadmap/Examples/Workflows/Ecosystem/Store, đồng bộ `docs/en/**` & `site/**`, và nâng toàn bộ 18+ điểm neo & manifest lên `0.49.0`. |

### `v0.50.0` (2026-12-25) — Kiểm tra Hải quan & C/O 21 FTA, Tuân thủ Nhân sự & BHXH 41/2024, Kiểm toán Thư mục Cloud Drive, Lịch Nghĩa vụ Pháp định `.ics` & Trình mô phỏng Tác động Quy định trên Docs Portal

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Bộ Kiểm tra Hải quan, Logistics Mã HS & C/O 21 FTA Theo Lô không phụ thuộc ngoài (`examples/vn-customs-logistics-co-checker/`)** | [`#637`](https://github.com/DOS/Luat/issues/637) (PR `#646`) | **Shipped:** CLI & máy chủ HTTP loopback Node.js 20+ ESM kiểm toán lô tờ khai VNACCS/VCIS CSV và Commercial Invoice JSON phủ đủ 21 biểu thuế (MFN + 16 FTA ưu đãi), quy tắc mẫu C/O & xuất xứ, tính thuế chồng tầng Nhập khẩu -> TTĐB -> GTGT, kiểm tra TTHC DVCQG & trích dẫn/VBHN, xuất CSV/JSON/Markdown chống chèn công thức, xác minh HMAC-SHA256 gắn method và kiểm thử offline gắn CI. |
| **Bộ Khởi tạo Tuân thủ Nhân sự, Hợp đồng Lao động & BHXH (`41/2024/QH15`) Việt Nam (`examples/vn-hr-labor-bhxh-compliance/`)** | [`#638`](https://github.com/DOS/Luat/issues/638) (PR `#644`) | **Shipped:** CLI & máy chủ HTTP loopback Node.js 20+ ESM kiểm toán mẫu hợp đồng lao động (`.md`/`.txt`) và lô onboarding JSON theo Bộ luật Lao động `45/2019/QH14`, Nghị định `145/2020/NĐ-CP`, NQ `17/2022/UBTVQH15`, chuyển đổi BHXH `58/2014/QH13` -> `41/2024/QH15` (`2025-07-01`), `#545` Nghị định `01/2021` -> `168/2025` & tách VBHN, xuất Markdown/JSON/SARIF 2.1.0 và kiểm thử offline gắn CI. |
| **Bộ Kiểm toán Thư mục Pháp lý Theo Lô cho Google Drive, SharePoint & Local (`examples/cloud-drive-legal-folder-auditor/`)** | [`#639`](https://github.com/DOS/Luat/issues/639) (PR `#647`) | **Shipped:** CLI kiểm toán thư mục Node.js 20+ ESM với bộ trích xuất `.docx` thuần `node:zlib` (bảo vệ bảng OOXML/zip-bomb/XXE) + `.md`/`.txt`, adapter Local (`O_NOFOLLOW`), Google Drive API v3 & Microsoft Graph SharePoint/OneDrive, kiểm tra URI chuẩn/trôi văn bản/VBHN/TTHC/HS, bộ đệm SHA-256 tăng dần, xuất Markdown/JSON/SARIF 2.1.0/CSV và kiểm thử offline gắn CI. |
| **Bộ Sinh Lịch Hạn Pháp định, Thuế & BHXH Việt Nam (`.ics` RFC 5545) (`examples/vn-statutory-deadline-calendar/`)** | [`#640`](https://github.com/DOS/Luat/issues/640) (PR `#645`) | **Shipped:** CLI Node.js 20+ ESM, máy chủ đăng ký `.ics` loopback & trình gửi nhắc webhook HTTPS ghim DNS sinh lịch `.ics` chuẩn RFC 5545 (`CRLF`, gập dòng 75-octet UTF-8) và lịch JSON/Markdown giai đoạn 2025–2027 (GTGT/TNCN/TNDN/BCTC kiểm toán 90 ngày, BHXH Điều 34(4) Luật `41/2024/QH15`, chuyển ngày lễ Điều 86 TT `80/2021/TT-BTC`, mốc Luật `108/2025/QH15` & Nghị định `254/2026/NĐ-CP`) kèm kiểm thử offline gắn CI. |
| **Trình mô phỏng So sánh Tác động Quy định trên Docs Portal (`#regulatory-impact-playground`, `site/`)** | [`#641`](https://github.com/DOS/Luat/issues/641) (PR `#643`) | **Shipped:** Tích hợp `#regulatory-impact-playground` chạy 100% cục bộ không gọi mạng vào `site/` mô phỏng `POST /v1/law/compliance/impact` & MCP `assess_regulatory_impact` với 4 kịch bản chuyển đổi pháp lý chuẩn (`enterprise_545`, `vat_cashless_5m`, `social_insurance_bhxh`, `einvoice_decree_254`), `#11148` `impact_basis`, tách văn bản sửa đổi gốc với VBHN, đối chiếu nghĩa vụ Trước/Sau, snippet REST/MCP/CLI/SDK và 0 `innerHTML`. |
| **Đồng bộ Hệ sinh thái Wave `v0.50.0`, Gắn CI Bộ khởi tạo, Đồng bộ GitBook/Portal & Chuẩn bị `0.50.0`** | [`#642`](https://github.com/DOS/Luat/issues/642) | **Shipped:** Gắn đủ 4 bộ kiểm thử mới (`vn-customs-logistics-co-checker`, `vn-hr-labor-bhxh-compliance`, `cloud-drive-legal-folder-auditor`, `vn-statutory-deadline-calendar`) vào `.github/workflows/ci.yml`, cập nhật tài liệu song ngữ README/Roadmap/Examples/Ecosystem/Store, đồng bộ `docs/en/**` & `site/**`, và nâng toàn bộ 18+ điểm neo & manifest lên `0.50.0`. |

### `v0.51.0` (2026-12-25) — SDK Ruby 3.2+ không phụ thuộc ngoài (`dos-law` Gem), Bộ khởi tạo Ruby on Rails/Rack, 16 Agent Skills, Trình Khám phá Lịch Hạn Pháp định trên Docs Portal & Conformance 8-SDK

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **SDK Ruby 3.2+ không phụ thuộc ngoài (`sdks/ruby/`, gem `dos-law`)** | [`#650`](https://github.com/DOS/Luat/issues/650) (PR `#656`) | **Shipped:** SDK chính thức thứ 8 không phụ thuộc ngoài (`Apache-2.0`, thuần thư viện chuẩn Ruby 3.2+ tới Ruby 4.0) phủ đủ 37 thao tác OpenAPI REST v1, 22 công cụ Streamable HTTP `MCP 2025-03-26` (JSON + SSE), Canonical URI/VBHN/`TaxCode`/HMAC-SHA256, `bin/conformance.rb`, bộ unit test thuần Ruby và `tests/ruby-sdk-contract.test.mjs` gắn CI. |
| **Bộ khởi tạo Tuân thủ & Webhook Doanh nghiệp Ruby on Rails / Rack (`examples/ruby-rails/`)** | [`#651`](https://github.com/DOS/Luat/issues/651) (PR `#657`) | **Shipped:** Bộ khởi tạo backend doanh nghiệp thứ 6 không phụ thuộc ngoài (`RackWebhookMiddleware`, `DosLawWebhookVerifier`, `WebhookReplayCache`, `LegalComplianceGuard`, `DemoServer`, mẫu initializer/controller Rails) với cổng fail-closed `EXECUTION_GATE_BLOCKED`, tách bạch VBHN, bảo vệ HS/FTA & độ trễ TTHC, bộ Minitest và `tests/ruby-rails.test.mjs` gắn CI. |
| **Đợt Gia cố Bảo mật & Độ tin cậy P2 Wave `v0.50.0`** | [`#652`](https://github.com/DOS/Luat/issues/652) (PR `#658`) | **Shipped:** Gia cố `vn-hr-labor-bhxh-compliance`, `vn-statutory-deadline-calendar`, `cloud-drive-legal-folder-auditor` và `vn-customs-logistics-co-checker` về kiểm tra ngày/ngưỡng biên, ranh giới bảo mật và xuất báo cáo xác định. |
| **16 Agent Skills Pháp lý Việt Nam (`skills/`) & Trình Khám phá Lịch Hạn Pháp định (`#statutory-deadline-explorer`)** | [`#653`](https://github.com/DOS/Luat/issues/653) (PR `#655`) | **Shipped:** Mở rộng `skills/` từ 12 lên **16 Agent Skills** (`vn-customs-co-audit`, `vn-hr-bhxh-41-2024`, `vn-statutory-calendar`, `vn-cloud-drive-legal-audit`; 16/16 vượt qua `YAML.safe_load`, kiểm định bởi `tests/skills-16-parity.test.mjs`), tích hợp `#statutory-deadline-explorer` (lịch 2025–2027 & bộ sinh `.ics` RFC 5545 trực tiếp phía trình duyệt) và hoàn thiện EN i18n/a11y/custom-URI trên `#regulatory-impact-playground`. |
| **Conformance chéo 8-SDK, Gắn CI Ruby & RubyGems OIDC, Đồng bộ GitBook/Portal & Chuẩn bị `0.51.0`** | [`#654`](https://github.com/DOS/Luat/issues/654) | **Shipped:** Tích hợp `sdks/ruby/bin/conformance.rb` vào `scripts/run-conformance.mjs` (**đồng bộ 8-SDK**), mở rộng `scripts/validate-package-manifests.mjs` & `tests/multi-registry-publishing.test.mjs` (8 SDK / 9 kênh), thêm job CI `ruby-sdk`, gói phát hành `dos-law.gem` & job opt-in `publish-rubygems` OIDC trong `release.yml`, đồng bộ tài liệu song ngữ & `site/**` và nâng toàn bộ điểm neo phiên bản lên `0.51.0`. |

### `v0.52.0` (2026-12-26) — 4 Bộ Khởi tạo Tuân thủ Chuyên ngành Việt Nam (BĐS, FinTech/AML, Y tế/Mỹ phẩm DVCQG, Thuế Sàn TMĐT) & Sân chơi Tuân thủ Chuyên ngành trên Docs Portal

| Hạng mục | Issue | Phạm vi & Trạng thái |
| --- | --- | --- |
| **Bộ Khởi tạo Tuân thủ Bất động sản, Luật Đất đai (`31/2024/QH15`), Nhà ở (`27/2023/QH15`) & Kinh doanh BĐS (`29/2023/QH15`) (`examples/vn-real-estate-land-law-compliance/`)** | [`#660`](https://github.com/DOS/Luat/issues/660) (PR `#670`) | **Shipped:** CLI & máy chủ HTTP loopback Node.js 20+ ESM kiểm toán hợp đồng mua bán/đặt cọc/nhà ở hình thành trong tương lai và lô dự án theo bộ 3 luật hiệu lực `2024-08-01` (`31/2024/QH15`, `27/2023/QH15`, `29/2023/QH15`), trần đặt cọc `<=5%`, đợt đầu `<=30%` gồm cọc, trước bàn giao `<=70%` trong nước / `<=50%` FDI, trước sổ hồng `<=95%`, thanh toán không tiền mặt Điều 48 & ngưỡng GTGT `5 triệu VNĐ` Luật `48/2024/QH15`, `#545` & tách VBHN, xuất Markdown/JSON/SARIF 2.1.0 và kiểm thử offline gắn CI. |
| **Bộ Khởi tạo Tuân thủ FinTech, Thanh toán không dùng tiền mặt (`52/2024/NĐ-CP`) & Phòng chống rửa tiền AML (`14/2022/QH15`) (`examples/vn-fintech-aml-payments-compliance/`)** | [`#661`](https://github.com/DOS/Luat/issues/661) (PR `#667`) | **Shipped:** CLI & máy chủ HTTP loopback Node.js 20+ ESM kiểm toán lô thanh toán CSV/JSON & chính sách theo Luật PCRT `14/2022/QH15` & QĐ `11/2023/QĐ-TTg` (ngưỡng báo cáo giao dịch giá trị lớn LVR `400 triệu VNĐ` & phát hiện chia nhỏ giao dịch STR trong ngày), Nghị định `52/2024/NĐ-CP`, QĐ `2345/QĐ-NHNN` -> TT `50/2024/TT-NHNN` & TT `17/2024/TT-NHNN` (sinh trắc học `>10 triệu/GD` & `>20 triệu/ngày`), ngưỡng GTGT `5 triệu VNĐ` Luật `48/2024/QH15`, Luật BVDLCN `91/2025/QH15`, xuất Markdown/JSON/SARIF 2.1.0/CSV và kiểm thử offline gắn CI. |
| **Bộ Khởi tạo Tuân thủ Y tế, Mỹ phẩm (`06/2011/TT-BYT`), TPBVSK (`15/2018/NĐ-CP`) & Thiết bị Y tế (`98/2021/NĐ-CP`) DVCQG (`examples/vn-healthcare-cosmetics-dvcqg-compliance/`)** | [`#662`](https://github.com/DOS/Luat/issues/662) (PR `#669`) | **Shipped:** CLI & máy chủ HTTP loopback Node.js 20+ ESM kiểm toán hồ sơ sản phẩm (`.csv`/`.json`) & nội dung quảng cáo/nhãn (`.md`/`.txt`) cho mỹ phẩm, TPBVSK, thực phẩm thường, thiết bị y tế (Loại A/B vs C/D) và dược phẩm theo quy định Bộ Y tế & DVCQG (`06/2011/TT-BYT`, câu khuyến cáo bắt buộc TPBVSK & XNQC theo `15/2018/NĐ-CP`, `98/2021/NĐ-CP`, hạn chế bán thuốc kê đơn online Luật Dược sửa đổi `44/2024/QH15`, quét quảng cáo chữa bệnh Luật Quảng cáo `16/2012/QH13`, tra cứu TTHC DVCQG & HS/FTA), xuất JSON/Markdown/SARIF 2.1.0/CSV và kiểm thử offline gắn CI. |
| **Bộ Khởi tạo Tuân thủ Thuế Sàn TMĐT & Hộ Kinh doanh (`NĐ 117/2025/NĐ-CP`) (`examples/vn-ecommerce-platform-tax-compliance/`)** | [`#663`](https://github.com/DOS/Luat/issues/663) (PR `#668`) | **Shipped:** CLI & máy chủ HTTP loopback Node.js 20+ ESM kiểm toán lô đối soát người bán Shopee/TikTok Shop/Lazada & chính sách theo Nghị định `117/2025/NĐ-CP` (hiệu lực `2025-07-01` khấu trừ thuế GTGT + TNCN theo nhóm hàng hóa/dịch vụ/vận tải, cư trú/không cư trú, cổng MST doanh nghiệp & ngưỡng `5 triệu VNĐ` Luật `48/2024/QH15`), NĐ `52/2013`/`85/2021`, Luật BVQLNTD `19/2023/QH15`, Luật QLT `108/2025/QH15` Điều 52 chuyển đổi HKD, xuất Markdown/JSON/SARIF 2.1.0/CSV và kiểm thử offline gắn CI. |
| **Sân chơi Tuân thủ Chuyên ngành Việt Nam trên Docs Portal (`#vn-industry-compliance-playground`) & Hoàn thiện P2 `#statutory-deadline-explorer` (`site/`)** | [`#664`](https://github.com/DOS/Luat/issues/664) (PR `#666`) | **Shipped:** Tích hợp `#vn-industry-compliance-playground` chạy 100% cục bộ không gọi mạng (4 tab WAI-ARIA cho BĐS, FinTech/AML, Y tế/Mỹ phẩm/TPBVSK và Thuế Sàn TMĐT kèm snippet CLI/REST/MCP, 0 `innerHTML` và miễn trừ song ngữ) cùng 6 bản hoàn thiện P2 cho `#statutory-deadline-explorer`. |
| **Đồng bộ Hệ sinh thái Wave `v0.52.0`, Gắn CI 4 Bộ khởi tạo Chuyên ngành, Đồng bộ GitBook/Portal & Chuẩn bị `0.52.0`** | [`#665`](https://github.com/DOS/Luat/issues/665) | **Shipped:** Gắn đủ 4 bộ kiểm thử chuyên ngành Wave `v0.52.0` vào `.github/workflows/ci.yml` (`validate-specs` & `conformance`), cập nhật tài liệu song ngữ README/Roadmap/Examples/Ecosystem/Store, đồng bộ `docs/en/**` & `site/**`, và nâng toàn bộ điểm neo phiên bản (8 SDK, 16 Skills, starters, connectors, workflows, extensions, tests) lên `0.52.0`. |

---

## Các cột mốc sắp tới (Phụ thuộc Lõi Upstream / Cổng phê duyệt)

Các mở rộng hệ sinh thái sau phụ thuộc vào tiến độ phát hành từ lõi/gateway `DOS/DOS.AI` hoặc phê duyệt phát hành của chủ sở hữu trước khi tích hợp vào `DOS/Luat`:

| Cột mốc | Theo dõi | Điều kiện tiên quyết (Upstream Gate) | Phạm vi dự kiến trên Hệ sinh thái Mở |
| --- | --- | --- | --- |
| **Cảnh báo Legal Watch nâng cao (`Watch Alerts`)** | Upstream `DOS/DOS.AI` | Hoàn tất pipeline Legal Watch & webhook diff chi tiết từ lõi | Mở rộng schema `WebhookEvent`, mẫu cảnh báo biến động tới từng điều/khoản và bộ tích hợp kênh thông báo chủ động. |
| **Tra cứu Rủi ro Pháp lý (`Legal Risk Lookup`)** | Upstream `DOS/DOS.AI` | Hoàn tất engine đánh giá rủi ro tuân thủ & công bố hợp đồng API | Bổ sung schema công khai, tài liệu OpenAPI/MCP và hàm SDK tra cứu rủi ro tuân thủ/chế tài xử phạt gắn `version_id` chuẩn Gold. |
| **Công bố Bảng điểm Benchmark Vietnamese Legal AI** | [`#5`](https://github.com/DOS/Luat/issues/5) | Hoàn tất chạy đánh giá Wave 1 Stream 4 (`DOS/DOS.AI#9835` / `packages/luat-eval`) trên kho Beta | Công bố báo cáo JSON & Markdown 8 trục đã làm sạch theo `specs/benchmark-report.schema.json` tại `benchmarks/scoreboards/reports/` và cập nhật `benchmarks/README.md` qua `scripts/render-scoreboard.mjs`. |

---

## Đóng góp

Hoan nghênh đóng góp cho các SDK mỏng, cấu hình client, tài liệu, Agent Skills, mẫu workflow và bộ kiểm thử — vui lòng xem [`CONTRIBUTING.md`](./CONTRIBUTING.md) và [`SECURITY.md`](./SECURITY.md) trước khi mở Pull Request.
