# ERP Việt Nam, 5 Chat Bot, Enterprise Starters & IDE

Bộ mẫu tích hợp hoàn chỉnh (zero-dependency, sẵn sàng kiểm thử offline) giúp kết nối **DOS Legal Core** trực tiếp vào phần mềm kế toán – ERP phổ biến tại Việt Nam, kênh chat nội bộ doanh nghiệp, 5 khung backend doanh nghiệp và công cụ làm việc hằng ngày của lập trình viên.

---

## 1. 5 Tích hợp ERP Việt Nam & Doanh nghiệp (Cổng Kế toán Fail-Closed)

| Hệ thống ERP | Mã nguồn | Tính năng cốt lõi |
|---|---|---|
| **MISA meInvoice & Bravo ERP** | [`examples/erp-misa-bravo-adapter/`](https://github.com/DOS/Luat/tree/main/examples/erp-misa-bravo-adapter) | Adapter Node.js 22+ không phụ thuộc ngoài: tiếp nhận webhook hóa đơn đầu vào MISA meInvoice & quy trình chứng từ Bravo, gọi `POST /risk/invoice-check` theo cơ chế **fail-closed** (`HOLD` / `ALLOW_WITH_DOSSIER` cho `issued_before_notice` / `PASS`), tra cứu danh mục văn bản qua `GET /v1/erp/catalog` (`GET /v1/law/catalog` với `q` `1..160` ký tự, cảnh báo `degraded` + `Cache-Control: no-store` & đánh dấu VBHN), xác minh Legal Watch webhook `HMAC-SHA256`, làm giàu thông tin tác động quy định (`POST /compliance/impact`, tách biệt VBHN) & Án lệ (`GET /case-law`), kèm SSRF guard & ẩn bí mật |
| **Odoo 17/18 Vietnam (`l10n_vn`)** | [`examples/erp-odoo-vn/`](https://github.com/DOS/Luat/tree/main/examples/erp-odoo-vn) | Cầu nối Python 3.11+ thuần stdlib + mẫu addon Odoo (`res.partner`, `account.move.action_post`, Chatter `mail.message`): tự động sàng lọc MST đối tác (`POST /risk/lookup`), chặn ghi sổ hóa đơn mua hàng khi `HOLD`, tra cứu danh mục pháp luật (`GET /v1/law/catalog` hỗ trợ `q` `1..160` ký tự, cảnh báo `degraded` `Cache-Control: no-store` trên Chatter & tách bạch VBHN), đính kèm checklist hồ sơ giải trình lên Chatter khi `issued_before_notice` và nhận cảnh báo Legal Watch |
| **Cầu nối Hóa đơn điện tử & MST MISA AMIS / Fast Accounting / Base.vn** | [`examples/vn-accounting-einvoice-bridge/`](https://github.com/DOS/Luat/tree/main/examples/vn-accounting-einvoice-bridge) | Cầu nối HTTP/webhook & CLI Node.js 20+ ESM không phụ thuộc ngoài cho MISA AMIS Kế toán/meInvoice, Fast Accounting & Base.vn Workflow thực thi cổng tiền ghi sổ `HOLD`/`WARN`/`ALLOW` fail-closed, ngưỡng thanh toán không tiền mặt `5.000.000 VND` Luật `48/2024/QH15`, lộ trình Nghị định `123/2020/NĐ-CP` → `70/2025/NĐ-CP` → `254/2026/NĐ-CP`, kiểm tra độ trễ `#545` & TTHC DVCQG (`1.001193`/`1.004602`/`2.002043`) và xác minh HMAC-SHA256 chống phát lại/SSRF/ẩn bí mật |
| **SAP Business One & Oracle NetSuite** | [`examples/erp-sap-netsuite-adapter/`](https://github.com/DOS/Luat/tree/main/examples/erp-sap-netsuite-adapter) | Adapter HTTP & batch Node.js 22+ không phụ thuộc ngoài chuẩn hóa SAP Service Layer (`BusinessPartners`/`PurchaseInvoices`) và NetSuite REST/SuiteScript (`vendor`/`vendorBill` với trường tùy biến `custentity_dos_*`/`custbody_dos_*`), thực thi cổng tiền ghi sổ `ALLOW`/`ALLOW_WITH_DOSSIER`/`HOLD`, kiểm tra tỷ giá VND, tra cứu HS/FTA & độ trễ TTHC DVCQG, và xác minh Legal Watch webhook `HMAC-SHA256` kèm theo dõi chống phát lại |

Xem chi tiết nghiệp vụ đọc kết quả `HOLD` / `ALLOW_WITH_DOSSIER` / `PASS` tại [Kiểm tra rủi ro Doanh nghiệp & Hóa đơn](../luat-app/rui-ro-doanh-nghiep-hoa-don.md).

---

## 2. 5 Chat Bot Pháp lý Doanh nghiệp

Toàn bộ 5 bot đều không phụ thuộc thư viện nặng, hỗ trợ nhận thông báo biến động luật qua **Legal Watch `HMAC-SHA256` webhook** và bộ lệnh tra cứu nhanh cho nhóm Kế toán – Pháp chế – Kinh doanh:

| Nền tảng Chat | Mã nguồn | Lệnh tra cứu hỗ trợ |
|---|---|---|
| **Telegram** | [`examples/telegram-law-bot/`](https://github.com/DOS/Luat/tree/main/examples/telegram-law-bot) | `/tra`, `/danhmuc` (`q` `1..160` & cảnh báo `degraded` `no-store`), `/hieuluc`, `/xacminh`, `/anle`, `/mst`, `/hoadon`, `/bieumau`, `/hopdong` (hỗ trợ polling & webhook, lọc URL `.gov.vn` & tải `.docx`) |
| **Zalo OA** | [`examples/zalo-oa-law-bot/`](https://github.com/DOS/Luat/tree/main/examples/zalo-oa-law-bot) | Tra cứu văn bản, danh mục (`/danhmuc` với `q` `1..160` & cảnh báo `degraded` `no-store`), hiệu lực, Án lệ (`/anle`), MST (`/mst`), hóa đơn (`/hoadon`), biểu mẫu (`/bieumau`) và hợp đồng mẫu `.docx` (`/hopdong`) trực tiếp trên Zalo Official Account |
| **Slack / Lark** | [`examples/slack-lark-law-bot/`](https://github.com/DOS/Luat/tree/main/examples/slack-lark-law-bot) | Slash commands `/luat tra`, `danhmuc` (`q` `1..160` & cảnh báo `degraded` `no-store`), `hieuluc`, `xacminh`, `anle`, `mst`, `hoadon`, `bieumau`, `hopdong` + đẩy cảnh báo Legal Watch vào kênh `#phap-che` |
| **Discord** | [`examples/discord-law-bot/`](https://github.com/DOS/Luat/tree/main/examples/discord-law-bot) | Slash commands `/luat tra`, `/luat danhmuc` (`q` `1..160` & cảnh báo `degraded` `no-store`), `/luat hieuluc`, `/luat xacminh`, `/luat bieumau`, `/luat hopdong`, `/luat help` + đẩy cảnh báo Legal Watch vào kênh chỉ định |
| **Microsoft Teams** | [`examples/teams-law-bot/`](https://github.com/DOS/Luat/tree/main/examples/teams-law-bot) | Adaptive Cards hiển thị trích dẫn `EvidencePack`, danh mục (`/danhmuc` với `q` `1..160` & cảnh báo `degraded` `no-store`), biểu mẫu `.gov.vn` & hợp đồng `.docx` qua `/tra`, `/hieuluc`, `/xacminh`, `/bieumau`, `/hopdong`, `/help` và đẩy cảnh báo Legal Watch |

---

## 3. 5 Enterprise Backend Framework Starters

Các dự án mẫu chuẩn sản xuất sử dụng trực tiếp SDK chính thức của từng ngôn ngữ (kèm endpoint xác minh webhook `HMAC-SHA256`, tra cứu song thời, kiểm tra rủi ro hóa đơn và bộ bảo vệ Mã HS/FTA & độ trễ căn cứ pháp lý TTHC fail-closed):

| Framework | Ngôn ngữ & SDK | Mã nguồn |
|---|---|---|
| **Go Gin** | Go 1.22+ (`github.com/DOS/Luat/sdks/go`) | [`examples/go-gin/`](https://github.com/DOS/Luat/tree/main/examples/go-gin) |
| **PHP Laravel** | PHP 8.2+ (`dos-ai/law`) | [`examples/php-laravel/`](https://github.com/DOS/Luat/tree/main/examples/php-laravel) |
| **ASP.NET Core** | C# / .NET 8+ (`Dos.Law`) | [`examples/dotnet-aspnet-core/`](https://github.com/DOS/Luat/tree/main/examples/dotnet-aspnet-core) |
| **Java Spring Boot** | Java 17+ / Kotlin (`ai.dos:dos-law`) | [`examples/java-spring-boot/`](https://github.com/DOS/Luat/tree/main/examples/java-spring-boot) |
| **Rust Axum** | Rust 1.75+ (`dos-law`) | [`examples/rust-axum/`](https://github.com/DOS/Luat/tree/main/examples/rust-axum) |

---

## 4. Tiện ích Văn phòng, Trình duyệt, IDE & Desktop (Word, Google Docs, Chrome/Edge MV3, VS Code & Raycast)

- **Microsoft Word Add-in (`examples/word-addin/`)** — [`examples/word-addin/`](https://github.com/DOS/Luat/tree/main/examples/word-addin): Bộ khởi tạo Office.js không phụ thuộc ngoài tích hợp Playbook Pháp chế Doanh nghiệp & checklist redline, kiểm chứng trích dẫn hợp đồng, tra cứu rủi ro MST đối tác và tra cứu TTHC DVCQG.
- **Google Docs Apps Script Add-on (`examples/google-docs-addon/`)** — [`examples/google-docs-addon/`](https://github.com/DOS/Luat/tree/main/examples/google-docs-addon): Bộ khởi tạo Google Workspace Apps Script V8 không phụ thuộc ngoài với quyền OAuth tối thiểu (`documents.currentonly`), `urlFetchWhitelist` cố định (`https://api.dos.ai/v1/law/`), trích xuất & xác minh trích dẫn pháp luật, nhận diện VBHN, Playbook Pháp chế Doanh nghiệp & checklist redline, tra cứu HS/FTA & TTHC DVCQG.
- **Gmail Workspace Add-on (`examples/gmail-addon/`)** — [`examples/gmail-addon/`](https://github.com/DOS/Luat/tree/main/examples/gmail-addon): Bộ khởi tạo Google Apps Script V8 & `CardService` không phụ thuộc ngoài với quyền OAuth tối thiểu đọc 1 email đang mở (`gmail.addons.current.message.readonly`), `urlFetchWhitelist` cố định, tự động sàng lọc MST nhà cung cấp (`POST /risk/lookup` -> `HOLD`/`WARN`/`ALLOW`), xác minh trích dẫn & tách VBHN, cảnh báo độ trễ TTHC DVCQG, tra cứu HS/FTA và 0 `innerHTML`.
- **Microsoft Outlook & M365 Email Legal Compliance Add-in (`examples/outlook-addin/`)** — [`examples/outlook-addin/`](https://github.com/DOS/Luat/tree/main/examples/outlook-addin): Outlook/M365 Add-in không phụ thuộc ngoài (`manifest.xml` quyền tối thiểu `ReadItem`, taskpane song ngữ VI/EN 0 `innerHTML`) + máy chủ BFF Node.js 20+ gia cố kiểm toán Canonical ELI/AKN URI theo từng mệnh đề, nghị định hết hiệu lực `#545` (`01/2021/NĐ-CP` → `168/2025/NĐ-CP`), tách bạch VBHN, cảnh báo độ trễ TTHC (`1.001193`/`1.004602`/`2.002043`), HS/FTA và rủi ro MST + thanh toán không tiền mặt `5.000.000 VND` đa hóa đơn.
- **CLI Redline Hợp đồng & Playbook Pháp chế Độc lập (`examples/contract-redline-cli/`)** — [`examples/contract-redline-cli/`](https://github.com/DOS/Luat/tree/main/examples/contract-redline-cli): CLI Node.js 20+ ESM không phụ thuộc ngoài kiểm toán hợp đồng `.docx` (bộ đọc OOXML thuần `node:zlib` có rào chắn zip-bomb/CRC-32/XXE — không cần Word/LibreOffice), `.md`, `.txt` theo 8 nhóm Playbook Pháp chế Việt Nam kèm xác minh trích dẫn/VBHN live & `--offline`, xuất SARIF 2.1.0 / JSON / Markdown và cổng CI `--fail-on-severity`.
- **Đồng bộ Sổ đăng ký Pháp lý Notion (`examples/notion-legal-sync/`)** — [`examples/notion-legal-sync/`](https://github.com/DOS/Luat/tree/main/examples/notion-legal-sync): Bộ khởi tạo Node.js 20+ ESM không phụ thuộc ngoài đồng bộ văn bản pháp luật Việt Nam, TTHC DVCQG và mã HS/FTA sang cơ sở dữ liệu Notion Legal Register kèm cảnh báo độ trễ căn cứ pháp lý, Sync Hash ổn định và chế độ chạy thử `--offline`.
- **Đồng bộ Sổ đăng ký Pháp lý Airtable (`examples/airtable-legal-register/`)** — [`examples/airtable-legal-register/`](https://github.com/DOS/Luat/tree/main/examples/airtable-legal-register): CLI Node.js 20+ không phụ thuộc ngoài & Airtable Scripting Extension đồng bộ văn bản pháp luật, TTHC DVCQG và mã HS/FTA sang Airtable với chống trùng theo khóa chuẩn hóa, flush theo lô và rào chắn payload/SSRF fail-closed.
- **Đồng bộ Sổ đăng ký Pháp lý Lark Base / Feishu Bitable (`examples/lark-base-legal-sync/`)** — [`examples/lark-base-legal-sync/`](https://github.com/DOS/Luat/tree/main/examples/lark-base-legal-sync): CLI Node.js 20+ không phụ thuộc ngoài đồng bộ văn bản pháp luật, TTHC DVCQG và mã HS/FTA sang Lark Base / Feishu Bitable với xác thực `tenant_access_token`, chống trùng khóa chuẩn hóa, cảnh báo độ trễ căn cứ pháp lý và chế độ chạy thử `--offline`.
- **Đồng bộ Kho tri thức Pháp lý Confluence Cloud (`examples/confluence-legal-sync/`)** — [`examples/confluence-legal-sync/`](https://github.com/DOS/Luat/tree/main/examples/confluence-legal-sync): CLI Node.js 20+ không phụ thuộc ngoài đồng bộ văn bản pháp luật, TTHC DVCQG và mã HS/FTA sang trang XHTML storage-format trên Confluence Cloud (REST v2) kèm chống trùng khóa chuẩn hóa, cảnh báo độ trễ căn cứ pháp lý và `--offline`.
- **Đồng bộ Webhook Legal Watch sang Jira Cloud & Linear (`examples/jira-linear-legal-sync/`)** — [`examples/jira-linear-legal-sync/`](https://github.com/DOS/Luat/tree/main/examples/jira-linear-legal-sync): Máy chủ webhook & CLI batch Node.js 20+ không phụ thuộc ngoài xác minh `HMAC-SHA256` Legal Watch (cửa sổ ±300s, chống phát lại `delivery_id`, rào chắn SSRF/bí mật) và tự động tạo/cập nhật issue tuân thủ chống trùng trên Jira Cloud (REST v3) & Linear (GraphQL).
- **Kiểm toán Trích dẫn Kho nghiên cứu Obsidian (`examples/obsidian-legal-vault/`)** — [`examples/obsidian-legal-vault/`](https://github.com/DOS/Luat/tree/main/examples/obsidian-legal-vault): CLI Node.js 20+ & Obsidian Community Plugin tương thích di động (`manifest.json`, `versions.json`, `main.js`) quét kho ghi chú Markdown tìm URI `vn/...`, nghị định hết hiệu lực (`01/2021/NĐ-CP` → `168/2025/NĐ-CP`), mã TTHC DVCQG và mã HS/FTA để ghi callout & YAML frontmatter an toàn.
- **Microsoft Power Automate Custom Connector & M365 Copilot Declarative Agent (`examples/power-automate-copilot/`)** — [`examples/power-automate-copilot/`](https://github.com/DOS/Luat/tree/main/examples/power-automate-copilot): Power Platform Custom Connector (`apiDefinition.swagger.json`, luồng duyệt hợp đồng SharePoint) và M365 Copilot Declarative Agent với 10 thao tác chỉ đọc khớp schema `docs/openapi-v1.yaml` cùng rào chắn trích dẫn/độ trễ TTHC fail-closed.
- **Enterprise MCP Gateway Docker / Compose / Kubernetes (`examples/mcp-proxy-docker/`) & Helm Chart / Terraform Production Blueprint (`examples/mcp-proxy-helm-terraform/`)** — [`examples/mcp-proxy-docker/`](https://github.com/DOS/Luat/tree/main/examples/mcp-proxy-docker) & [`examples/mcp-proxy-helm-terraform/`](https://github.com/DOS/Luat/tree/main/examples/mcp-proxy-helm-terraform): Reverse-proxy gateway Streamable HTTP `MCP 2025-03-26` (22 công cụ) không phụ thuộc ngoài (`node:22-alpine` non-root UID `10001`, Docker Compose, K8s `Deployment`/`Service`/`NetworkPolicy`) kết hợp Helm Chart v2 chuẩn Production (`Restricted` PSS, `values.schema.json`, `HPA`, `PDB`, `Ingress`, `ExternalSecret`, W3C `traceparent`/OTLP) và module Terraform tái sử dụng.
- **Bộ Blueprint Trợ lý Pháp lý DOS Claw / OpenClaw & Phát tin Đa kênh (`examples/dosclaw-luat-agent-kit/`)** — [`examples/dosclaw-luat-agent-kit/`](https://github.com/DOS/Luat/tree/main/examples/dosclaw-luat-agent-kit): Bộ blueprint Node.js 20+ không phụ thuộc ngoài (`SOUL.md`, `AGENTS.md`, `mcp-tool-guardrails.json`, mẫu Telegram/Zalo/Facebook/Discord, CLI & harness Direct Agent Chat) kèm rào chắn 22 công cụ MCP fail-closed, chế độ `draft` mặc định, khóa idempotency theo phạm vi và ẩn bí mật JSON sâu.
- **Chrome & Edge Browser Extension (Manifest V3 — `Luat.app`)** — [`examples/browser-extension/`](https://github.com/DOS/Luat/tree/main/examples/browser-extension): Tiện ích mở rộng trình duyệt không phụ thuộc ngoài với Side Panel song ngữ VI/EN, 5 menu chuột phải theo vùng bôi đen, hỗ trợ đầy đủ 9 tuyến REST v1 (hiệu lực/trích dẫn, Án lệ TANDTC `anle.toaan.gov.vn`, Biểu mẫu `.gov.vn`, rủi ro MST/hóa đơn fail-closed `HOLD`/`REFUSE`), không yêu cầu `<all_urls>` và đi kèm bộ hồ sơ xuất bản Chrome Web Store / Edge Add-ons (`CHROMEWEBSTORE.md`).
- **VS Code Extension** (tương thích cả **Cursor** & **Windsurf**) — [`examples/vscode-extension/`](https://github.com/DOS/Luat/tree/main/examples/vscode-extension): Tra cứu nhanh điều luật, kiểm tra hiệu lực Canonical URI và xác minh trích dẫn ngay trên đoạn văn bản đang bôi đen trong trình soạn thảo.
- **Bộ công cụ JetBrains IDEs MCP & Kiểm toán Trích dẫn Ngoại vi (`examples/jetbrains-mcp-kit/`)** — [`examples/jetbrains-mcp-kit/`](https://github.com/DOS/Luat/tree/main/examples/jetbrains-mcp-kit): Bộ công cụ Node.js 20+ không phụ thuộc ngoài cho IntelliJ IDEA, WebStorm, PyCharm, GoLand, Rider, PhpStorm, CLion và RustRover gồm cấu hình 22 công cụ MCP, External Tools XML, Live Templates ELI/AKN và `src/audit-file.mjs` quét mã nguồn & Markdown tìm URI `vn/...`, nghị định hết hiệu lực, mã TTHC DVCQG và mã HS/FTA.
- **Raycast Extension (macOS)** — [`examples/raycast-extension/`](https://github.com/DOS/Luat/tree/main/examples/raycast-extension): Mở phím tắt toàn hệ thống để tra cứu văn bản pháp luật, Án lệ TANDTC và kiểm tra nhanh MST đối tác trong 2 giây.

---

## Tài liệu liên quan

- [7 SDK chính thức & CLI `dos-law-check`](./sdks.md)
- [Tự động hóa No-Code, Bảng tính & 3 GitHub Actions](./automation-workflows.md)
- [Giám sát Production, OpenTelemetry & SLO](../observability.md)
- [Xác thực & Bảo mật Webhook (`HMAC-SHA256`)](../authentication.md)
