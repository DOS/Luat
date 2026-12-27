# Starter Tiện ích Microsoft Outlook & M365 Kiểm tra Tuân thủ Pháp lý Email (`examples/outlook-addin`)

**Tiếng Việt** · [English](./README.md)

Tiện ích **Microsoft Outlook & M365 Taskpane Add-in** không phụ thuộc thư viện bên thứ ba (`manifest.xml` + giao diện DOM thuần trong `public/`) kết hợp máy chủ **Node.js 20+ ESM BFF** bảo mật (`src/bff-server.mjs`) giúp đội ngũ Pháp chế, Kế toán và Mua hàng rà soát email hợp đồng & hóa đơn nhà cung cấp qua DOS Legal Core REST v1 (`https://api.dos.ai/v1/law`):

1. **Xác minh Trích dẫn Văn bản & Canonical ELI/AKN URI** (`POST /v1/law/citations/verify`, `POST /v1/law/effectiveness`) — xác minh văn bản đang có hiệu lực như `59/2020/QH14` (Luật Doanh nghiệp 2020), phát hiện nghị định hết hiệu lực theo `#545` (`01/2021/NĐ-CP` -> bị thay thế bởi `168/2025/NĐ-CP` từ `2025-07-01`; `123/2020/NĐ-CP` và `70/2025/NĐ-CP` -> bị thay thế bởi `254/2026/NĐ-CP` từ `2026-07-01`), và tách bạch cảnh báo **VBHN** (`Văn bản hợp nhất` như `01/VBHN-BTC` chỉ mang tính tham khảo biên tập).
2. **Thủ tục Hành chính DVCQG (TTHC) & Cảnh báo Trôi Căn cứ** (`GET /v1/law/procedures/{code}`) — đối chiếu mã thủ tục trên `https://dichvucong.gov.vn/` (`1.001193`, `1.004602`, `2.002043`) và cảnh báo căn cứ pháp lý đã hết hiệu lực.
3. **Mã HS Việt Nam & 21 Biểu thuế FTA** (`GET /v1/law/hs-codes/{code}`) — trích xuất mã HS (`8517.13.00`, `0901.21.10`, `3304.99.30`) cùng hiệp định FTA (`EVFTA`, `ATIGA`, `CPTPP`, `AKFTA`,...) kèm nhắc nhở bắt buộc nộp chứng từ xuất xứ (`C/O`).
4. **Sàng lọc MST Nhà cung cấp & Ngưỡng Hóa đơn `5.000.000 VNĐ` theo Luật `48/2024/QH15`** (`POST /v1/law/risk/lookup`, `POST /v1/law/risk/invoice-check`) — kiểm tra MST 10 số, 10-3 chi nhánh, CCCD 12 số HKD qua POST JSON bảo mật (không bao giờ đặt MST trên URL) và đánh giá fail-closed `HOLD` / `WARN` / `ALLOW` cho quy định chứng từ thanh toán không dùng tiền mặt từ `5.000.000 VNĐ` (hiệu lực `2025-07-01`).

> **Lưu ý miễn trừ trách nhiệm:** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.
>
> Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.

## Kiến trúc Bảo mật (Quyền tối thiểu `ReadItem` + Không khóa API phía trình duyệt)

- **Quyền tối thiểu:** `manifest.xml` chỉ khai báo `<Permissions>ReadItem</Permissions>` (chỉ đọc email đang mở, tuyệt đối KHÔNG xin `ReadWriteMailbox`).
- **Không khóa API phía trình duyệt:** `DOS_API_KEY` chỉ nằm trên máy chủ BFF (`src/bff-server.mjs`). Cả trình duyệt (`public/taskpane.js`) lẫn BFF đều chặn mọi chuỗi `dos_sk_` ngay trước khi gọi API upstream (trả HTTP `400 CLIENT_API_KEY_FORBIDDEN` với `Cache-Control: no-store`).
- **Chống XSS & Tương thích Safari <16.4:** 100% DOM thuần (`createElement` + `textContent`), không dùng `innerHTML`/`outerHTML`/`document.write`/`eval`, không dùng regex lookbehind, kèm header CSP nghiêm ngặt.
- **Bảo vệ BFF:** Danh sách nguồn CORS HTTPS tường minh (cấm wildcard `*`), giới hạn dung lượng thân POST (`413`), khóa SSRF tới đúng `https://api.dos.ai/v1/law` với `redirect: "manual"` và ẩn toàn bộ bí mật trong log/lỗi.

## Khởi chạy Nhanh (Không cài npm package, Node.js >= 20)

### 1. Chế độ Offline (Dữ liệu mẫu xác định, không cần mạng)

```bash
cd examples/outlook-addin
npm run start:offline
```

Mở `http://127.0.0.1:3443/taskpane.html` trên trình duyệt để trải nghiệm ngay với bộ chuyển **Email mẫu** (`HOLD`, `WARN`, `ALLOW`).

### 2. Chế độ Live kết nối `https://api.dos.ai/v1/law`

```bash
cd examples/outlook-addin
cp .env.example .env
# Chỉnh sửa .env (BFF tự động nạp .env khi khởi chạy mà không ghi đè biến shell)
# Cấu hình DOS_API_KEY trên máy chủ BFF (không bao giờ đưa vào public/ hoặc manifest.xml)
npm start
```

### 3. Chạy bộ kiểm thử tự động

```bash
npm test
```

## Hướng dẫn Sideload vào Microsoft Outlook & M365

Microsoft Outlook yêu cầu taskpane chạy qua **HTTPS** (`https://localhost:3443` khi phát triển cục bộ bằng `BFF_TLS_CERT`/`BFF_TLS_KEY` hoặc reverse proxy, hoặc `https://outlook-bff.example.com` khi triển khai nội bộ).

### Outlook trên Web (OWA)
1. Khởi chạy BFF qua HTTPS và cập nhật tên miền HTTPS doanh nghiệp trong `manifest.xml` (nếu triển khai thực tế).
2. Mở **Outlook trên Web** (`https://outlook.office.com`) hoặc truy cập `https://aka.ms/olksideload`.
3. Chọn **My add-ins** -> **Custom Addins** -> **Add a custom add-in** -> **Add from file…**.
4. Tải tệp `examples/outlook-addin/manifest.xml` lên và xác nhận cài đặt.
5. Mở bất kỳ email nào và nhấn **Quét Pháp lý & MST** trên thanh công cụ đọc email (`MessageReadCommandSurface`).

### Outlook Windows / macOS & Triển khai Toàn doanh nghiệp M365
- **Outlook mới (Windows / macOS):** Tiện ích sideload qua `https://aka.ms/olksideload` sẽ tự đồng bộ về ứng dụng desktop.
- **Triển khai qua M365 Admin Center:** Vào **Microsoft 365 Admin Center** -> **Settings** -> **Integrated apps** -> **Upload custom apps**, tải `manifest.xml` (đã thay `https://localhost:3443` bằng tên miền HTTPS BFF nội bộ, **bắt buộc** cấu hình `BFF_SESSION_TOKEN` hoặc proxy xác thực Entra ID khi mở ngoài loopback) và phân quyền cho nhóm Pháp chế, Kế toán, Mua hàng.

## Cổng Tra cứu Chính thức

- Tra cứu văn bản & API: `https://luat.app/` & `https://api.dos.ai/v1/law`
- Cổng Dịch vụ công Quốc gia (TTHC): `https://dichvucong.gov.vn/`
- Cổng Án lệ Tòa án Nhân dân Tối cao: `https://anle.toaan.gov.vn/`
- Cổng Tổng cục Thuế (GDT): `https://tracuunnt.gdt.gov.vn/` & `https://tracuuhoadon.gdt.gov.vn/`
