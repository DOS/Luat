# Mẫu Sandbox Khởi chạy Nhanh DOS Law

[English](./README.md) | [Tiếng Việt](./README.vi.md)

Bốn mẫu Node.js 22+ ESM độc lập, không phụ thuộc thư viện bên thứ ba, sẵn sàng mở bằng 1 cú nhấp trên **StackBlitz WebContainers** và **CodeSandbox**, hoặc chạy offline qua máy chủ giả lập loopback.

## Danh sách Mẫu

| # | Mẫu | Nội dung minh họa | StackBlitz | CodeSandbox |
| --- | --- | --- | --- | --- |
| 01 | [`legal-search-ts`](./legal-search-ts/index.mjs) | Tìm kiếm pháp luật Việt Nam (trích dẫn `EvidencePack`), kiểm tra tham số `q` của `GET /catalog` (`1..160` ký tự sau trim trước HTTP) và cảnh báo `degraded` (`Cache-Control: no-store`) | [Mở trên StackBlitz](https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/legal-search-ts) | [Mở trên CodeSandbox](https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/legal-search-ts/index.mjs) |
| 02 | [`webhook-verifier-ts`](./webhook-verifier-ts/index.mjs) | Ký & xác thực webhook Legal Watch bằng HMAC-SHA256 (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature: v1=...`) kèm bộ chống phát lại TTL giới hạn bộ nhớ | [Mở trên StackBlitz](https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/webhook-verifier-ts) | [Mở trên CodeSandbox](https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/webhook-verifier-ts/index.mjs) |
| 03 | [`mcp-agent-inspector`](./mcp-agent-inspector/index.mjs) | Trình kiểm tra `MCP 2025-03-26` Streamable HTTP (`initialize`, liệt kê đủ 22 công cụ `tools/list` gồm `search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure` và chạy 10 lệnh `tools/call` chỉ đọc an toàn — không bao giờ gọi `subscribe_changes`) | [Mở trên StackBlitz](https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/mcp-agent-inspector) | [Mở trên CodeSandbox](https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/mcp-agent-inspector/index.mjs) |
| 04 | [`templates-and-vbhn`](./templates-and-vbhn/index.mjs) | Biểu mẫu hợp đồng tuyển chọn (kiểm tra URL xuất `.docx`), trình kiểm tra Canonical ELI/AKN URI và phân biệt VBHN (`isConsolidatedLegalDocRef`) giữa văn bản hợp nhất tham khảo và văn bản gốc có hiệu lực | [Mở trên StackBlitz](https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/templates-and-vbhn) | [Mở trên CodeSandbox](https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/templates-and-vbhn/index.mjs) |

## Chạy Trực tiếp Offline (Không cần cài đặt)

Mỗi mẫu mặc định chạy chế độ `--mock` (`npm start`), tự khởi tạo máy chủ giả lập trên `127.0.0.1:0` và đóng sạch trong khối `finally`:

```bash
node examples/sandbox-templates/legal-search-ts/index.mjs --mock
node examples/sandbox-templates/webhook-verifier-ts/index.mjs --mock
node examples/sandbox-templates/mcp-agent-inspector/index.mjs --mock
node examples/sandbox-templates/templates-and-vbhn/index.mjs --mock
```

## Chạy với DOS Law API / MCP Thực tế

Thiết lập API key (hoặc webhook secret đối với `webhook-verifier-ts`) trong biến môi trường và chạy không kèm `--mock`:

```bash
# Các mẫu REST API (mặc định https://api.dos.ai/v1/law)
DOS_API_KEY="<api-key-cua-ban>" node examples/sandbox-templates/legal-search-ts/index.mjs

# Trình kiểm tra MCP Streamable HTTP (mặc định https://api.dos.ai/mcp/law)
DOS_API_KEY="<api-key-cua-ban>" node examples/sandbox-templates/mcp-agent-inspector/index.mjs

# Tự kiểm tra xác thực Webhook
DOS_WEBHOOK_SECRET="<webhook-secret-cua-ban>" node examples/sandbox-templates/webhook-verifier-ts/index.mjs
```

## Cam kết Bảo mật & Vệ sinh Mã nguồn

- **Không phụ thuộc thư viện bên thứ ba:** Mỗi mẫu chỉ khai báo `@dos.ai/law` (`^0.56.0`) trong `package.json` và tự động fallback sang Node.js 22+ stdlib khi chạy offline không có `node_modules/`.
- **Kiểm tra URL nghiêm ngặt:** Mọi URL `http://` không phải loopback hoặc chứa thông tin đăng nhập trong `DOS_LAW_BASE_URL` / `DOS_LAW_MCP_URL` đều bị từ chối trước khi gửi request mạng.
- **Ẩn bí mật tự động:** API key, Bearer token và webhook secret luôn được che trước khi xuất ra stdout/stderr.
- **An toàn MCP chỉ đọc:** `mcp-agent-inspector` chỉ chạy 10 công cụ chỉ đọc (gồm tìm kiếm luật, xác minh trích dẫn, hiệu lực, tác động quy định, án lệ, biểu mẫu, tra cứu biểu thuế HS và thủ tục hành chính TTHC) và tuyệt đối từ chối gọi công cụ thay đổi trạng thái `subscribe_changes`.

## Tuyên bố Miễn trừ Tư vấn Chuyên môn

> **Lưu ý:** Các mẫu sandbox và dữ liệu giả lập/trực tuyến chỉ phục vụ kiểm thử tích hợp và tham khảo thông tin — **không** phải tư vấn pháp lý, hải quan, thuế hay tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật gốc, biểu thuế hiện hành và thủ tục hành chính trên Cổng DVCQG với cơ quan có thẩm quyền hoặc luật sư hành nghề trước khi áp dụng.

## Chạy Bộ Kiểm thử Đầu-Cuối (E2E)

```bash
node --test examples/sandbox-templates/tests/sandboxes.test.mjs
```
