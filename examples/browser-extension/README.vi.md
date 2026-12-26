# DOS.AI Pháp luật Việt Nam & Án lệ — Tiện ích trình duyệt Chrome & Edge

> Tiện ích trình duyệt **Manifest V3 không phụ thuộc thư viện bên thứ ba (zero-dependency)** cho **Google Chrome** và **Microsoft Edge**, đạt đầy đủ **22 công cụ / 37 tác vụ REST v1** (`https://api.dos.ai/v1/law`), hỗ trợ tra cứu TTHC DVCQG chuẩn `#545` & 21 biểu thuế HS/FTA, cùng bộ quét tuân thủ ngoại tuyến/trực tuyến cho 4 ngành doanh nghiệp Việt Nam (Bất động sản, FinTech/AML, Y tế/Mỹ phẩm/TPBVSK và Thuế & Sàn TMĐT: `122/2025/QH15`, `248/2026/NĐ-CP`, `252/2026/NĐ-CP` từ `2026-07-01`; `117/2025/NĐ-CP` trước `2026-07-01`).

English guide: [README.md](./README.md) · Bộ hồ sơ phát hành lên Store: [CHROMEWEBSTORE.md](./CHROMEWEBSTORE.md)

## Tính năng chính

- **Tra cứu nhanh bằng chuột phải (Context Menu -> Side Panel)**: Bôi đen điều luật, số hiệu văn bản, đoạn trích dẫn, mã số thuế, mã TTHC DVCQG, mã HS 8 số hoặc đoạn văn bản hợp đồng/quảng cáo trên bất kỳ trang web nào và nhấp chuột phải để mở bảng bên (Side Panel) DOS.AI:
  - **Xác minh trích dẫn & hiệu lực pháp luật Việt Nam (37 tác vụ REST v1 / 22 công cụ MCP)** (`POST /v1/law/search`, `POST /v1/law/effectiveness`, `POST /v1/law/citations/verify`, `/article`, `/as-of`, `/compare`, `/related`, `/recent-changes`, `/catalog`, `/wiki/topics`, `/compliance/obligations`, `/compliance/impact`, `/watch/subscriptions`, `/annotations`, `/entitlements`, `/risk/watchlist`, `/risk/corrections`): Kiểm tra hiệu lực theo thời điểm (`effective`, `amended`, `expired`, `not_yet_effective`), tách biệt rõ văn bản quy phạm đang thi hành với **Văn bản hợp nhất (VBHN)** và xử lý đóng an toàn (`fail-closed`).
  - **Án lệ TANDTC** (`GET /v1/law/case-law`, `GET /v1/law/case-law/{slug}`): Tra cứu và xem chi tiết án lệ chính thức của Tòa án nhân dân tối cao kèm liên kết nguồn xác thực `https://anle.toaan.gov.vn/`.
  - **Biểu mẫu chính thức `.gov.vn` & Hợp đồng mẫu `.docx`** (`GET /v1/law/templates`, `GET /v1/law/templates/{id}`, `GET /v1/law/templates/{id}/docx`): Tìm kiếm biểu mẫu hành chính chính thức và tải hợp đồng song ngữ chuẩn.
  - **Kiểm tra rủi ro MST & nhà cung cấp hóa đơn điện tử** (`POST /v1/law/risk/lookup`, `POST /v1/law/risk/invoice-check`): Sàng lọc mã số thuế doanh nghiệp và rủi ro hóa đơn với cổng kiểm soát đóng an toàn (**`HOLD`** / **`REFUSE`**).
  - **Tra cứu TTHC DVCQG chuẩn `#545` & 21 biểu thuế Mã HS/FTA** (`GET /v1/law/procedures/{code}`, `GET /v1/law/hs-codes/{code}`, `POST /v1/law/hs-codes/calculate`): Tra nhanh `2.002043` (Đăng ký thành lập công ty cổ phần — cảnh báo sai lệch NĐ `01/2021/NĐ-CP` -> `168/2025/NĐ-CP`), `1.001193` (Đăng ký khai sinh), `1.004602` (Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế) và đầy đủ 21 biểu thuế HS/FTA.
  - **Bộ quét tuân thủ 4 ngành doanh nghiệp Việt Nam**:
    - **Bất động sản (`31/2024/QH15`, `27/2023/QH15`, `29/2023/QH15`)**: Cảnh báo văn bản hết hiệu lực `45/2013` / `65/2014` / `66/2014`, trần đặt cọc `>5%`, lần đầu `>30%`, trước bàn giao `>70%` nội địa / `>50%` FDI, trước Sổ hồng `>95%`, cấm tiền mặt Điều 48.
    - **FinTech & AML (`14/2022/QH15`, `11/2023/QĐ-TTg`, `52/2024/NĐ-CP`, `2345/QĐ-NHNN`, `27/2025/TT-NHNN`, `48/2024/QH15`)**: Cảnh báo NĐ `101/2012/NĐ-CP` hết hiệu lực, ngưỡng báo cáo AML `400 triệu VND` / EFT nội địa `500 triệu VND`, sinh trắc học NHNN `>10 triệu/gd` & `>20 triệu/ngày`, ngưỡng VAT không dùng tiền mặt `5 triệu VND`.
    - **Y tế, Mỹ phẩm & Thực phẩm bảo vệ sức khỏe (`06/2011/TT-BYT`, `15/2018/NĐ-CP`, `98/2021/NĐ-CP`, `16/2012/QH13`)**: Phát hiện từ ngữ quảng cáo chữa bệnh/điều trị bị cấm và cảnh báo thiếu khuyến cáo bắt buộc Điều 27 NĐ `15/2018/NĐ-CP`.
    - **Thuế & Sàn TMĐT (mốc chuyển đổi `2026-07-01` — `122/2025/QH15`, `248/2026/NĐ-CP`, `252/2026/NĐ-CP`, `108/2025/QH15`)**: Từ `2026-07-01`, cảnh báo `117/2025/NĐ-CP`, `126/2020/NĐ-CP`, `91/2022/NĐ-CP` đã được thay thế bởi Nghị định `252/2026/NĐ-CP` (Điều 74(3), hướng dẫn Luật `108/2025/QH15`; lưu ý Điều 44(1) khấu trừ trên sàn có chức năng thanh toán, Điều 44(2)(b) áp dụng mức cao nhất với giao dịch chưa phân loại và Điều 24(2) hạn tạm nộp TNDN quý ngày cuối tháng `07-31`/`10-31`/`01-31`) và cảnh báo `52/2013/NĐ-CP`, `85/2021/NĐ-CP` hết hiệu lực theo Luật TMĐT `122/2025/QH15` + Nghị định `248/2026/NĐ-CP` (trừ chuyển tiếp Điều 53 đến `2027-06-30` cho sàn đã xác nhận/đăng ký trước `2026-07-01`). Trước `2026-07-01`, giữ nguyên hiệu lực `117/2025`, `126/2020`, `91/2022`, `52/2013`, `85/2021` cùng biểu khấu trừ GTGT + TNCN (`goods` 1% + 0,5%/1%, `services` 5% + 2%/5%, `transport_or_attached_services` 3% + 1,5%/2%) và hóa đơn điện tử `70/2025` / `254/2026`.
- **Tuyên bố miễn trừ trách nhiệm rõ ràng**: Mọi bảng kết quả hiển thị đầy đủ tuyên bố tiếng Việt và tiếng Anh: **Không phải tư vấn pháp lý, không phải tư vấn y tế và không phải tư vấn thuế**.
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
