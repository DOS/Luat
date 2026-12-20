# Kết nối AI 1-chạm (DOS.Me OAuth 2.1)

Kết nối trực tiếp máy chủ Remote MCP chính thức của DOS Legal (**`https://api.dos.ai/mcp/law`**, chuẩn `MCP 2025-03-26`, **16 công cụ**) vào trợ lý AI bạn dùng hằng ngày chỉ trong vài phút — giúp AI tra cứu luật Việt Nam theo thời điểm, kiểm chứng trích dẫn, tra cứu Án lệ TANDTC và kiểm tra rủi ro hóa đơn MST mà **không bịa đặt điều luật**.

***

## 1. Hai cách xác thực chính thức

| Phương thức                     | Phù hợp cho                                                                                                     | Cách thực hiện                                                                                                                                            |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`DOS.Me` OAuth 2.1 (1-chạm)** | **Claude.ai (Web & Mobile)**, **ChatGPT Connector**, ứng dụng web hỗ trợ Remote MCP OAuth                       | Dán URL `https://api.dos.ai/mcp/law` → bấm kết nối → đăng nhập bằng tài khoản `DOS.Me`. Không cần sao chép API key hay cài đặt gì trên máy.               |
| **API Key (`dos_sk_...`)**      | **Claude Desktop**, **Cursor**, **Antigravity**, **VS Code**, **Gemini CLI**, Claude Code và các IDE/CLI cục bộ | Tạo 1 API key dùng chung tại [`app.dos.ai`](https://app.dos.ai) và gắn qua biến môi trường `DOS_API_KEY` (header `Authorization: Bearer ${DOS_API_KEY}`). |

> **Môi trường thử nghiệm (Beta):** Nếu cần thử tính năng mới trước khi ra mắt chính thức, có thể dùng endpoint `https://beta-api.dos.ai/mcp/law`.

***

## 2. Kết nối 1-chạm trên nền tảng Web & Mobile

### Claude.ai (Web & Mobile)

1. Mở **Claude.ai** → vào **Settings → Connectors** (hoặc **Integrations**).
2. Chọn **Add custom connector** và nhập:
   * **Name:** `DOS Legal (Luat.app)`
   * **Remote MCP Server URL:** `https://api.dos.ai/mcp/law`
3. Bấm **Connect** và xác nhận đăng nhập 1-chạm bằng **`DOS.Me` OAuth 2.1**.
4. Mở một cuộc trò chuyện mới trên Web hoặc ứng dụng di động Claude (iOS/Android) — toàn bộ 16 công cụ pháp lý Việt Nam đã sẵn sàng.

### ChatGPT Connector (và Custom GPT Actions)

* **Với ChatGPT MCP Connector:** Thêm Remote MCP Server `https://api.dos.ai/mcp/law` trong mục **Settings → Connectors**, sau đó đăng nhập qua **`DOS.Me` OAuth 2.1**.
* **Với Custom GPT Actions:** Nhập trực tiếp đặc tả OpenAPI `https://api.dos.ai/v1/law/openapi.json` (hoặc tệp cấu hình rút gọn sẵn có tại [`connectors/chatgpt/`](../../../../connectors/chatgpt)) và chọn xác thực Bearer Token / OAuth.

### Gemini (Gemini CLI Extension & Vertex AI)

*   **Gemini CLI:** Cài đặt nhanh cấu hình MCP bằng lệnh:

    ```bash
    npx --package @dos.ai/law dos-law-check init gemini-cli
    ```

    Hoặc dùng gói Extension có sẵn tại [`connectors/gemini-extensions/`](../../../../connectors/gemini-extensions).
* **Google ADK / Vertex AI:** Xem hướng dẫn chi tiết tại [Tích hợp Google ADK](../giao-thuc-mcp-and-tich-hop-ai-agent/integrations/integrations-google-adk.md).

***

## 3. Kết nối nhanh trên Desktop & IDE (1 lệnh duy nhất)

Công cụ dòng lệnh `dos-law-check` (đi kèm `@dos.ai/law`) tự động sinh hoặc gộp cấu hình MCP chuẩn cho từng ứng dụng mà không làm mất các MCP server khác của bạn:

```bash
# Đặt API key vào môi trường (lấy tại https://app.dos.ai)
export DOS_API_KEY="<YOUR_DOS_API_KEY>"

# Chọn 1 lệnh tương ứng với ứng dụng bạn dùng:
npx --package @dos.ai/law dos-law-check init claude-desktop
npx --package @dos.ai/law dos-law-check init cursor
npx --package @dos.ai/law dos-law-check init antigravity
npx --package @dos.ai/law dos-law-check init vscode
npx --package @dos.ai/law dos-law-check init claude-code
```

### Cấu hình JSON chuẩn (nếu muốn dán thủ công)

Áp dụng cho **Claude Desktop**, **Cursor** (`.cursor/mcp.json`), **Antigravity**, và **VS Code** (`.vscode/mcp.json`):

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

### Kiểm tra kết nối sau khi cài đặt

```bash
npx --package @dos.ai/law dos-law-check doctor
```

Lệnh này xác minh kết nối tới `https://api.dos.ai/v1/law/openapi.json` và bắt tay giao thức `MCP 2025-03-26` tại `https://api.dos.ai/mcp/law` mà **không bao giờ in ra API key của bạn**.

***

## 4. Thử ngay 4 câu hỏi mẫu sau khi kết nối

1. **Tra cứu hiệu lực tại một ngày:** _"Kiểm tra Điều 10 Nghị định 123/2020/NĐ-CP có còn hiệu lực tại ngày 2026-01-01 không, và so sánh khác biệt với ngày 2024-06-01."_
2. **Kiểm chứng trích dẫn trong hợp đồng:** _"Xác minh giúp tôi tất cả trích dẫn luật và nghị định trong đoạn hợp đồng này xem điều khoản nào đã hết hiệu lực hoặc bị sửa đổi."_
3. **Tra cứu Án lệ TANDTC:** _"Tìm các Án lệ TANDTC đang có hiệu lực (`active`) liên quan đến hợp đồng đặt cọc chuyển nhượng quyền sử dụng đất, kèm link gốc anle.toaan.gov.vn."_
4. **Kiểm tra rủi ro hóa đơn đầu vào:** _"Kiểm tra rủi ro MST 0101234567 cho tờ hóa đơn trị giá 12.000.000 VND lập ngày 2025-08-15, cho biết kết quả HOLD/PASS và danh mục hồ sơ giải trình nếu cần."_

***

## Tài liệu liên quan

* [AI Connectors & 9 Agent Skills](../he-sinh-thai-dos-legal/ai-connectors-and-skills.md)
* [Tài liệu 16 công cụ MCP (`MCP 2025-03-26`)](../giao-thuc-mcp-and-tich-hop-ai-agent/mcp-tools.md)
* [Hướng dẫn bắt đầu nhanh (`quickstart.md`)](../bat-dau-cho-lap-trinh-vien/quickstart.md)
* [Xác thực & Bảo mật Webhook (`authentication.md`)](../bat-dau-cho-lap-trinh-vien/authentication.md)
