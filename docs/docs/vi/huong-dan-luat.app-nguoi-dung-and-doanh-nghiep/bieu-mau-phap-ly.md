# Tra cứu Biểu mẫu Pháp lý Chính thức

Hướng dẫn tra cứu, xác minh hiệu lực và tải **Biểu mẫu pháp lý chính thức** (đính kèm thủ tục hành chính trên Cổng Dịch vụ công Quốc gia & phụ lục văn bản quy phạm pháp luật) trên **[Luat.app](https://luat.app)** cũng như qua API (`GET /v1/law/templates`, `GET /v1/law/templates/{id}`) và MCP (`search_templates`, `get_template`).

---

## 1. Biểu mẫu pháp lý trên Luat.app gồm những thông tin gì?

Mỗi biểu mẫu được chuẩn hóa với mã định danh ổn định (`proc:<slug>` cho biểu mẫu đính kèm thủ tục hành chính, `app:<slug>` cho phụ lục ban hành kèm Luật/Nghị định/Thông tư):

- **Thông tin biểu mẫu:** `title`, `form_code` (ví dụ `Mẫu số 01`), `source_type` (`procedure_attachment` hoặc `statutory_appendix`), `domain`, cơ quan ban hành (`issuing_body`) và mã thủ tục (`procedure_code`).
- **Liên kết tải về & nguồn chính thức (`download_url`, `source_url`):** Chỉ sử dụng đường dẫn `https://` thuộc các cổng cơ quan nhà nước Việt Nam chính thức (`*.gov.vn`, `vbpl.vn`, `quochoi.vn`). Tuyệt đối không dẫn tới trang tổng hợp bên thứ ba hoặc đường dẫn `http://` không an toàn.
- **Xem trước & định dạng tệp:** `file_type` (`docx`, `doc`, `pdf`, `html`), `file_name`, `component_name`, `preview_text` và `reader_node_uri` dẫn thẳng tới phụ lục văn bản gốc.
- **Căn cứ pháp lý (`legal_bases`):** Danh sách văn bản quy phạm pháp luật ban hành biểu mẫu kèm `doc_uri`, `doc_number`, `doc_title` và `effectiveness_status`.

---

## 2. Kiểm tra hiệu lực theo thời điểm (`effectiveness_status` & `as_of_date`)

Biểu mẫu có thể hết hiệu lực khi Thông tư hoặc Nghị định ban hành bị sửa đổi, thay thế. Luat.app luôn đánh giá trạng thái tại ngày `as_of_date` (`YYYY-MM-DD`):

| Trạng thái (`effectiveness_status`) | Ý nghĩa | Hướng dẫn áp dụng |
|---|---|---|
| **`valid`** | **Đang còn hiệu lực tại `as_of_date`.** | Có thể sử dụng để lập hồ sơ sau khi đối chiếu hướng dẫn mới nhất của cơ quan tiếp nhận. |
| **`amended`** | **Văn bản gốc đã có sửa đổi/bổ sung.** | Cần kiểm tra nội dung sửa đổi trước khi nộp hồ sơ. |
| **`expired`** | **Đã hết hiệu lực / bị thay thế.** | **Tuyệt đối không dùng** cho hồ sơ hiện hành; hãy tìm biểu mẫu `valid` thay thế. |
| **`not_yet_effective`** | **Chưa đến ngày có hiệu lực.** | Chỉ áp dụng kể từ ngày văn bản ban hành có hiệu lực. |
| **`unknown`** | **Chưa xác định được hiệu lực tự động.** | Cần kiểm tra trực tiếp tại cơ quan có thẩm quyền trước khi nộp. |

> **Lưu ý an toàn với AI Agent:** Khi sử dụng kỹ năng **`vn-legal-templates`** (`npx skills add DOS/Luat --skill vn-legal-templates`), AI Agent bắt buộc kiểm tra `effectiveness_status` theo `as_of_date`, chỉ chấp nhận `download_url`/`source_url` thuộc `https://*.gov.vn`, `vbpl.vn`, `quochoi.vn`, và kiểm chứng lại `legal_bases` bằng `verify_citation` + `version_id`.

---

## 3. Truy cập qua REST API v1 & MCP (Gói Miễn phí — Free-Read)

- **REST API v1:**
  - `GET https://api.dos.ai/v1/law/templates` — Lọc theo từ khóa (`q`), lĩnh vực (`domain`), nguồn (`source_type`: `all|procedure|appendix`), trạng thái (`status`: `all|valid|amended|expired`), `as_of_date`, `page`, `limit`.
  - `GET https://api.dos.ai/v1/law/templates/{id}` — Lấy chi tiết biểu mẫu, `preview_text`, `download_url`/`source_url` và `legal_bases`.
- **Công cụ MCP (`https://api.dos.ai/mcp/law`):** `search_templates` và `get_template`.

---

## Tài liệu liên quan

- [Tra cứu văn bản & Hiệu lực theo thời điểm](./tra-cuu-va-hieu-luc.md)
- [AI Connectors & 10 Agent Skills (`vn-legal-templates`)](../he-sinh-thai-dos-legal/ai-connectors-and-skills.md)
- [REST API v1 (`GET /templates`, `GET /templates/{id}`)](../he-sinh-thai-dos-legal/rest-api-v1.md)
- [Tài liệu 18 công cụ MCP (`search_templates`, `get_template`)](../giao-thuc-mcp-and-tich-hop-ai-agent/mcp-tools.md)
