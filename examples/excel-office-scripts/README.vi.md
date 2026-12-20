# Microsoft Excel Office Scripts (`examples/excel-office-scripts/`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

Tra cứu văn bản, kiểm tra hiệu lực theo thời điểm và xác minh trích dẫn pháp luật Việt Nam hàng loạt ngay trong **Microsoft Excel trên web** và **Microsoft 365 Desktop** thông qua Office Scripts TypeScript (`.osts`) kết nối [`https://api.dos.ai/v1/law`](https://luat.app/api-mcp) — không cần máy chủ riêng, không cài thư viện ngoài, hỗ trợ luồng Power Automate bảo mật khóa API.

---

## Tệp đi kèm & Các quy trình hỗ trợ

| Tệp / Quy trình | Endpoint | Chức năng |
|---|---|---|
| [`dos-law-excel.osts`](./dos-law-excel.osts) | `https://api.dos.ai/v1/law` | Mã Office Script chuẩn cho Excel Web / M365 Desktop gồm `main(workbook, apiKey, action, ...)`, `traCuuLuat`, `kiemTraHieuLuc`, `xacMinhTrichDan`, `runActiveTableBatch`, `writePreFetchedTableResults`, `lookupTemplatesBatch`, `lookupCuratedContractBatch`, `traCuuBieuMau` và `traCuuHopDongMau`. |
| [`dos-law-excel-core.mjs`](./dos-law-excel-core.mjs) | `https://api.dos.ai/v1/law` | Module Node.js không phụ thuộc ngoài, đồng bộ logic chuẩn hóa URI, kiểm tra ngày `YYYY-MM-DD`, ánh xạ trạng thái tiếng Việt, định dạng kết quả Power Automate và kiểm thử HTTP loopback (`node --test tests/excel-office-scripts-and-skills.test.mjs`). |

### Các chế độ (`action`) trong `dos-law-excel.osts`

| Giá trị `action` | Hàm | Endpoint gọi | Kết quả trả về |
|---|---|---|---|
| `batch_table` *(mặc định, chạy trong Excel)* | `runActiveTableBatch` | `/effectiveness` (+ fallback `/citations/verify`), `/citations/verify`, hoặc `/search` từng dòng | Tự động ghi 5 cột kết quả tiếng Việt vào bảng đang mở (`Canonical URI`, `Trạng thái hiệu lực`, `Khoảng hiệu lực (valid_range)`, `Nguồn chính thức (official_url)`, `Ghi chú / Cảnh báo`). |
| `tra_cuu` *(chạy trong Excel)* | `traCuuLuat` | `POST /v1/law/search` | Tìm kiếm kết hợp theo `domains`, `limit` (`1..50`) và `as_of_date` (`YYYY-MM-DD`). |
| `kiem_tra_hieu_luc` *(chạy trong Excel)* | `kiemTraHieuLuc` | `POST /v1/law/effectiveness` (tự gọi `POST /v1/law/citations/verify` trước nếu chưa nhập Canonical URI) | Trả về trạng thái hiệu lực theo ngày (`Còn hiệu lực`, `Sửa đổi một phần`, `Hết hiệu lực`, `Chưa có hiệu lực`), `valid_range` và các văn bản tác động. |
| `xac_minh_trich_dan` *(chạy trong Excel)* | `xacMinhTrichDan` | `POST /v1/law/citations/verify` | Kiểm chứng chống bịa đặt: kết luận hỗ trợ, tồn tại, hiệu lực tại ngày tra cứu, Canonical URI và `official_url`. *(Nếu nhập trực tiếp Canonical URI `vn/...`, hàm kiểm tra sự tồn tại & hiệu lực của URI và gắn nhãn `URI tồn tại`.)* |
| `write_pre_fetched` *(dùng trong Power Automate)* | `writePreFetchedTableResults` | Không gọi mạng *(nhận JSON từ bước HTTP của Power Automate)* | Ghi kết quả JSON từ bước **HTTP** của Power Automate vào 5 cột tiếng Việt trong Excel mà không cần gọi `fetch()` trong script. Mảng JSON phải khớp 1:1 số dòng và thứ tự bảng (dùng `{}` hoặc `null` cho dòng trống). |
| `templates_batch` *(chạy trong Excel)* | `lookupTemplatesBatch` | `GET /v1/law/templates` | Tra cứu hàng loạt biểu mẫu nhà nước (`.gov.vn`/`vbpl.vn`/`quochoi.vn`) và hợp đồng mẫu `.docx` theo từng dòng bảng (`source_type`: `all`, `curated_contract`, `procedure`, `appendix`), lọc chặt liên kết tải và chống tiêm công thức. |
| `curated_contract_batch` *(chạy trong Excel)* | `lookupCuratedContractBatch` | `GET /v1/law/templates/{id}` | Tra cứu hàng loạt chi tiết hợp đồng mẫu biên soạn (`curated:<slug>`, 9..128 ký tự), trả về tiêu đề, ngôn ngữ, biến cần điền, lưu ý tuân thủ và URL tải `.docx` gắn cứng `https://api.dos.ai`. |
| `tra_cuu_bieu_mau` *(chạy trong Excel)* | `traCuuBieuMau` | `GET /v1/law/templates` | Tra cứu nhanh biểu mẫu pháp lý cho 1 ô đang chọn hoặc tham số `inputText`. |
| `hop_dong_mau` *(chạy trong Excel)* | `traCuuHopDongMau` | `GET /v1/law/templates/{id}` | Tra cứu nhanh chi tiết và link tải `.docx` cho 1 mã `curated:<slug>`. |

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
   - Chọn một ô trong bảng Excel rồi bấm **Chạy (Run)** trong khung Code Editor.
   - Dán khóa `dos_sk_...` vào ô **`apiKey`**, giữ `action` là `batch_table`, có thể nhập `asOfDate` (vd: `2026-07-01`), rồi bấm **Run**.
   - *(Nguyên tắc bảo mật: tuyệt đối không dán khóa `dos_sk_...` vào mã nguồn `.osts` hay vào ô bảng tính!)*

### Cách 2 — Luồng Power Automate bảo mật API key (Khuyên dùng cho doanh nghiệp)

Theo tài liệu Microsoft (*External API call support in Office Scripts*), hàm `fetch()` chỉ chạy khi mở trực tiếp trong Excel Web / Desktop và bị chặn nếu chạy qua Power Automate **Run script**. Để chia sẻ bảng tính cho nhân sự mà không lộ khóa `dos_sk_...`, hãy để Power Automate gọi bước **HTTP** rồi truyền JSON vào script:

1. Lưu `DOS_API_KEY` trong **Environment Variable (Secret / Azure Key Vault)** của Power Automate.
2. Trong Cloud Flow, đọc các dòng bảng (**Excel Online (Business) → List rows present in a table**) và thêm bước **HTTP** gọi `https://api.dos.ai/v1/law/effectiveness` (hoặc `/citations/verify` / `/search`) với header `Authorization: Bearer <secret>`.
3. Ở bước **HTTP**, bấm `...` → **Settings** và bật **Secure Inputs** (và **Secure Outputs** nếu cần) để ẩn hoàn toàn `dos_sk_...` khỏi lịch sử chạy.
4. Gom mảng JSON trả về theo đúng thứ tự và đủ số dòng bảng 1:1 (chèn `{}` hoặc `null` cho dòng trống) rồi truyền vào **Excel Online (Business) → Run script** (`DOS Law Check`) với:
   - `apiKey`: để trống `""`
   - `action`: `write_pre_fetched`
   - `preFetchedJson`: chuỗi JSON mảng kết quả từ bước HTTP
5. Nhân sự chỉ cần chạy Flow mà không bao giờ thấy khóa API; script sẽ ghi các cột kết quả tiếng Việt mà không cần gọi `fetch()`. *(Lưu ý: nếu Flow chỉ gọi riêng `/effectiveness` mà chưa gộp thêm `official_url`/`doc_number` từ `/article` hoặc `/citations/verify`, cột `Nguồn chính thức (official_url)` sẽ để trống trừ khi JSON truyền vào có đính kèm các trường tùy chọn này.)*

---

## Kiểm tra định dạng ngày, giới hạn tần suất & xử lý lỗi

- **Chuẩn ngày `YYYY-MM-DD`:** Định dạng cột ngày thành **Văn bản (Text)** (vd `2026-07-01`) để Excel không tự đổi sang `DD/MM/YYYY`. Các giá trị sai (như `2026-02-30` hay `01/07/2026`) sẽ báo lỗi tiếng Việt ở đúng dòng đó mà không làm dừng các dòng khác.
- **Lỗi `fetch is not defined` trên Power Automate:** Không chạy `batch_table` trực tiếp trong Power Automate; hãy dùng **Cách 2** (bước **HTTP** bật **Secure Inputs** + `action: "write_pre_fetched"`).
- **`Lỗi 401 (UNAUTHORIZED)`:** Khóa `apiKey` sai hoặc đã thu hồi; kiểm tra lại tham số đầu vào / Power Automate **Secure Inputs** hoặc tạo khóa mới tại [`https://app.dos.ai`](https://app.dos.ai).
- **`Lỗi 402 (Payment Required)`:** Cần nâng cấp gói hoặc nạp thêm credit tại [`https://app.dos.ai/billing`](https://app.dos.ai/billing).
- **`Lỗi 429 (Rate Limit)`:** Bảng tính gọi quá nhiều dòng cùng lúc; chờ theo số giây gợi ý (`Retry-After`) rồi chạy lại nhóm nhỏ hơn.
- **Kiểm thử offline cho kỹ thuật viên:** Chạy `node --test tests/excel-office-scripts-and-skills.test.mjs` từ thư mục gốc repository.
