# Cẩm nang phân phối & xác minh thư mục AI/MCP (`ai.dos/law`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

Tài liệu này hướng dẫn cách lập chỉ mục, xác nhận quyền sở hữu và phân phối **DOS Legal Core (Vietnamese Law MCP)** — vận hành trực tiếp tại `https://api.dos.ai/mcp/law` (`MCP 2025-03-26`, **22 công cụ MCP**, **37 tuyến REST OpenAPI v1**, lớp thin edge `Apache-2.0` phiên bản `0.42.0`) — lên các thư mục MCP và AI công khai trong khi bảo vệ tuyệt đối **kiến trúc Closed Core kết nối gateway trực tiếp**.

> **Tuyên bố miễn trừ trách nhiệm:** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

---

## Nguyên tắc kiến trúc & bảo mật (Bắt buộc)

1. **Chỉ trỏ trực tiếp tới Gateway (`https://api.dos.ai/mcp/law`):** Mọi mục liệt kê trên thư mục phải trỏ client trực tiếp về `https://api.dos.ai/mcp/law` (hoặc cầu nối `stdio` chính thức `@dos.ai/law` `dos-law-check mcp-proxy` kết nối thẳng tới `https://api.dos.ai/mcp/law`).
2. **TUYỆT ĐỐI KHÔNG bật proxy gateway bên thứ ba:** **Không bao giờ** bật các tính năng "bảo vệ" ("Set up protection"), "managed proxy", "hosted wrapper" hay gateway trung gian của bên thứ ba đặt trước `https://api.dos.ai/mcp/law` (ví dụ: tùy chọn **"Set up protection"** trên MCPRush). Việc đặt proxy bên thứ ba trước `api.dos.ai` sẽ:
   - Làm lộ API key `dos_sk_...` và token OAuth 2.1 `DOS.Me` của người dùng qua máy chủ trung gian không thuộc kiểm soát của DOS.
   - Phá vỡ chuẩn RFC 9728 Protected Resource Metadata (`/.well-known/oauth-protected-resource/mcp/law`) và cơ chế ràng buộc đích tài nguyên RFC 8707 (Resource Indicators).
   - Vi phạm ranh giới kiến trúc Closed Core, phá vỡ khả năng kiểm soát giới hạn tốc độ (rate limit) và nhật ký kiểm toán trực tiếp tại biên `api.dos.ai`.
3. **Không rò rỉ khóa bí mật:** Không bao giờ ghi cứng API key `dos_sk_...` thật trong tệp manifest, tài liệu hoặc biểu mẫu đăng ký thư mục. Luôn dùng biến môi trường `DOS_API_KEY` hoặc đăng nhập 1-click OAuth 2.1 `DOS.Me` (`law:read`, `law:risk:read`, `law:watch:write`).
4. **Cô lập tenant hoàn toàn ở phía server:** Danh tính tenant đã xác thực được ánh xạ chặt chẽ ở phía server trên `api.dos.ai` và không bao giờ lộ ra dưới dạng tham số công cụ phía client.
5. **Đồng bộ phiên bản:** Giữ phiên bản trên mọi manifest thư mục đồng nhất với [`server.json`](../../server.json) và cả 7 SDK (`0.42.0`; chỉ tăng phiên bản đồng loạt trong đợt phát hành chính thức).

---

## Bảng trạng thái các thư mục phân phối

| Thư mục | Định danh / Tệp cấu hình | Trạng thái | Cơ chế xác minh & sở hữu |
|---|---|---|---|
| **Official MCP Registry** | `ai.dos/law` · [`server.json`](../../server.json) | **ĐANG HOẠT ĐỘNG (LIVE)** | Repo GitHub `DOS/Luat` + gói npm `@dos.ai/law` (`mcpName: "ai.dos/law"`) |
| **Smithery** | [`smithery.yaml`](../../smithery.yaml) | Sẵn sàng lập chỉ mục | Tệp gốc `smithery.yaml` (`startCommand` cầu nối stdio + ghi chú Remote HTTP) |
| **Glama** | [`glama.json`](../../glama.json) | Sẵn sàng xác nhận sở hữu | Tệp gốc `glama.json` (`"maintainers": ["JOY"]`) |
| **MCPRush** | Yêu cầu `CLM-3746` | Xác nhận & cập nhật | Chỉ liệt kê thông tin — **KHÔNG BAO GIỜ bật proxy "Set up protection"** |
| **PulseMCP** | [`pulsemcp-listing.json`](./pulsemcp-listing.json) | Sẵn sàng gửi đăng ký | Siêu dữ liệu có cấu trúc đồng bộ với `server.json` & `mcp/tools.json` |
| **Awesome MCP** | [`awesome-mcp-entry.md`](./awesome-mcp-entry.md) | Sẵn sàng mở PR | Đoạn Markdown dán trực tiếp (16 công cụ, 29 tuyến REST, `Apache-2.0`) |

---

## Hướng dẫn xác minh quyền sở hữu & đăng ký từng thư mục

### 1. Official MCP Registry (`ai.dos/law` — LIVE)

- **Nguồn chuẩn duy nhất:** Tệp gốc [`server.json`](../../server.json) (`$schema`: `2025-12-11/server.schema.json`) và trường `mcpName: "ai.dos/law"` trong `sdks/typescript/package.json`.
- **Thông tin công bố:**
  - Remote MCP Streamable HTTP trực tiếp: `https://api.dos.ai/mcp/law` (`MCP-Protocol-Version: 2025-03-26`).
  - Cầu nối `stdio` qua npm: `@dos.ai/law` (`0.42.0`, `dos-law-check mcp-proxy`).
- **Bảo trì:** Mỗi khi phát hành phiên bản mới cập nhật `server.json` và `@dos.ai/law`, cần đồng bộ lại `server.json` lên Official MCP Registry ngay sau khi xuất bản npm.

### 2. Smithery (`smithery.yaml`)

- **Tệp manifest:** Tệp gốc [`smithery.yaml`](../../smithery.yaml).
- **Cơ chế hoạt động:**
  - Khai báo `startCommand` (`type: stdio`) với `configSchema` yêu cầu `dosApiKey` (`DOS_API_KEY`) và tham số tùy chọn `endpoint` (mặc định `https://api.dos.ai/mcp/law`).
  - Hàm `commandFunction` khởi chạy `npx -y --package @dos.ai/law dos-law-check mcp-proxy`, truyền thêm `--endpoint` khi người dùng cấu hình.
  - Phần chú thích đầu tệp ghi rõ phương thức kết nối Remote MCP Streamable HTTP trực tiếp (`https://api.dos.ai/mcp/law`) và đăng nhập OAuth 2.1 `DOS.Me` cho các client hiện đại.
- **Các bước gửi & xác minh:**
  1. Đảm bảo `smithery.yaml` đã được merge vào nhánh `main` của `DOS/Luat`.
  2. Đăng nhập Smithery bằng tài khoản GitHub quản trị (`JOY`) và gửi kho lưu trữ `https://github.com/DOS/Luat`.
  3. Kiểm tra Smithery nhận diện đúng `smithery.yaml` và hiển thị trường `DOS.AI API Key` cùng `MCP Endpoint URL` (`https://api.dos.ai/mcp/law`).
  4. Nếu Smithery có tùy chọn khai báo máy chủ từ xa (remote), điền trực tiếp `https://api.dos.ai/mcp/law` và không bật lớp proxy trung gian.

### 3. Glama (`glama.json`)

- **Tệp manifest:** Tệp gốc [`glama.json`](../../glama.json):
  ```json
  {
    "$schema": "https://glama.ai/mcp/schemas/server.json",
    "maintainers": ["JOY"]
  }
  ```
- **Các bước xác nhận quyền sở hữu:**
  1. Đảm bảo `glama.json` đã được merge vào nhánh `main` của `DOS/Luat`.
  2. Mở trang máy chủ `DOS/Luat` trên Glama (hoặc gửi mới `https://github.com/DOS/Luat` nếu chưa được lập chỉ mục).
  3. Đăng nhập Glama bằng tài khoản GitHub `JOY` và chọn **Claim Server** — Glama sẽ tự động đối chiếu danh sách `maintainers` trong `glama.json`.
  4. Kiểm tra trang hiển thị trỏ đúng về `https://luat.app/api-mcp` và `https://api.dos.ai/mcp/law`.

### 4. MCPRush (`CLM-3746`)

> **CẢNH BÁO BẢO MẬT QUAN TRỌNG:** Trên MCPRush, **TUYỆT ĐỐI KHÔNG** bật **"Set up protection"** hoặc bất kỳ tùy chọn gateway/proxy bên thứ ba nào đặt trước `https://api.dos.ai/mcp/law`.
>
> Lớp proxy bảo vệ của MCPRush sẽ chuyển tiếp lưu lượng client cùng thông tin xác thực (Bearer key / OAuth token) qua máy chủ trung gian bên ngoài. Hệ thống `api.dos.ai` đã tự bảo vệ trực tiếp bằng TLS, OAuth 2.1 `DOS.Me` (PKCE `S256`), phân quyền key `dos_sk_...`, giới hạn tốc độ và cô lập tenant phía server. Luôn giữ MCPRush ở chế độ **chỉ liệt kê thư mục**, trỏ thẳng tới `https://api.dos.ai/mcp/law`.

- **Các bước xác nhận sở hữu (`CLM-3746`):**
  1. Đăng nhập MCPRush bằng tài khoản quản trị được ủy quyền (`JOY`) và mở yêu cầu **`CLM-3746`** cho `DOS/Luat` (`ai.dos/law`).
  2. Hoàn tất bước xác minh quyền sở hữu kho lưu trữ (`DOS/Luat`).
  3. Cập nhật thông tin niêm yết theo [`pulsemcp-listing.json`](./pulsemcp-listing.json):
     - URL Remote MCP: `https://api.dos.ai/mcp/law`
     - Trang chủ: `https://luat.app/api-mcp`
     - Kho mã nguồn: `https://github.com/DOS/Luat`
     - Giấy phép: `Apache-2.0`
  4. **Bỏ qua / từ chối rõ ràng** mọi bước "Set up protection", "Enable gateway" hay "Proxy endpoint". Xác nhận URL kết nối công khai vẫn giữ nguyên là `https://api.dos.ai/mcp/law`.

### 5. PulseMCP (`pulsemcp-listing.json`)

- **Tệp siêu dữ liệu:** [`pulsemcp-listing.json`](./pulsemcp-listing.json) (đồng bộ hoàn toàn với [`server.json`](../../server.json) và đủ 16 công cụ trong [`mcp/tools.json`](../../mcp/tools.json)).
- **Các bước đăng ký:**
  1. Mở biểu mẫu gửi máy chủ trên PulseMCP, nhập `https://github.com/DOS/Luat` và `https://luat.app/api-mcp`.
  2. Sao chép mô tả ngắn, mô tả chi tiết, thông số kết nối (`https://api.dos.ai/mcp/law` + cầu nối `stdio` `@dos.ai/law`) và danh mục 16 công cụ từ [`pulsemcp-listing.json`](./pulsemcp-listing.json).
  3. Xác nhận trang niêm yết hiển thị đúng giấy phép `Apache-2.0`, giao thức `MCP 2025-03-26` và endpoint trực tiếp `https://api.dos.ai/mcp/law`.

### 6. Awesome MCP (`awesome-mcp-entry.md`)

- **Mẫu dán sẵn:** [`awesome-mcp-entry.md`](./awesome-mcp-entry.md).
- **Các bước gửi PR:**
  1. Fork kho danh sách cộng đồng mục tiêu (ví dụ: `punkpeye/awesome-mcp-servers`, `wong2/awesome-mcp-servers`, `appcypher/awesome-mcp-servers`).
  2. Chèn mục một dòng từ [`awesome-mcp-entry.md`](./awesome-mcp-entry.md) theo thứ tự bảng chữ cái trong chuyên mục Legal / Research / Knowledge.
  3. Mở PR gọn gàng dẫn chiếu `https://github.com/DOS/Luat`, `https://luat.app/api-mcp` và mã Official MCP Registry `ai.dos/law`.

---

## Danh sách kiểm tra trước khi gửi thư mục

Trước khi gửi mới hoặc cập nhật bất kỳ thư mục nào, chạy bộ kiểm tra cục bộ:

```bash
node scripts/validate-specs.mjs
node scripts/validate-package-manifests.mjs
node --test tests/*.test.mjs
```

Xác nhận:
- `glama.json` và `connectors/directories/pulsemcp-listing.json` là JSON hợp lệ.
- `smithery.yaml` là YAML hợp lệ và hàm `commandFunction` thực thi sạch.
- Đủ 16 tên công cụ trong `pulsemcp-listing.json` khớp 1:1 với `mcp/tools.json`.
- Không có bất kỳ API key `dos_sk_` thật hay URL proxy bên thứ ba nào xuất hiện trong các tệp.
