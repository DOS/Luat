# ERP Việt Nam, 5 Chat Bot, Enterprise Starters & IDE

Bộ mẫu tích hợp hoàn chỉnh (zero-dependency, sẵn sàng kiểm thử offline) giúp kết nối **DOS Legal Core** trực tiếp vào phần mềm kế toán – ERP phổ biến tại Việt Nam, kênh chat nội bộ doanh nghiệp, 5 khung backend doanh nghiệp và công cụ làm việc hằng ngày của lập trình viên.

***

## 1. 3 Tích hợp ERP Việt Nam (Cổng Kế toán Fail-Closed)

| Hệ thống ERP                       | Mã nguồn                                                                          | Tính năng cốt lõi                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **MISA meInvoice & Bravo ERP**     | [`examples/erp-misa-bravo-adapter/`](../../../../examples/erp-misa-bravo-adapter) | Adapter Node.js 22+ không phụ thuộc ngoài: tiếp nhận webhook hóa đơn đầu vào MISA meInvoice & quy trình chứng từ Bravo, gọi `POST /risk/invoice-check` theo cơ chế **fail-closed** (`HOLD` / `ALLOW_WITH_DOSSIER` cho `issued_before_notice` / `PASS`), xác minh Legal Watch webhook `HMAC-SHA256`, làm giàu thông tin tác động quy định (`POST /compliance/impact`, tách biệt VBHN) & Án lệ (`GET /case-law`), kèm SSRF guard & ẩn bí mật |
| **Odoo 17/18 Vietnam (`l10n_vn`)** | [`examples/erp-odoo-vn/`](../../../../examples/erp-odoo-vn)                       | Cầu nối Python 3.11+ thuần stdlib + mẫu addon Odoo (`res.partner`, `account.move.action_post`, Chatter `mail.message`): tự động sàng lọc MST đối tác (`POST /risk/lookup`), chặn ghi sổ hóa đơn mua hàng khi `HOLD`, đính kèm checklist hồ sơ giải trình lên Chatter khi `issued_before_notice` và nhận cảnh báo Legal Watch                                                                                                               |

Xem chi tiết nghiệp vụ đọc kết quả `HOLD` / `ALLOW_WITH_DOSSIER` / `PASS` tại [Kiểm tra rủi ro Doanh nghiệp & Hóa đơn](../huong-dan-luat.app-nguoi-dung-and-doanh-nghiep/rui-ro-doanh-nghiep-hoa-don.md).

***

## 2. 5 Chat Bot Pháp lý Doanh nghiệp

Toàn bộ 5 bot đều không phụ thuộc thư viện nặng, hỗ trợ nhận thông báo biến động luật qua **Legal Watch `HMAC-SHA256` webhook** và bộ lệnh tra cứu nhanh cho nhóm Kế toán – Pháp chế – Kinh doanh:

| Nền tảng Chat       | Mã nguồn                                                                  | Lệnh tra cứu hỗ trợ                                                                                                               |
| ------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **Telegram**        | [`examples/telegram-law-bot/`](../../../../examples/telegram-law-bot)     | `/tra`, `/hieuluc`, `/xacminh`, `/anle`, `/mst`, `/hoadon` (hỗ trợ cả polling & webhook)                                          |
| **Zalo OA**         | [`examples/zalo-oa-law-bot/`](../../../../examples/zalo-oa-law-bot)       | Tra cứu văn bản, hiệu lực, Án lệ (`/anle`), MST (`/mst`) và hóa đơn (`/hoadon`) trực tiếp trên Zalo Official Account              |
| **Slack / Lark**    | [`examples/slack-lark-law-bot/`](../../../../examples/slack-lark-law-bot) | Slash commands `/tra`, `/hieuluc`, `/xacminh`, `/anle`, `/mst`, `/hoadon` + đẩy cảnh báo Legal Watch vào kênh `#phap-che`         |
| **Discord**         | [`examples/discord-law-bot/`](../../../../examples/discord-law-bot)       | Slash commands `/luat tra`, `/luat hieuluc`, `/luat xacminh`, `/luat help` + đẩy cảnh báo Legal Watch vào kênh chỉ định           |
| **Microsoft Teams** | [`examples/teams-law-bot/`](../../../../examples/teams-law-bot)           | Adaptive Cards hiển thị trích dẫn `EvidencePack` qua các lệnh `/tra`, `/hieuluc`, `/xacminh`, `/help` và đẩy cảnh báo Legal Watch |

***

## 3. 5 Enterprise Backend Framework Starters

Các dự án mẫu chuẩn sản xuất sử dụng trực tiếp SDK chính thức của từng ngôn ngữ (kèm endpoint xác minh webhook `HMAC-SHA256`, tra cứu song thời và kiểm tra rủi ro hóa đơn):

| Framework            | Ngôn ngữ & SDK                           | Mã nguồn                                                                  |
| -------------------- | ---------------------------------------- | ------------------------------------------------------------------------- |
| **Go Gin**           | Go 1.22+ (`github.com/DOS/Luat/sdks/go`) | [`examples/go-gin/`](../../../../examples/go-gin)                         |
| **PHP Laravel**      | PHP 8.2+ (`dos-ai/law`)                  | [`examples/php-laravel/`](../../../../examples/php-laravel)               |
| **ASP.NET Core**     | C# / .NET 8+ (`Dos.Law`)                 | [`examples/dotnet-aspnet-core/`](../../../../examples/dotnet-aspnet-core) |
| **Java Spring Boot** | Java 17+ / Kotlin (`ai.dos:dos-law`)     | [`examples/java-spring-boot/`](../../../../examples/java-spring-boot)     |
| **Rust Axum**        | Rust 1.75+ (`dos-law`)                   | [`examples/rust-axum/`](../../../../examples/rust-axum)                   |

***

## 4. Tiện ích IDE & Desktop (VS Code & Raycast)

* **VS Code Extension** (tương thích cả **Cursor** & **Windsurf**) — [`examples/vscode-extension/`](../../../../examples/vscode-extension): Tra cứu nhanh điều luật, kiểm tra hiệu lực Canonical URI và xác minh trích dẫn ngay trên đoạn văn bản đang bôi đen trong trình soạn thảo.
* **Raycast Extension (macOS)** — [`examples/raycast-extension/`](../../../../examples/raycast-extension): Mở phím tắt toàn hệ thống để tra cứu văn bản pháp luật, Án lệ TANDTC và kiểm tra nhanh MST đối tác trong 2 giây.

***

## Tài liệu liên quan

* [7 SDK chính thức & CLI `dos-law-check`](sdks.md)
* [Tự động hóa No-Code, Bảng tính & 3 GitHub Actions](automation-workflows.md)
* [Giám sát Production, OpenTelemetry & SLO](../dac-ta-ky-thuat-and-van-hanh-production/observability.md)
* [Xác thực & Bảo mật Webhook (`HMAC-SHA256`)](../bat-dau-cho-lap-trinh-vien/authentication.md)
