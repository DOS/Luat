# Tra cứu Án lệ TANDTC

Hướng dẫn tra cứu và sử dụng **Án lệ của Tòa án nhân dân tối cao (TANDTC)** trên [**Luat.app**](https://luat.app) cũng như qua API (`GET /v1/law/case-law`, `GET /v1/law/case-law/{slug}`) và MCP (`search_precedents`, `get_precedent`).

***

## 1. Án lệ TANDTC trên Luat.app gồm những thông tin gì?

Mỗi bản ghi Án lệ trên Luat.app được chuẩn hóa từ **nguồn chính thức duy nhất của Tòa án nhân dân tối cao**: [**https://anle.toaan.gov.vn/**](https://anle.toaan.gov.vn/).

Khi mở một Án lệ, bạn sẽ xem được đầy đủ cấu trúc pháp lý:

* **Số hiệu & Tên Án lệ** (`precedent_number`, `title`, ví dụ: _Án lệ số 01/2016/AL_).
* **Quyết định công bố & Ngày ban hành / hiệu lực** (`decision_number`, `promulgated_date`, `effective_date`).
* **Lĩnh vực pháp lý** (`domain_slug`: Dân sự, Hình sự, Kinh doanh – Thương mại, Lao động, Hành chính, Hôn nhân & Gia đình...).
* **Khái quát nội dung Án lệ:**
  * _Tình huống án lệ_ (`situation_summary`)
  * _Giải pháp pháp lý_ (`legal_solution`)
  * _Vấn đề pháp lý_ (`legal_issue`)
* **Toàn văn Án lệ** (`full_text`) và **Liên kết nguồn chính thức** (`source_url` luôn trỏ tới `https://anle.toaan.gov.vn/`).
* **Căn cứ luật liên kết** (`legal_bases`): danh sách Điều/Khoản của Bộ luật, Luật, Nghị định được viện dẫn trong Án lệ, gắn trực tiếp Canonical URI để kiểm tra xem điều luật đó hiện còn hiệu lực hay đã bị sửa đổi.

***

## 2. Đọc đúng 3 trạng thái vòng đời của Án lệ

Không phải mọi Án lệ từng được công bố đều còn giá trị áp dụng hôm nay. Luat.app luôn hiển thị rõ trường `status` của từng Án lệ:

| Trạng thái (`status`) | Ý nghĩa                                             | Hướng dẫn sử dụng                                                                                                              |
| --------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **`active`**          | **Đang có hiệu lực áp dụng.**                       | Có thể tham khảo và viện dẫn khi vụ việc có tình huống pháp lý tương tự, sau khi kiểm tra lại căn cứ luật gốc (`legal_bases`). |
| **`superseded`**      | **Đã được thay thế / Luật mới đã quy định cụ thể.** | Không viện dẫn như án lệ đương nhiên còn hiệu lực; cần áp dụng quy định mới của Luật/Nghị quyết tương ứng thay thế.            |
| **`revoked`**         | **Đã bị bãi bỏ theo quyết định của TANDTC.**        | **Tuyệt đối không áp dụng** trong hồ sơ pháp lý, tư vấn hay lập luận tranh tụng.                                               |

> **Lưu ý an toàn khi dùng với AI Agent:** Khi tra cứu Án lệ qua AI (Claude, ChatGPT, Cursor...) với kỹ năng `vn-precedent-research`, hệ thống luôn bắt buộc AI nêu rõ `status`, đường dẫn gốc `https://anle.toaan.gov.vn/` và cảnh báo ngay nếu Án lệ thuộc trạng thái `superseded` hoặc `revoked`.

***

## 3. Nguyên tắc thứ bậc: Luật luôn đứng trên Án lệ

Theo hệ thống pháp luật Việt Nam (Nghị quyết 04/2019/NQ-HĐTP về quy trình lựa chọn, công bố và áp dụng án lệ):

1. **Văn bản quy phạm pháp luật đang có hiệu lực luôn giữ vị trí ưu tiên cao nhất:** Hiến pháp → Bộ luật, Luật, Nghị quyết của Quốc hội → Pháp lệnh, Nghị định → Thông tư.
2. **Án lệ là nguồn bổ trợ có điều kiện:** Án lệ được viện dẫn để giải thích, áp dụng thống nhất pháp luật khi **tình huống pháp lý thực tế tương tự với tình huống án lệ** và **quy định pháp luật hiện hành chưa có quy định khác trái với giải pháp pháp lý của án lệ**.
3. **Luôn kiểm chứng lại `legal_bases` tại ngày `as_of_date`:** Một Án lệ công bố năm 2016 có thể viện dẫn Bộ luật Dân sự 2005 hoặc Luật Đất đai 2013. Trước khi áp dụng cho vụ việc năm 2026, hãy đối chiếu từng điều luật trong `legal_bases` bằng công cụ kiểm tra hiệu lực (`check_effectiveness` / `verify_citation`) để chắc chắn không có luật mới thay đổi nguyên tắc giải quyết.

***

## 4. Cách tra cứu nhanh theo văn bản luật liên quan

Bạn có thể lọc Án lệ theo 4 chiều kết hợp:

* **Theo từ khóa (`q`):** Tìm theo chủ đề tranh chấp (ví dụ _"hợp đồng đặt cọc"_, _"lãi suất chậm trả"_, _"thừa kế quyền sử dụng đất"_).
* **Theo lĩnh vực (`domain`):** Thu hẹp vào Dân sự, Kinh doanh – Thương mại, Lao động...
* **Theo trạng thái (`status`):** Lọc riêng `active` khi chuẩn bị hồ sơ hiện tại, hoặc kiểm tra lịch sử `superseded`/`revoked`.
* **Theo Canonical URI của văn bản luật (`doc_uri`):** Ví dụ truyền `vn/bl/2015/91-2015-qh13` (Bộ luật Dân sự 2015) để xem tất cả Án lệ có dẫn chiếu tới Bộ luật này.

***

## Tài liệu liên quan

* [Tra cứu văn bản & Hiệu lực theo thời điểm](tra-cuu-va-hieu-luc.md)
* [AI Connectors & 9 Agent Skills (`vn-precedent-research`)](../he-sinh-thai-dos-legal/ai-connectors-and-skills.md)
* [REST API v1 (`GET /case-law`, `GET /case-law/{slug}`)](../he-sinh-thai-dos-legal/rest-api-v1.md)
* [Tài liệu 16 công cụ MCP (`search_precedents`, `get_precedent`)](../giao-thuc-mcp-and-tich-hop-ai-agent/mcp-tools.md)
