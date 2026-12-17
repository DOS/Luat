# Microsoft Excel Office Scripts (`examples/excel-office-scripts/`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

Tra cứu văn bản, kiểm tra hiệu lực theo thời điểm và xác minh trích dẫn pháp luật Việt Nam hàng loạt ngay trong **Microsoft Excel trên web** và **Microsoft 365 Desktop** thông qua Office Scripts TypeScript (`.osts`) kết nối [`https://api.dos.ai/v1/law`](https://luat.app/api-mcp) — không cần máy chủ riêng, không cài thư viện ngoài, hỗ trợ truyền khóa bảo mật qua Power Automate.

---

## Tệp đi kèm & Các quy trình hỗ trợ

| Tệp / Quy trình | Endpoint | Chức năng |
|---|---|---|
| [`dos-law-excel.osts`](./dos-law-excel.osts) | `https://api.dos.ai/v1/law` | Mã Office Script chuẩn cho Excel Web / M365 Desktop gồm `main(workbook, apiKey, action, ...)`, `traCuuLuat`, `kiemTraHieuLuc`, `xacMinhTrichDan` và bộ chạy hàng loạt theo bảng. |
| [`dos-law-excel-core.mjs`](./dos-law-excel-core.mjs) | `https://api.dos.ai/v1/law` | Module Node.js không phụ thuộc ngoài, đồng bộ logic chuẩn hóa URI, kiểm tra ngày `YYYY-MM-DD`, ánh xạ trạng thái tiếng Việt và kiểm thử HTTP loopback (`node --test tests/excel-office-scripts-and-skills.test.mjs`). |

### Các chế độ (`action`) trong `dos-law-excel.osts`

| Giá trị `action` | Hàm | Endpoint gọi | Kết quả trả về |
|---|---|---|---|
| `batch_table` *(mặc định)* | `runActiveTableBatch` | `/effectiveness` (+ fallback `/citations/verify`), `/citations/verify`, hoặc `/search` từng dòng | Tự động ghi 5 cột kết quả tiếng Việt vào bảng đang mở (`Canonical URI`, `Trạng thái hiệu lực`, `Khoảng hiệu lực (valid_range)`, `Nguồn chính thức (official_url)`, `Ghi chú / Cảnh báo`). |
| `tra_cuu` | `traCuuLuat` | `POST /v1/law/search` | Tìm kiếm kết hợp theo `domains`, `limit` (`1..50`) và `as_of_date` (`YYYY-MM-DD`). |
| `kiem_tra_hieu_luc` | `kiemTraHieuLuc` | `POST /v1/law/effectiveness` (tự gọi `POST /v1/law/citations/verify` trước nếu chưa nhập Canonical URI) | Trả về trạng thái hiệu lực theo ngày (`Còn hiệu lực`, `Sửa đổi một phần`, `Hết hiệu lực`, `Chưa có hiệu lực`), `valid_range` và các văn bản tác động. |
| `xac_minh_trich_dan` | `xacMinhTrichDan` | `POST /v1/law/citations/verify` | Kiểm chứng chống bịa đặt: kết luận hỗ trợ, tồn tại, hiệu lực tại ngày tra cứu, Canonical URI và `official_url`. |

---

## Hướng dẫn cài đặt cho người không biết lập trình (5 phút)

### Cách 1 — Chạy trực tiếp trên Excel trên web / M365 Desktop

1. **Lấy API key:** Đăng nhập [`https://app.dos.ai`](https://app.dos.ai) (xem thêm [Luat.app API & MCP](https://luat.app/api-mcp)) và sao chép khóa `dos_sk_...` của bạn.
2. **Chuẩn bị bảng dữ liệu trong Excel:**
   - Nhập dòng tiêu đề ở Hàng 1 và nhấn `Ctrl+T` (`Cmd+T` trên Mac) để tạo Excel Table:
     - `Trích dẫn / URI` *(bắt buộc — vd: `vn/nd/2020/123-nd-cp/art-10` hoặc `Điều 10 Nghị định 123/2020/NĐ-CP`)*
     - `Chế độ` *(tùy chọn — `hieu_luc`, `xac_minh`, hoặc `tra_cuu`; mặc định là `hieu_luc`)*
     - `Ngày tra cứu` *(tùy chọn — định dạng cột là **Text** theo chuẩn `YYYY-MM-DD`, vd: `2026-07-01`)*
3. **Tạo Office Script:**
   - Mở tệp Excel trên **Excel for the web** (hoặc Excel M365 Desktop).
   - Chọn tab **Tự động hóa (Automate) → Tập lệnh mới (New Script) → Create in Code Editor**.
   - Xóa code mẫu, dán toàn bộ nội dung [`dos-law-excel.osts`](./dos-law-excel.osts), đổi tên thành `DOS Law Check` và bấm **Lưu tập lệnh (Save script)**.
4. **Chạy với tham số `apiKey` lúc thực thi (không lưu cứng khóa):**
   - Bấm **Chạy (Run)** trong khung Code Editor.
   - Dán khóa `dos_sk_...` vào ô **`apiKey`**, giữ `action` là `batch_table`, có thể nhập `asOfDate` (vd: `2026-07-01`), rồi bấm **Run**.
   - *(Nguyên tắc bảo mật: tuyệt đối không dán khóa `dos_sk_...` vào mã nguồn `.osts` hay vào ô bảng tính!)*

### Cách 2 — Luồng Power Automate bảo mật API key (Khuyên dùng cho doanh nghiệp)

Giúp nhân sự kế toán / pháp chế / nhân sự bấm chạy kiểm tra hàng loạt mà không cần biết khóa `dos_sk_...`:

1. Lưu `DOS_API_KEY` trong **Environment Variable (Secret / Azure Key Vault)** của Power Automate.
2. Tạo Cloud Flow và thêm bước **Excel Online (Business) → Run script**, chọn script `DOS Law Check`.
3. Ở bước **Run script**, bấm `...` → **Settings** và bật **Secure Inputs** (và **Secure Outputs** nếu cần) để Power Automate ẩn hoàn toàn giá trị `apiKey` khỏi lịch sử chạy.
4. Truyền biến bí mật vào tham số **`apiKey`** và đặt `action` là `batch_table`.
5. Nhân sự chỉ cần bấm chạy Flow hoặc nút liên kết ngay trên file Excel.

---

## Kiểm tra định dạng ngày, giới hạn tần suất & xử lý lỗi

- **Chuẩn ngày `YYYY-MM-DD`:** Định dạng cột ngày thành **Văn bản (Text)** (vd `2026-07-01`) để Excel không tự đổi sang `DD/MM/YYYY`. Các giá trị sai (như `2026-02-30` hay `01/07/2026`) sẽ báo lỗi tiếng Việt ở đúng dòng đó mà không làm dừng các dòng khác.
- **`Lỗi 401 (UNAUTHORIZED)`:** Khóa `apiKey` sai hoặc đã thu hồi; kiểm tra lại tham số đầu vào / Power Automate Secure Input hoặc tạo khóa mới tại [`https://app.dos.ai`](https://app.dos.ai).
- **`Lỗi 402 (Payment Required)`:** Cần nâng cấp gói hoặc nạp thêm credit tại [`https://app.dos.ai/billing`](https://app.dos.ai/billing).
- **`Lỗi 429 (Rate Limit)`:** Bảng tính gọi quá nhiều dòng cùng lúc; chờ theo số giây gợi ý (`Retry-After`) rồi chạy lại nhóm nhỏ hơn.
- **Kiểm thử offline cho kỹ thuật viên:** Chạy `node --test tests/excel-office-scripts-and-skills.test.mjs` từ thư mục gốc repository.
