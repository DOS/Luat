# DOS.AI Pháp luật Việt Nam & Án lệ — Tiện ích trình duyệt Chrome & Edge

> Tiện ích trình duyệt **Manifest V3 không phụ thuộc thư viện bên thứ ba (zero-dependency)** cho **Google Chrome** và **Microsoft Edge**, hỗ trợ tra cứu và xác minh trích dẫn pháp luật Việt Nam, kiểm tra hiệu lực tại thời điểm cụ thể, tra cứu **Án lệ TANDTC**, biểu mẫu chính thức `.gov.vn` và kiểm tra rủi ro mã số thuế (**MST**) / hóa đơn điện tử thông qua DOS Legal Public API v1 (`https://api.dos.ai/v1/law`).

English guide: [README.md](./README.md) · Bộ hồ sơ phát hành lên Store: [CHROMEWEBSTORE.md](./CHROMEWEBSTORE.md)

## Tính năng chính

- **Tra cứu nhanh bằng chuột phải (Context Menu -> Side Panel)**: Bôi đen điều luật, số hiệu văn bản, đoạn trích dẫn hoặc mã số thuế trên bất kỳ trang web nào và nhấp chuột phải để mở bảng bên (Side Panel) DOS.AI:
  - **Xác minh trích dẫn & hiệu lực pháp luật Việt Nam** (`POST /v1/law/search`, `POST /v1/law/effectiveness`, `POST /v1/law/citations/verify`): Kiểm tra hiệu lực theo thời điểm (`effective`, `amended`, `expired`, `not_yet_effective`), tách biệt rõ văn bản quy phạm đang thi hành với **Văn bản hợp nhất (VBHN)** (`consolidated_source_doc_*`) và xử lý đóng an toàn (`fail-closed`) khi `insufficient_evidence`.
  - **Án lệ TANDTC** (`GET /v1/law/case-law`, `GET /v1/law/case-law/{slug}`): Tra cứu và xem chi tiết án lệ chính thức của Tòa án nhân dân tối cao kèm liên kết nguồn xác thực `https://anle.toaan.gov.vn/`.
  - **Biểu mẫu chính thức `.gov.vn`** (`GET /v1/law/templates`, `GET /v1/law/templates/{slug}`): Tìm kiếm và xem biểu mẫu hành chính, pháp lý từ nguồn cơ quan nhà nước chính thức.
  - **Kiểm tra rủi ro MST & nhà cung cấp hóa đơn điện tử** (`POST /v1/law/business/risk-check`, `POST /v1/law/business/invoice-vendor-risk`): Sàng lọc mã số thuế doanh nghiệp và rủi ro hóa đơn với cổng kiểm soát đóng an toàn (**`HOLD`** / **`REFUSE`**).
- **Bảng bên (Side Panel) tiện lợi**: Nhấp biểu tượng DOS.AI trên thanh công cụ để mở bảng tra cứu ngay cạnh hợp đồng, cổng thông tin hoặc email đang xem mà không cần chuyển tab.
- **Trang tùy chọn (Options) riêng biệt**: Nhập khóa API DOS.AI và chuyển đổi linh hoạt giữa môi trường Production (`https://api.dos.ai`) và Beta (`https://beta-api.dos.ai`).

## Hướng dẫn cài đặt (Load unpacked)

### 1. Lấy khóa API DOS.AI

Tạo hoặc sao chép khóa API (`dos_sk_...`) tại [https://luat.app/api-mcp](https://luat.app/api-mcp).

### 2. Cài đặt trên Google Chrome

1. Mở địa chỉ `chrome://extensions` trên Google Chrome.
2. Bật chế độ **Developer mode** (Chế độ dành cho nhà phát triển) ở góc trên bên phải.
3. Nhấn **Load unpacked** (Tải tiện ích đã giải nén).
4. Chọn thư mục `examples/browser-extension/` trong kho mã nguồn này.
5. Mở trang **Options** của tiện ích (nhấp chuột phải vào biểu tượng tiện ích -> **Options**), dán khóa API `dos_sk_...` và nhấn **Save**.

### 3. Cài đặt trên Microsoft Edge

1. Mở địa chỉ `edge://extensions` trên Microsoft Edge.
2. Bật chế độ **Developer mode** (Chế độ dành cho nhà phát triển) ở thanh bên trái.
3. Nhấn **Load unpacked** (Tải tiện ích đã giải nén).
4. Chọn thư mục `examples/browser-extension/` trong kho mã nguồn này.
5. Mở trang **Options** của tiện ích, dán khóa API `dos_sk_...` và nhấn **Save**.

## Bảo mật & Quyền riêng tư

- **Lưu khóa API cục bộ trên thiết bị**: Khóa API DOS.AI (`dos_sk_...`) chỉ được lưu trên máy của bạn trong `chrome.storage.local`. Khóa không bao giờ được đồng bộ lên đám mây, không lưu trong mã nguồn và không gửi cho bên thứ ba.
- **Không yêu cầu quyền `<all_urls>`**: Tiện ích **không** xin quyền `<all_urls>` và **không** tự động chèn mã theo dõi vào các trang web bạn truy cập. Kết nối mạng trong `host_permissions` được giới hạn chặt chẽ ở hai máy chủ:
  - `https://api.dos.ai/*`
  - `https://beta-api.dos.ai/*`
- **Chỉ gửi dữ liệu khi người dùng chủ động thao tác**: Đoạn văn bản bôi đen hoặc truy vấn nhập tay chỉ được gửi đến `https://api.dos.ai` (hoặc `https://beta-api.dos.ai` nếu bạn chọn) khi bạn chủ động chọn mục trong menu chuột phải hoặc gửi truy vấn trong bảng bên. Không theo dõi lịch sử duyệt web ngầm, không phân tích bên thứ ba, không quảng cáo.
- **Không phụ thuộc thư viện bên thứ ba**: Mã nguồn Manifest V3 thuần túy, không đóng gói `node_modules`.

## Kiểm thử ngoại tuyến & Đóng gói lên Store

Chạy bộ kiểm thử ngoại tuyến trên Node 22 từ thư mục `examples/browser-extension/`:

```bash
node --test test/*.test.mjs
```

Hoặc từ thư mục gốc của kho mã nguồn:

```bash
node --test examples/browser-extension/test/*.test.mjs
```

Kiểm tra trước danh sách tệp đóng gói (dry-run) cho Chrome Web Store / Microsoft Edge Add-ons:

```bash
node examples/browser-extension/scripts/package-extension.mjs --dry-run
```

Tạo thư mục gói sạch sẵn sàng nén ZIP để nộp lên Store (loại trừ nghiêm ngặt `.git/`, `node_modules/`, `.env`, `CHROMEWEBSTORE.md`, `test/`, `README.md`, `README.vi.md`, `package.json`, `scripts/`, `*.test.mjs` và `.DS_Store`):

```bash
node examples/browser-extension/scripts/package-extension.mjs --out dist/browser-extension --strict
```

Xem [CHROMEWEBSTORE.md](./CHROMEWEBSTORE.md) để lấy đầy đủ nội dung đăng tải lên Chrome Web Store và Microsoft Edge Add-ons, giải trình quyền bằng tiếng Anh dễ hiểu, khai báo quyền riêng tư và danh mục kiểm tra trước khi xuất bản.
