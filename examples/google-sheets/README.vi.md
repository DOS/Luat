# Công thức Pháp luật cho Google Trang tính (`examples/google-sheets/`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

Tra cứu, kiểm tra hiệu lực theo thời điểm và xác minh trích dẫn pháp luật Việt Nam trực tiếp bên trong ô **Google Trang tính (Google Sheets)** qua [`https://api.dos.ai/v1/law`](https://luat.app/api-mcp) — không cần cài đặt máy chủ hay biết lập trình.

---

## Các hàm công thức hỗ trợ

| Công thức | Tham số | Chức năng |
|---|---|---|
| `=LUAT_TRA_CUU(query, domains, limit)` | `query` (bắt buộc), `domains` (tùy chọn, cách nhau bởi dấu phẩy vd `"tax,einvoice"`), `limit` (tùy chọn `1..50`, mặc định `3`) | Gọi `POST /v1/law/search`, trả về các điều khoản trích dẫn hàng đầu kèm trạng thái hiệu lực tiếng Việt, khoảng hiệu lực, Canonical URI, link nguồn nhà nước và trích đoạn. |
| `=LUAT_HIEU_LUC(uriOrCitation, asOfDate)` | `uriOrCitation` (Canonical URI vd `"vn/nd/2020/123-nd-cp/art-10"` hoặc trích dẫn vd `"123/2020/NĐ-CP"`), `asOfDate` (tùy chọn `YYYY-MM-DD` hoặc ô chứa ngày, mặc định hôm nay) | Kiểm tra hiệu lực theo ngày qua `POST /v1/law/effectiveness` (tự động đối chiếu `/citations/verify` trước nếu bạn nhập số hiệu văn bản), trả về `Còn hiệu lực` / `Hết hiệu lực` / `Sửa đổi một phần` / `Chưa có hiệu lực` kèm chi tiết. |
| `=LUAT_XAC_MINH(citation, asOfDate)` | `citation` (bắt buộc, vd `"Điều 10 Nghị định 123/2020/NĐ-CP"` hoặc Canonical URI), `asOfDate` (tùy chọn `YYYY-MM-DD`) | Gọi `POST /v1/law/citations/verify` để kiểm tra văn bản/điều khoản có tồn tại, còn hiệu lực và hỗ trợ nhận định hay không, kèm Canonical URI và link nguồn chính thức. |
| `=DOS_LAW_TEMPLATES(query, sourceType, domain, asOfDate)` | `query` (tùy chọn từ khóa/mã mẫu), `sourceType` (tùy chọn: `"all"`, `"curated_contract"`, `"procedure"`, `"appendix"`), `domain` (tùy chọn lĩnh vực), `asOfDate` (tùy chọn `YYYY-MM-DD`) | Gọi `GET /v1/law/templates` để tra cứu biểu mẫu nhà nước `.gov.vn` và hợp đồng mẫu `.docx`, trả về bảng chống tiêm công thức gồm `id`, `title`, `form_code`, `source_type`, `effectiveness_status` và liên kết tải `.gov.vn`/`vbpl.vn`/`quochoi.vn` hoặc `.docx` đã xác thực. |
| `=DOS_LAW_CONTRACT_DOCX(curatedId, asOfDate)` | `curatedId` (bắt buộc dạng `curated:<slug>`, dài 9..128 ký tự, vd `"curated:hdld-xac-dinh-thoi-han"`), `asOfDate` (tùy chọn `YYYY-MM-DD`) | Gọi `GET /v1/law/templates/{id}` cho hợp đồng mẫu biên soạn, trả về tiêu đề, ngôn ngữ (`vi`/`vi-en`), tóm tắt biến cần điền (`placeholders`), lưu ý tuân thủ (`compliance_notes`) và URL tải `.docx` gắn cứng nguồn `https://api.dos.ai`. |
| `=DOS_LAW_HS_SEARCH(query, chapter, regime, asOfDate, limit)` | `query` (tùy chọn từ khóa/tiền tố mã HS), `chapter` (tùy chọn chương 2 chữ số vd `"09"`), `regime` (tùy chọn 21 biểu thuế chuẩn vd `"EVFTA"`), `asOfDate` (tùy chọn `YYYY-MM-DD`), `limit` (tùy chọn `1..50`, mặc định `10`) | Gọi `GET /v1/law/hs-codes` để tra cứu mã HS Việt Nam, thuế MFN, FTA ưu đãi nhất, mẫu C/O và nguồn Nghị định/Thông tư. |
| `=DOS_LAW_HS_DETAIL(hsCode, regime, asOfDate)` | `hsCode` (bắt buộc mã HS 2/4/6/8 chữ số vd `"09012110"` hoặc `"0901.21.10"`, kiểm tra qua `normalizeHsCodeInput`), `regime` (tùy chọn), `asOfDate` (tùy chọn `YYYY-MM-DD`) | Gọi `GET /v1/law/hs-codes/{code}` để xem chi tiết mã HS và toàn bộ thuế suất MFN, VAT, SCT, các hiệp định FTA kèm mẫu C/O và hiệu lực. |
| `=DOS_LAW_HS_CALCULATE(hsCode, cifValue, currency, exchangeRateVnd, regime, asOfDate)` | `hsCode` (bắt buộc mã HS 2/4/6/8 chữ số), `cifValue` (bắt buộc `> 0`), `currency` (`"VND"` mặc định hoặc `"USD"`), `exchangeRateVnd` (**bắt buộc `> 0` khi `currency="USD"`**), `regime` (mặc định `"MFN"`, vd `"EVFTA"`, `"ATIGA"`), `asOfDate` (tùy chọn `YYYY-MM-DD`) | Gọi `POST /v1/law/hs-codes/calculate` để ước tính tất định thuế nhập khẩu, thuế TTĐB (SCT), thuế GTGT (VAT), tổng thuế và giá vốn nhập khẩu (Landed Cost VND). |
| `=DOS_LAW_PROCEDURES(query, level, agencyCode, category, fullProcess, limit)` | `query` (tùy chọn từ khóa/mã TTHC, 1..200 ký tự), `level` (tùy chọn `"ministry"`, `"province"`, hoặc `"ward"`), `agencyCode` (tùy chọn vd `"G12"`), `category` (tùy chọn), `fullProcess` (tùy chọn `TRUE`/`FALSE`), `limit` (tùy chọn `1..50`, mặc định `10`) | Gọi `GET /v1/law/procedures` để tra cứu Thủ tục hành chính (TTHC) từ Cổng DVCQG kèm chỉ báo biến động căn cứ pháp lý (drift) và liên kết `https://dichvucong.gov.vn/` đã kiểm duyệt. |
| `=DOS_LAW_PROCEDURE_DETAIL(codeOrSlug, asOfDate)` | `codeOrSlug` (bắt buộc mã TTHC DVCQG vd `"1.000123"` hoặc slug, kiểm tra qua `normalizeProcedureCodeOrSlug`), `asOfDate` (tùy chọn `YYYY-MM-DD`) | Gọi `GET /v1/law/procedures/{codeOrSlug}` để xem chi tiết cách thức, thời hạn, phí/lệ phí, thành phần hồ sơ, cảnh báo biến động căn cứ pháp lý (`expired`, `partially_repealed`, `amended`, `not_yet_effective`) và liên kết `https://dichvucong.gov.vn/`. |

> **Miễn trừ trách nhiệm:** Không phải tư vấn pháp lý, không phải tư vấn thuế và không phải tư vấn chuyên môn (*Not legal advice, not tax advice, and not professional advice*). Luôn đối chiếu phân loại mã HS, điều kiện C/O và tờ khai hải quan với đại lý hải quan hoặc cơ quan Hải quan Việt Nam.

---

## Hướng dẫn cài đặt từng bước (5 phút — Không cần biết code)

1. **Lấy API key:** Đăng nhập [`https://app.dos.ai`](https://app.dos.ai) (xem thêm [Luat.app API & MCP](https://luat.app/api-mcp)) và sao chép khóa `dos_sk_...` của bạn.
2. **Mở trình soạn thảo Apps Script:**
   - Mở tệp Google Trang tính của bạn.
   - Trên thanh menu phía trên, chọn **Tiện ích mở rộng (Extensions) → Apps Script**.
3. **Dán mã nguồn [`Code.gs`](./Code.gs):**
   - Xóa đoạn mã mẫu `myFunction()` mặc định trong tệp `Code.gs`.
   - Sao chép toàn bộ nội dung tệp [`Code.gs`](./Code.gs), dán vào trình soạn thảo rồi bấm biểu tượng **Lưu (Save)** (`Ctrl+S` / `Cmd+S`).
4. **Lưu API key an toàn vào Script Properties:**
   - Ở thanh bên trái Apps Script, bấm biểu tượng bánh răng **Cài đặt dự án (Project Settings)**.
   - Kéo xuống mục **Thuộc tính tập lệnh (Script Properties) → Thêm thuộc tính tập lệnh (Add script property)**.
   - Nhập **Thuộc tính (Property):** `DOS_API_KEY` và **Giá trị (Value):** khóa `dos_sk_...` của bạn, rồi bấm **Lưu thuộc tính tập lệnh (Save script properties)**.
   - *(Tuyệt đối không dán khóa `dos_sk_...` trực tiếp vào trong mã `Code.gs` hoặc vào ô bảng tính!)*
5. **Chạy kiểm tra kết nối lần đầu (cấp quyền gọi API ngoài):**
   - Quay lại mục **Trình chỉnh sửa (`Code.gs`)**, chọn hàm `kiemTraKetNoiDosLaw` ở thanh chọn hàm phía trên và bấm **Chạy (Run)**.
   - Nếu Google hỏi cấp quyền kết nối tới dịch vụ bên ngoài (`api.dos.ai`), chọn tài khoản của bạn và bấm **Cho phép (Allow)**.
6. **Gõ công thức trực tiếp vào ô Google Trang tính:**
   - Ô `A2`: `hóa đơn điện tử khởi tạo từ máy tính tiền`
   - Ô `B2`: `=LUAT_TRA_CUU(A2, "tax,einvoice", 3)`
   - Ô `C2`: `=LUAT_HIEU_LUC("vn/nd/2020/123-nd-cp/art-10", "2026-07-01")`
   - Ô `D2`: `=LUAT_XAC_MINH("Điều 10 Nghị định 123/2020/NĐ-CP")`
   - Ô `A5`: `=DOS_LAW_TEMPLATES("hợp đồng lao động", "curated_contract", "labor", "2026-07-01")`
   - Ô `A15`: `=DOS_LAW_CONTRACT_DOCX("curated:hdld-xac-dinh-thoi-han", "2026-07-01")`
   - Ô `A25`: `=DOS_LAW_HS_SEARCH("cà phê", "09", "EVFTA", "2026-01-01", 10)`
   - Ô `A38`: `=DOS_LAW_HS_DETAIL("0901.21.10", "", "2026-01-01")`
   - Ô `A52`: `=DOS_LAW_HS_CALCULATE("09012110", 10000, "USD", 25500, "EVFTA", "2026-01-01")`
   - Ô `A66`: `=DOS_LAW_PROCEDURES("đăng ký doanh nghiệp", "province", "", "", TRUE, 10)`
   - Ô `A80`: `=DOS_LAW_PROCEDURE_DETAIL("1.000123", "2026-01-01")`

---

## Bộ nhớ đệm (Cache) & Xử lý lỗi thường gặp

- **Tự động lưu cache 10 phút:** Kết quả của từng công thức giống nhau được lưu tạm trong `CacheService.getScriptCache()` suốt 600 giây để bảng tính phản hồi nhanh và tiết kiệm lượt gọi API.
- **`Lỗi cấu hình: Chưa thiết lập DOS_API_KEY...`:** Kiểm tra lại **Cài đặt dự án → Thuộc tính tập lệnh**, đảm bảo tên thuộc tính đúng chính xác từng ký tự: `DOS_API_KEY`.
- **`Lỗi 401 (UNAUTHORIZED)`:** API key không hợp lệ hoặc đã bị thu hồi; tạo khóa mới tại [`app.dos.ai`](https://app.dos.ai).
- **`Lỗi 402 (Payment Required)`:** Tính năng hoặc hạn mức hiện tại cần nâng cấp gói / nạp thêm credit tại [`https://app.dos.ai/billing`](https://app.dos.ai/billing).
- **`Lỗi 429 (Rate Limit)`:** Bạn đang tính lại quá nhiều ô cùng lúc; chờ theo số giây gợi ý (`Retry-After`) rồi tải lại ô hoặc kéo công thức theo từng nhóm nhỏ.
