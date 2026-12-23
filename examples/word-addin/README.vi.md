# DOS.AI Pháp luật Việt Nam — Bộ khởi tạo Microsoft Word Add-in

> **Tiện ích Microsoft Word Office.js không phụ thuộc thư viện ngoài (zero-dependency)** dành cho Microsoft Word (Windows, macOS và Word trên Web), thiết kế riêng cho đội ngũ Pháp chế Doanh nghiệp (**Legal Lead** / **Head of Corporate Legal**) để xác minh trích dẫn pháp luật Việt Nam, phát hiện điều khoản hết hiệu lực hoặc **VBHN** (*Văn bản hợp nhất*), tra cứu thủ tục hành chính **DVCQG** và sàng lọc rủi ro **MST** đối tác ngay bên cạnh hợp đồng qua DOS Legal Public API v1 (`https://api.dos.ai/v1/law`).

English guide: [README.md](./README.md)

## Tính năng chính

- **Quét đoạn chọn hợp đồng (`Quét đoạn chọn`)**: Đọc trực tiếp đoạn hợp đồng đang bôi đen trong Word qua `Word.run` (hoặc dán thủ công ở chế độ xem trước độc lập) và tự động trích xuất:
  - **Trích dẫn văn bản QPPL & Văn bản hợp nhất (VBHN)** -> xác minh qua `POST /v1/law/citations/verify`, tách biệt rõ văn bản gốc đang có hiệu lực với **VBHN** (chỉ là tài liệu biên tập tham khảo).
  - **Canonical URI chuẩn ELI/AKN** (`vn/{doc_type}/{year}/{slug}`) -> kiểm tra hiệu lực tại thời điểm chỉ định qua `POST /v1/law/effectiveness` (phương thức chuẩn theo `docs/openapi-v1.yaml`).
  - **Mã số thuế đối tác (MST 10/13 số & CCCD 12 số)** -> sàng lọc qua `POST /v1/law/risk/lookup` (chỉ dùng `POST` JSON, không bao giờ đưa MST lên URL) với biểu ngữ chặn an toàn fail-closed **`HOLD`** và **`REFUSE`**.
  - **Mã thủ tục hành chính DVCQG** (VD: `1.000123`, `2.002043.H26`) -> tra cứu qua `GET /v1/law/procedures` và `GET /v1/law/procedures/{codeOrSlug}` kèm cảnh báo trôi căn cứ pháp lý (drift alert).
- **Playbook Pháp chế Doanh nghiệp & Gợi ý Redline song ngữ (thẻ `Playbook Redline` + `playbooks/vn-corporate-tech-game.json`)**: Chạy hoàn toàn offline, không phụ thuộc thư viện ngoài và dùng thuật toán khớp cụm từ tuyến tính an toàn chống ReDoS cho 7 nhóm điều khoản trọng yếu của doanh nghiệp Tech/Game/Fintech tại Việt Nam (**NDA**, **SaaS**, **Cấp phép xuyên biên giới & Game**, **Thuế nhà thầu FCT**, **Dữ liệu cá nhân PDPA — Luật 91/2025/QH15 & NĐ 356/2025/NĐ-CP**, **Sở hữu trí tuệ IP**, và **Luật áp dụng / Trần phạt 8% / Trọng tài**), tạo sẵn gợi ý sửa đổi (redline) song ngữ Việt-Anh và danh mục kiểm tra pháp chế.
- **Mẫu tích hợp Word (`src/word-adapter.js.example`)**: Cung cấp sẵn hàm `Word.run` để đọc vùng chọn, chèn nhận xét rà soát (`selection.insertComment`) đã che bí mật kèm tuyên bố miễn trừ trách nhiệm, và tô sáng điều khoản cần kiểm tra.
- **Giao diện Task Pane song ngữ VI/EN an toàn**: Không dùng `<script>` nội tuyến, không dùng `innerHTML`, có tiêu đề CSP nghiêm ngặt, hỗ trợ giao diện Sáng/Tối và luôn hiển thị tuyên bố miễn trừ trách nhiệm pháp lý/thuế.

## Mô hình Bảo mật & Quyền riêng tư

- **Không phụ thuộc gói bên thứ ba**: Thuần ES module (`src/core.mjs`, `src/api-client.mjs`, `taskpane/taskpane.js`), không đóng gói `node_modules`.
- **Chống SSRF & chặn chuyển hướng**: Chỉ cho phép gọi `https://api.dos.ai/v1/law` hoặc `https://beta-api.dos.ai/v1/law` (cùng loopback cục bộ `http://127.0.0.1` / `http://localhost` / `http://[::1]` cho kiểm thử offline), luôn đặt `redirect: "error"` và giới hạn thời gian chờ.
- **Lưu khóa API theo phiên**: Khóa `dos_sk_...` chỉ lưu cục bộ trong `sessionStorage` của phiên Word hiện tại, không đưa lên URL và luôn được che (`[REDACTED]`) trong mọi thông báo lỗi hoặc nhận xét Word.
- **Manifest Office giới hạn chặt (`manifest.xml`)**: Toàn bộ URL bắt buộc HTTPS, `<AppDomains>` khóa cứng vào `https://api.dos.ai` và `https://beta-api.dos.ai`, chỉ yêu cầu quyền `ReadWriteDocument`.

## Cài đặt thử (Sideload) trên Microsoft Word

1. Lấy khóa API DOS.AI (`dos_sk_...`) tại [https://luat.app/api-mcp](https://luat.app/api-mcp).
2. Lưu trữ thư mục `examples/word-addin/` qua HTTPS (khi phát triển cục bộ trên `https://localhost:3000`, cập nhật `<SourceLocation>`, `<bt:Url id="Taskpane.Url">` và URL biểu tượng trong `manifest.xml` sang địa chỉ HTTPS của bạn).
3. Nạp `manifest.xml` vào Word:
   - **Word trên Web**: Mở tài liệu -> **Home** -> **Add-ins** -> **More Add-ins** -> **Upload My Add-in** -> chọn `manifest.xml`.
   - **Word trên macOS**: Sao chép `manifest.xml` vào `~/Library/Containers/com.microsoft.Word/Data/Documents/wef/` rồi khởi động lại Word.
   - **Word trên Windows**: Thêm thư mục chứa `manifest.xml` vào **File -> Options -> Trust Center -> Trust Center Settings -> Trusted Add-in Catalogs**.
4. Nhấn nút **Kiểm tra Trích dẫn & MST** trên thanh **Home**, bấm biểu tượng bánh răng (`⚙`), dán khóa `dos_sk_...` và bấm **Lưu cài đặt**.

## Kiểm thử Offline (Node 22+)

Chạy toàn bộ bộ kiểm thử offline (unit test, máy chủ HTTP loopback, kiểm tra an toàn CSP/XSS và kiểm tra XML `manifest.xml`):

```bash
node --test examples/word-addin/test/*.test.mjs
```

Hoặc từ bên trong thư mục `examples/word-addin/`:

```bash
node --test test/*.test.mjs
```

## Tuyên bố miễn trừ trách nhiệm

> Thông tin trích dẫn pháp luật, trạng thái hiệu lực, thủ tục hành chính và sàng lọc rủi ro MST chỉ mang tính tham khảo tự động, **KHÔNG** phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Văn bản hợp nhất (**VBHN**) chỉ là tài liệu biên tập tham khảo, không thay thế văn bản quy phạm pháp luật gốc. Luôn đối chiếu văn bản gốc và tham vấn luật sư/chuyên gia có thẩm quyền trước khi ký kết hợp đồng.
