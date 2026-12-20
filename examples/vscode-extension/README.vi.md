# DOS.AI Pháp luật Việt Nam & Án lệ — Starter Extension cho VS Code

> Starter extension **không phụ thuộc thư viện bên thứ ba (zero-dependency)** cho VS Code / Cursor / Windsurf, hỗ trợ tra cứu văn bản quy phạm pháp luật Việt Nam, **Án lệ TANDTC**, xem trước hiệu lực khi rê chuột (Hover) lên Canonical ELI/AKN URI và kiểm tra chẩn đoán trích dẫn (Diagnostics) trong tài liệu Markdown/hợp đồng qua DOS Legal Public API v1 (`https://api.dos.ai/v1/law`).

English guide: [README.md](./README.md)

## Tính năng chính

- **4 lệnh trong Command Palette**:
  - `dosLaw.searchLaws` — Tra cứu pháp luật Việt Nam theo thời điểm (`POST /v1/law/search`), tách biệt văn bản quy phạm đang thi hành với **Văn bản hợp nhất (VBHN)** (`consolidated_source_doc_*`) và xử lý đóng an toàn (`fail-closed`) khi `insufficient_evidence`.
  - `dosLaw.searchPrecedents` — Tra cứu & xem chi tiết **Án lệ Tòa án nhân dân tối cao** (`GET /v1/law/case-law`, `GET /v1/law/case-law/{slug}`), kiểm tra nghiêm ngặt liên kết nguồn chính thức `https://anle.toaan.gov.vn/`.
  - `dosLaw.verifySelection` — Xác minh đoạn trích dẫn pháp lý đang chọn (`POST /v1/law/citations/verify`) và hiển thị gạch chân chẩn đoán ngay trong trình soạn thảo khi kết quả là `expired`, `contradicted`, `not_found`, `partially_supported` hoặc `insufficient_evidence`.
  - `dosLaw.checkEffectiveness` — Kiểm tra hiệu lực văn bản/điều khoản tại một ngày cụ thể (`POST /v1/law/effectiveness`).
- **Hover Canonical ELI/AKN URI**: Rê chuột vào bất kỳ URI dạng `vn/{doc_type}/{year}/{normalized_number}...` trong tệp Markdown hoặc văn bản thuần để xem cú pháp, lưu ý VBHN và trạng thái hiệu lực trực tiếp.
- **Chẩn đoán trích dẫn (Citation Diagnostics)**: Tự động báo lỗi cú pháp Canonical URI ngoại tuyến và cảnh báo điều khoản hết hiệu lực / đã sửa đổi / chưa có hiệu lực khi đã lưu API key.

## Bảo mật & Quản lý khóa API

- **Chỉ dùng SecretStorage**: Khóa API DOS.AI chỉ được lưu trong VS Code `SecretStorage` (`dosLaw.apiKey`) thông qua hộp nhập mật khẩu; tuyệt đối không lưu khóa ở dạng văn bản thuần trong `settings.json`.
- **Chống SSRF & cô lập workspace**: `dosLaw.baseUrl` có phạm vi ứng dụng (`"scope": "application"`), mặc định `https://api.dos.ai/v1/law`, bỏ qua mọi ghi đè từ `.vscode/settings.json` của workspace, chỉ chấp nhận máy chủ HTTPS chính thức (`api.dos.ai`, `beta-api.dos.ai`) hoặc loopback cục bộ (`127.0.0.1`, `localhost`, `[::1]`), chặn thông tin đăng nhập/query/hash trong URL và đặt `redirect: "error"`.
- **Tự động che bí mật**: Mọi thông báo lỗi, chẩn đoán và nhật ký Output Channel đều đi qua `redactSecrets()`.
- **Không cần `node_modules`**: Thuần ESM trên Node.js 20+ (`src/client.mjs`, `src/extension.mjs`), không có phụ thuộc runtime bên thứ ba.

## Cấu hình

| Thiết lập | Mặc định | Mô tả |
| --- | --- | --- |
| `dosLaw.baseUrl` | `https://api.dos.ai/v1/law` | URL gốc của DOS Legal Public API v1 (chỉ HTTPS hoặc loopback). |

## Chạy bộ kiểm thử ngoại tuyến (Offline)

```bash
node --test examples/vscode-extension/test/extension.test.mjs
```

Bộ kiểm thử sử dụng mock host VS Code gọn nhẹ cùng máy chủ HTTP loopback cục bộ (`127.0.0.1`), chạy 100% ngoại tuyến không cần kết nối mạng ngoài.
