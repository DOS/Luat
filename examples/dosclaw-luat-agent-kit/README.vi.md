# Bộ Khung Trợ Lý Pháp Lý & Phát Hành Đa Kênh DOS Claw / OpenClaw (`examples/dosclaw-luat-agent-kit`)

> **Ngôn ngữ:** [English](./README.md) | **Tiếng Việt**

Bộ khung mẫu **không phụ thuộc thư viện ngoài (zero-dependency)** chạy trên Node.js 20+ ESM giúp đội ngũ triển khai **Trợ lý Pháp lý Việt Nam & Bot Thông báo Phát hành Đa kênh** trên **DOS Claw / OpenClaw**, đồng bộ tuyệt đối với DOS Legal Core MCP Server (`https://api.dos.ai/mcp/law`, giao thức `2025-03-26`, đầy đủ 22 công cụ MCP) và DOS Claw Direct Agent Chat API (`https://api.dos.ai/v1/agent/:id/sessions` + `messages`).

## Thành phần trong bộ khung

| Tệp | Vai trò |
| --- | --- |
| [`SOUL.md`](./SOUL.md) | Hồ sơ nhân cách & nguyên tắc nền tảng sẵn sàng nhập vào DOS Claw / OpenClaw: tra cứu có căn cứ, chính xác theo thời điểm (`01/2021/NĐ-CP` → `168/2025/NĐ-CP` từ `2025-07-01`), đối chiếu DVCQG và miễn trừ trách nhiệm song ngữ EN/VI. |
| [`AGENTS.md`](./AGENTS.md) | Sổ tay vận hành gồm **ma trận định tuyến 22 công cụ MCP**, các cổng chặn an toàn (fail-closed) khi trích dẫn sai/hết hiệu lực/lệch TTHC, quy trình phát hành `auto` vs `draft` (duyệt 1 chạm) và bảo mật bí mật. |
| [`config/dosclaw.json`](./config/dosclaw.json) | Cấu hình MCP client cho DOS Claw / OpenClaw trỏ chính xác tới `https://api.dos.ai/mcp/law` (`streamable-http`, `protocolVersion: "2025-03-26"`, `Authorization: Bearer ${DOS_API_KEY}`). |
| [`config/mcp-tool-guardrails.json`](./config/mcp-tool-guardrails.json) | Chính sách kiểm soát có cấu trúc cho toàn bộ **22** công cụ chuẩn trong `mcp/tools.json` (chỉ đọc vs ghi `subscribe_changes`, tham số bắt buộc, danh sách URL cho phép, đồng bộ `#545`). |
| [`templates/`](./templates/telegram.md) | Mẫu định dạng chuẩn cho từng kênh: **Telegram** (`<= 4096`), **Discord** (`<= 2000`), **Zalo** (`<= 2000`, thuần văn bản không vỡ markdown), và **Facebook** (`<= 5000`, đoạn văn dễ đọc + hashtag). |
| [`src/security.mjs`](./src/security.mjs) | Ghim nguồn URL chặt (`https://api.dos.ai`, `https://dichvucong.gov.vn/`, `https://anle.toaan.gov.vn/`), kiểm tra UUID / `dos_ag_*` / `ses_*` / `Idempotency-Key`, chặn SSRF webhook và ẩn bí mật. |
| [`src/mcp-guardrails.mjs`](./src/mcp-guardrails.mjs) | Bộ kiểm tra tham số trước khi gọi 22 công cụ MCP và các cổng quyết định fail-closed (`evaluateProcedureDriftGate`, `evaluateCitationGate`, `evaluateConsolidatedViewGate`, `evaluateRegulatoryImpactGate`). |
| [`src/channels.mjs`](./src/channels.mjs) | Bộ dựng nội dung phát hành đa kênh (đảm bảo đủ 5 liên kết chính thức) và bản tóm tắt pháp lý có kiểm chứng nguồn DVCQG cùng miễn trừ EN/VI. |
| [`src/agent-chat-harness.mjs`](./src/agent-chat-harness.mjs) | Client gọi Direct Agent Chat API (`POST /v1/agent/:id/sessions` + `/messages`, `stream: false`, `Idempotency-Key`), máy chủ giả lập loopback cục bộ `127.0.0.1` và bộ kiểm định bộ khung. |
| [`src/cli.mjs`](./src/cli.mjs) | Công cụ CLI không phụ thuộc ngoài (`validate`, `harness`, `render-broadcast`, `send`). |

## Bắt đầu nhanh (100% Ngoại tuyến, Không cần `npm install`)

```bash
cd examples/dosclaw-luat-agent-kit

# 1. Kiểm định SOUL.md, AGENTS.md, config/dosclaw.json, hàng rào 22 MCP tool và mẫu kênh
node src/cli.mjs validate

# 2. Chạy bài kiểm tra tự động khép kín trên loopback Direct Agent Chat API (auto + draft + replay + hỏi đáp pháp lý)
node src/cli.mjs harness

# 3. Xem trước thông báo phát hành cho 4 kênh (Telegram, Discord, Zalo, Facebook)
node src/cli.mjs render-broadcast --tag v0.43.0 --mode draft

# 4. Xem payload yêu cầu Direct Agent Chat API đã ẩn bí mật (không gửi HTTP thực tế)
node src/cli.mjs send --tag v0.43.0 --mode draft --dry-run

# 5. Chạy bộ kiểm thử đơn vị và loopback
node --test test/*.test.mjs
```

## Nhập vào DOS Claw / OpenClaw

1. **Nhân cách & Sổ tay vận hành:** Sao chép [`SOUL.md`](./SOUL.md) và [`AGENTS.md`](./AGENTS.md) vào không gian làm việc của agent trên DOS Claw / OpenClaw.
2. **Kết nối MCP Server:** Nhập [`config/dosclaw.json`](./config/dosclaw.json) và cấu hình biến môi trường bí mật `DOS_API_KEY` (`dos_sk_*`) trong trình quản lý bí mật (tuyệt đối không commit khóa thật vào git).
3. **Mẫu kênh truyền thông:** Gắn [`templates/telegram.md`](./templates/telegram.md), [`templates/discord.md`](./templates/discord.md), [`templates/zalo.md`](./templates/zalo.md), và [`templates/facebook.md`](./templates/facebook.md) cho các kênh đã kết nối.
4. **Tự động phát hành:** Khai báo `DOSCLAW_LUAT_AGENT_ID` (UUID 36 ký tự chữ thường) và `DOSCLAW_LUAT_API_KEY` (khóa Bearer `dos_ag_*` theo từng agent) để gọi Direct Agent Chat API (`https://api.dos.ai/v1/agent/:id/sessions` + `/messages` với `Idempotency-Key` và `stream: false`) trực tiếp hoặc qua `scripts/announce-dosclaw-release.mjs`.

## Bảo mật, Nguồn gốc & Đồng bộ `#545`

- **Danh sách URL cho phép nghiêm ngặt:** Direct Agent Chat API và MCP bị ghim cứng vào `https://api.dos.ai` (`https://api.dos.ai/mcp/law` cho MCP); đường dẫn Thủ tục hành chính (TTHC) chỉ cho phép `https://dichvucong.gov.vn/`; Án lệ TANDTC chỉ cho phép `https://anle.toaan.gov.vn/`. Mọi hạ cấp HTTP, cổng lạ, thông tin đăng nhập nhúng trong URL hay chuyển hướng 3xx đều bị chặn fail-closed.
- **Ẩn bí mật tuyệt đối:** `dos_ag_*`, `dos_sk_*`, `ses_*`, tiêu đề `Bearer`/`Authorization` và tham số truy vấn nhạy cảm luôn được thay bằng `[REDACTED]` trên stdout, stderr, chế độ `--dry-run` và thông báo lỗi.
- **Đồng bộ dữ liệu `#545` (Nghị định & DVCQG):**
  - **Nghị định `01/2021/NĐ-CP`** (`vn/nd/2021/01-nd-cp`) đã hết hiệu lực từ **`2025-07-01`** và được thay thế bởi **Nghị định `168/2025/NĐ-CP`** (`vn/nd/2025/168-nd-cp`).
  - Các mã TTHC chính thức trên DVCQG được kiểm chứng gồm `1.001193` (*Đăng ký khai sinh*), `1.004602` (*Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế*), và `2.002043` (*Đăng ký thành lập công ty cổ phần* — tự động bật cảnh báo `HOLD_FOR_LEGAL_REVIEW` khi căn cứ pháp lý liên kết vẫn trỏ về `01/2021/NĐ-CP` đã hết hiệu lực).
- **Hàng rào 22 công cụ MCP:** Chặn công cụ ngoài danh sách 22 tool, chặn tham số định danh tenant phía máy chủ, kiểm tra đủ 21 biểu thuế HS (`MFN`..`VIFTA`) và 3 cấp TTHC (`ministry`, `province`, `ward`), bắt buộc HTTPS + chống SSRF cho `webhook_url`, và yêu cầu xác nhận chủ sở hữu trước khi gọi `subscribe_changes`.

## Miễn trừ trách nhiệm bắt buộc

- **Tiếng Việt:** Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Vui lòng đối chiếu hiệu lực văn bản quy phạm pháp luật, Thủ tục hành chính (TTHC) tại https://dichvucong.gov.vn/ và nghĩa vụ thuế/hải quan với cơ quan có thẩm quyền hoặc chuyên gia có giấy phép trước khi áp dụng.
- **English:** Not legal advice, not tax advice, and not professional advice. Verify statutory effectiveness, Administrative Procedures (TTHC) on https://dichvucong.gov.vn/, and customs/tax obligations with competent authorities or a licensed professional before acting.
