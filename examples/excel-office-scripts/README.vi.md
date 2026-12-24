# Microsoft Excel Office Scripts (`examples/excel-office-scripts/`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

Tra cứu văn bản, kiểm tra hiệu lực theo thời điểm, đối chiếu **thuế suất HS/FTA (21 biểu thuế)** và kiểm toán **Thủ tục hành chính DVCQG (TTHC) & biến động căn cứ pháp lý (drift)** hàng loạt ngay trong **Microsoft Excel trên web** và **Microsoft 365 Desktop** thông qua Office Scripts TypeScript (`.osts`) kết nối [`https://api.dos.ai/v1/law`](https://luat.app/api-mcp) — không cần máy chủ riêng, không cài thư viện ngoài, hỗ trợ luồng Power Automate bảo mật khóa API.

---

## Tệp đi kèm & Các quy trình hỗ trợ

| Tệp / Quy trình | Endpoint | Chức năng |
|---|---|---|
| [`dos-law-excel.osts`](./dos-law-excel.osts) | `https://api.dos.ai/v1/law` | Mã Office Script chuẩn cho Excel Web / M365 Desktop gồm `main(workbook, apiKey, action, ...)`, `traCuuLuat`, `kiemTraHieuLuc`, `xacMinhTrichDan`, `runActiveTableBatch`, `writePreFetchedTableResults`, `lookupTemplatesBatch`, `lookupCuratedContractBatch`, `traCuuBieuMau`, `traCuuHopDongMau`, `traCuuMaHs`, `chiTietMaHs`, `tinhThueNhapKhauHs`, `lookupHsTariffBatch`, `traCuuThuTucHanhChinh`, `chiTietThuTucHanhChinh` và `lookupProceduresBatch`. |
| [`dos-law-excel-core.mjs`](./dos-law-excel-core.mjs) | `https://api.dos.ai/v1/law` | Module Node.js không phụ thuộc ngoài, đồng bộ logic chuẩn hóa URI, kiểm tra ngày `YYYY-MM-DD`, so sánh thuế HS/FTA (`summarizeHsTariffRegime`), kiểm toán drift TTHC (`auditProcedureLegalBasisDrift`), bộ dữ liệu chuẩn `#545` và kiểm thử HTTP loopback. |
| [`power-automate-hs-tthc-flow.example.json`](./power-automate-hs-tthc-flow.example.json) | `https://api.dos.ai/v1/law` | Mẫu Power Automate Cloud Flow gọi `/hs-codes/{code}`, `/hs-codes/calculate` và `/procedures/{codeOrSlug}` bằng bước **HTTP (Secure Inputs)** và ghi bảng Excel qua `action="write_pre_fetched"`. |

### Các chế độ (`action`) trong `dos-law-excel.osts`

| Giá trị `action` | Hàm | Endpoint gọi | Kết quả trả về |
|---|---|---|---|
| `batch_table` *(mặc định, chạy trong Excel)* | `runActiveTableBatch` | `/effectiveness` (+ fallback `/citations/verify`), `/citations/verify`, hoặc `/search` từng dòng | Tự động ghi 5 cột kết quả tiếng Việt vào bảng đang mở (`Canonical URI`, `Trạng thái hiệu lực`, `Khoảng hiệu lực (valid_range)`, `Nguồn chính thức (official_url)`, `Ghi chú / Cảnh báo`). |
| `tra_cuu` *(chạy trong Excel)* | `traCuuLuat` | `POST /v1/law/search` | Tìm kiếm kết hợp theo `domains`, `limit` (`1..50`) và `as_of_date` (`YYYY-MM-DD`). |
| `kiem_tra_hieu_luc` *(chạy trong Excel)* | `kiemTraHieuLuc` | `POST /v1/law/effectiveness` (tự gọi `POST /v1/law/citations/verify` trước nếu chưa nhập Canonical URI) | Trả về trạng thái hiệu lực theo ngày (`Còn hiệu lực`, `Sửa đổi một phần`, `Hết hiệu lực`, `Chưa có hiệu lực`), `valid_range` và các văn bản tác động. |
| `xac_minh_trich_dan` *(chạy trong Excel)* | `xacMinhTrichDan` | `POST /v1/law/citations/verify` | Kiểm chứng chống bịa đặt: kết luận hỗ trợ, tồn tại, hiệu lực tại ngày tra cứu, Canonical URI và `official_url`. *(Nếu nhập trực tiếp Canonical URI `vn/...`, hàm kiểm tra sự tồn tại & hiệu lực của URI và gắn nhãn `URI tồn tại`.)* |
| `write_pre_fetched` *(dùng trong Power Automate)* | `writePreFetchedTableResults` | Không gọi mạng *(nhận JSON từ bước HTTP của Power Automate)* | Ghi kết quả JSON từ bước **HTTP** của Power Automate (`/effectiveness`, `/citations/verify`, `/search`, `/hs-codes/{code}`, `/hs-codes/calculate`, `/procedures/{codeOrSlug}`) vào 5 cột tiếng Việt trong Excel mà không cần gọi `fetch()` trong script. Mảng JSON phải khớp 1:1 số dòng và thứ tự bảng (dùng `{}` hoặc `null` cho dòng trống). |
| `templates_batch` *(chạy trong Excel)* | `lookupTemplatesBatch` | `GET /v1/law/templates` | Tra cứu hàng loạt biểu mẫu nhà nước (`.gov.vn`/`vbpl.vn`/`quochoi.vn`) và hợp đồng mẫu `.docx` theo từng dòng bảng (`source_type`: `all`, `curated_contract`, `procedure`, `appendix`), lọc chặt liên kết tải và chống tiêm công thức. |
| `curated_contract_batch` *(chạy trong Excel)* | `lookupCuratedContractBatch` | `GET /v1/law/templates/{id}` | Tra cứu hàng loạt chi tiết hợp đồng mẫu biên soạn (`curated:<slug>`, 9..128 ký tự), trả về tiêu đề, ngôn ngữ, biến cần điền, lưu ý tuân thủ và URL tải `.docx` gắn cứng `https://api.dos.ai`. |
| `tra_cuu_bieu_mau` *(chạy trong Excel)* | `traCuuBieuMau` | `GET /v1/law/templates` | Tra cứu nhanh biểu mẫu pháp lý cho 1 ô đang chọn hoặc tham số `inputText`. |
| `hop_dong_mau` *(chạy trong Excel)* | `traCuuHopDongMau` | `GET /v1/law/templates/{id}` | Tra cứu nhanh chi tiết và link tải `.docx` cho 1 mã `curated:<slug>`. |
| `hs_search` *(chạy trong Excel)* | `traCuuMaHs` | `GET /v1/law/hs-codes` | Tra cứu danh mục mã HS Việt Nam (2/4/6/8 chữ số) kèm thuế MFN và FTA ưu đãi nhất. |
| `hs_detail` *(chạy trong Excel)* | `chiTietMaHs` | `GET /v1/law/hs-codes/{code}` | Xem chi tiết mã HS (`rates[]`), mẫu `co_form` (`EUR.1`, `Form D`, ...) và so sánh thuế MFN vs FTA cho đủ 21 biểu thuế (mặc định `as_of` hôm nay theo `Asia/Ho_Chi_Minh`). |
| `hs_calculate` *(chạy trong Excel)* | `tinhThueNhapKhauHs` | `POST /v1/law/hs-codes/calculate` | Ước tính tất định thuế nhập khẩu, TTĐB (SCT), GTGT (VAT), tổng thuế và giá vốn nhập khẩu (Landed Cost VND); bắt buộc có `exchange_rate_vnd > 0` khi `currency="USD"`. |
| `hs_tariff_batch` *(chạy trong Excel)* | `lookupHsTariffBatch` | `/hs-codes`, `/hs-codes/{code}` hoặc `/hs-codes/calculate` từng dòng | Tra cứu HS, so sánh MFN vs FTA + C/O và tính thuế nhập khẩu hàng loạt trên Excel Table đang mở (tự nhận diện cột `Mã HS`, `Trị giá CIF`, `Tiền tệ`, `Tỷ giá`, `Biểu thuế`, `Ngày tra cứu`). |
| `procedures_search` *(chạy trong Excel)* | `traCuuThuTucHanhChinh` | `GET /v1/law/procedures` | Tra cứu Thủ tục hành chính (TTHC) từ Cổng DVCQG (`https://dichvucong.gov.vn/`) kèm chỉ báo biến động căn cứ pháp lý (drift). |
| `procedure_detail` *(chạy trong Excel)* | `chiTietThuTucHanhChinh` | `GET /v1/law/procedures/{codeOrSlug}` | Xem chi tiết TTHC, thành phần hồ sơ và kiểm toán biến động căn cứ pháp lý (`has_drift_alert`, vd Nghị định `01/2021/NĐ-CP` hết hiệu lực được thay thế bởi `168/2025/NĐ-CP`; mặc định `as_of_date` hôm nay theo `Asia/Ho_Chi_Minh`). |
| `procedures_batch` *(chạy trong Excel)* | `lookupProceduresBatch` | `/procedures` hoặc `/procedures/{codeOrSlug}` từng dòng | Tra cứu hàng loạt TTHC & kiểm toán cảnh báo drift trên bảng Excel (mã chuẩn `1.001193`, `1.004602`, `2.002043`), kiểm duyệt chặt liên kết `https://dichvucong.gov.vn/`. |

> **Miễn trừ trách nhiệm:** Không phải tư vấn pháp lý, không phải tư vấn thuế và không phải tư vấn chuyên môn. (*Not legal advice, not tax advice, and not professional advice.*) Luôn đối chiếu phân loại mã HS, điều kiện C/O, tờ khai hải quan và thành phần hồ sơ TTHC trực tiếp trên [`https://dichvucong.gov.vn/`](https://dichvucong.gov.vn/) hoặc với luật sư, đại lý hải quan, cơ quan có thẩm quyền tại Việt Nam.

---

## Ví dụ bảng Excel HS/FTA & Kiểm toán Drift TTHC

### 1. Bảng đối chiếu thuế HS/FTA & Giá vốn (`action: "hs_tariff_batch"`)

| Mã HS *(Text)* | Trị giá CIF | Tiền tệ | Tỷ giá | Biểu thuế | Ngày tra cứu *(Text)* |
|---|---:|---|---:|---|---|
| `0901.21.10` | `10000` | `USD` | `25500` | `EVFTA` | `2026-01-01` |
| `09012110` | *(để trống — xem biểu thuế)* | | | `ATIGA` | `2026-01-01` |
| `cà phê rang` | *(để trống — tìm kiếm HS)* | | | `EVFTA` | `2026-01-01` |

### 2. Bảng kiểm toán biến động căn cứ pháp lý TTHC (`action: "procedures_batch"`)

| Mã TTHC *(Text)* | Ngày tra cứu *(Text)* | Kết quả kiểm toán Drift |
|---|---|---|
| `1.001193` | `2026-01-01` | *Đăng ký khai sinh* — `Ổn định (Không có drift)` + link xác thực `https://dichvucong.gov.vn/` |
| `1.004602` | `2026-01-01` | *Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế* — `Ổn định (Không có drift)` |
| `2.002043` | `2026-01-01` | *Đăng ký thành lập công ty cổ phần* — `CẢNH BÁO BIẾN ĐỘNG` chỉ rõ Nghị định `01/2021/NĐ-CP` đã hết hiệu lực (thay thế bởi Nghị định `168/2025/NĐ-CP` từ `2025-07-01`) |

---

## Hướng dẫn cài đặt cho người không biết lập trình (5 phút)

### Cách 1 — Chạy trực tiếp trên Excel trên web / M365 Desktop

1. **Lấy API key:** Đăng nhập [`https://app.dos.ai`](https://app.dos.ai) (xem thêm [Luat.app API & MCP](https://luat.app/api-mcp)) và sao chép khóa `dos_sk_...` của bạn.
2. **Chuẩn bị bảng dữ liệu trong Excel:**
   - Nhập dòng tiêu đề ở Hàng 1 và nhấn `Ctrl+T` (`Cmd+T` trên Mac) để tạo Excel Table (`Trích dẫn / URI`, `Mã HS` hoặc `Mã TTHC` tùy quy trình).
   - Định dạng các cột `Mã HS`, `Mã TTHC` và `Ngày tra cứu` thành **Văn bản (Text / `@`)** để Excel giữ đủ số 0 ở đầu/cuối và ngày chuẩn `YYYY-MM-DD`.
3. **Tạo Office Script:**
   - Mở tệp Excel trên **Excel for the web** (hoặc Excel M365 Desktop).
   - Chọn tab **Tự động hóa (Automate) → Tập lệnh mới (New Script) → Create in Code Editor**.
   - Xóa code mẫu, dán toàn bộ nội dung [`dos-law-excel.osts`](./dos-law-excel.osts), đổi tên thành `DOS Law Check` và bấm **Lưu tập lệnh (Save script)**.
4. **Chạy với tham số `apiKey` lúc thực thi (không lưu cứng khóa):**
   - Chọn một ô trong bảng Excel rồi bấm **Chạy (Run)** trong khung Code Editor.
   - Dán khóa `dos_sk_...` vào ô **`apiKey`**, chọn `action` (`batch_table`, `hs_tariff_batch`, `procedures_batch`, ...), có thể nhập `asOfDate` (mặc định hôm nay theo `Asia/Ho_Chi_Minh`), rồi bấm **Run**.
   - *(Nguyên tắc bảo mật: tuyệt đối không dán khóa `dos_sk_...` vào mã nguồn `.osts` hay vào ô bảng tính!)*

### Cách 2 — Luồng Power Automate bảo mật API key (Khuyên dùng cho doanh nghiệp)

Theo tài liệu Microsoft (*External API call support in Office Scripts*), hàm `fetch()` chỉ chạy khi mở trực tiếp trong Excel Web / Desktop và bị chặn nếu chạy qua Power Automate **Run script**. Xem mẫu hoàn chỉnh tại [`power-automate-hs-tthc-flow.example.json`](./power-automate-hs-tthc-flow.example.json):

1. Lưu `DOS_API_KEY` trong **Environment Variable (Secret / Azure Key Vault)** của Power Automate.
2. Trong Cloud Flow, đọc các dòng bảng (**Excel Online (Business) → List rows present in a table**) và thêm bước **HTTP** gọi `https://api.dos.ai/v1/law/effectiveness`, `/citations/verify`, `/search`, `/hs-codes/{code}`, `/hs-codes/calculate` hoặc `/procedures/{codeOrSlug}` với header `Authorization: Bearer <secret>`.
3. Ở bước **HTTP**, bấm `...` → **Settings** và bật **Secure Inputs** (và **Secure Outputs** nếu cần) để ẩn hoàn toàn `dos_sk_...` khỏi lịch sử chạy.
4. Gom mảng JSON trả về theo đúng thứ tự và đủ số dòng bảng 1:1 (chèn `{}` hoặc `null` cho dòng trống) rồi truyền vào **Excel Online (Business) → Run script** (`DOS Law Check`) với:
   - `apiKey`: để trống `""`
   - `action`: `write_pre_fetched`
   - `preFetchedJson`: chuỗi JSON mảng kết quả từ bước HTTP
5. Nhân sự chỉ cần chạy Flow mà không bao giờ thấy khóa API; script sẽ ghi các cột kết quả tiếng Việt mà không cần gọi `fetch()`. *(Lưu ý: nếu Flow chỉ gọi riêng `/effectiveness` mà chưa gộp thêm `official_url`/`doc_number` từ `/article` hoặc `/citations/verify`, cột `Nguồn chính thức (official_url)` sẽ để trống trừ khi JSON truyền vào có đính kèm các trường tùy chọn này.)*

---

## Kiểm tra ngày, Phản hồi suy giảm, Giới hạn tần suất & Xử lý lỗi

- **Múi giờ Việt Nam (`Asia/Ho_Chi_Minh`) & chuẩn ngày `YYYY-MM-DD`:** Khi bỏ trống `asOfDate`, script mặc định lấy ngày hôm nay theo `Asia/Ho_Chi_Minh`. Định dạng cột ngày thành **Văn bản (Text)** (vd `2026-07-01`) để Excel không tự đổi sang `DD/MM/YYYY`. Các giá trị sai (như `2026-02-30` hay `01/07/2026`) sẽ báo lỗi tiếng Việt ở đúng dòng đó mà không làm dừng các dòng khác.
- **Cảnh báo phản hồi suy giảm (`Cache-Control: no-store`):** Nếu API trả về `degraded: true` hoặc header `Cache-Control: no-store`, cả `dos-law-excel-core.mjs` và `dos-law-excel.osts` đều gắn cảnh báo tiếng Việt vào cột `Ghi chú / Cảnh báo` và khuyến cáo không lưu cache kết quả tạm thời.
- **Lỗi `fetch is not defined` trên Power Automate:** Không chạy `batch_table` / `hs_tariff_batch` / `procedures_batch` trực tiếp trong Power Automate; hãy dùng **Cách 2** (bước **HTTP** bật **Secure Inputs** + `action: "write_pre_fetched"`).
- **`Lỗi 401 (UNAUTHORIZED)`:** Khóa `apiKey` sai hoặc đã thu hồi; kiểm tra lại tham số đầu vào / Power Automate **Secure Inputs** hoặc tạo khóa mới tại [`https://app.dos.ai`](https://app.dos.ai).
- **`Lỗi 402 (Payment Required)`:** Cần nâng cấp gói hoặc nạp thêm credit tại [`https://app.dos.ai/billing`](https://app.dos.ai/billing).
- **`Lỗi 429 (Rate Limit)`:** Bảng tính gọi quá nhiều dòng cùng lúc; chờ theo số giây gợi ý (`Retry-After`) rồi chạy lại nhóm nhỏ hơn.
- **Kiểm thử offline cho kỹ thuật viên:** Chạy `node --test examples/excel-office-scripts/templates.test.mjs tests/excel-office-scripts-and-skills.test.mjs tests/sheets-excel-hs-tthc.test.mjs` từ thư mục gốc repository (không phụ thuộc ngoài, chỉ dùng HTTP loopback).
