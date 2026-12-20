# Tra cứu văn bản & Hiệu lực theo thời điểm

Hướng dẫn cách tra cứu văn bản quy phạm pháp luật Việt Nam trên [**Luat.app**](https://luat.app) (và qua API/MCP tương ứng), kiểm tra chính xác hiệu lực tại một ngày cụ thể, so sánh điều khoản giữa hai phiên bản và **phân biệt rạch ròi giữa Văn bản hợp nhất (VBHN) với văn bản sửa đổi đang thi hành**.

***

## 1. Tra cứu văn bản theo cấu trúc Điều / Khoản / Điểm

Luat.app tổ chức hệ thống pháp luật Việt Nam theo cấu trúc phân cấp chuẩn (**Văn bản → Chương → Mục → Điều → Khoản → Điểm**), bao gồm cả **văn bản Trung ương** và **64 tỉnh, thành phố** (`central` / `provincial`).

### Các cách tìm kiếm phổ biến

* **Tìm theo từ khóa tự nhiên:** Ví dụ _"hóa đơn điện tử khởi tạo từ máy tính tiền"_, _"mức lương tối thiểu vùng tại TP. Hồ Chí Minh"_.
* **Tìm theo số hiệu văn bản:** Ví dụ `123/2020/NĐ-CP`, `48/2024/QH15`, `70/2025/NĐ-CP`.
* **Lọc thu hẹp phạm vi:**
  * `doc_type`: Loại văn bản (Hiến pháp, Bộ luật, Luật, Nghị định, Thông tư, Nghị quyết, Quyết định, VBHN...).
  * `status`: Trạng thái hiệu lực (`effective`, `amended`, `expired`, `not_yet_effective`).
  * `scope` & `province`: Chọn văn bản Trung ương (`central`) hoặc địa phương theo từng tỉnh/thành (`provincial`). _(Lưu ý: không kết hợp lọc một tỉnh cụ thể với `scope="central"`.)_
  * `issuer` & `year`: Cơ quan ban hành (Quốc hội, Chính phủ, Bộ Tài chính...) và năm ban hành.

### Định danh chuẩn Canonical URI cho từng Điều / Khoản / Điểm

Mỗi văn bản và từng điều khoản trên Luat.app có một mã định danh bất biến (Canonical ELI/AKN URI) giúp dẫn chiếu chính xác không nhầm lẫn:

| Cấp độ  | Ví dụ Canonical URI                     | Ý nghĩa                                         |
| ------- | --------------------------------------- | ----------------------------------------------- |
| Văn bản | `vn/nd/2020/123-nd-cp`                  | Nghị định 123/2020/NĐ-CP                        |
| Điều    | `vn/nd/2020/123-nd-cp/art-10`           | Điều 10 Nghị định 123/2020/NĐ-CP                |
| Khoản   | `vn/nd/2020/123-nd-cp/art-10/cl-2`      | Khoản 2 Điều 10 Nghị định 123/2020/NĐ-CP        |
| Điểm    | `vn/nd/2020/123-nd-cp/art-10/cl-2/pt-a` | Điểm a Khoản 2 Điều 10 Nghị định 123/2020/NĐ-CP |

Xem chi tiết quy tắc ngữ pháp tại [Đặc tả Canonical ELI/AKN URI](../dac-ta-ky-thuat-and-van-hanh-production/canonical-uri.md).

***

## 2. Kiểm tra hiệu lực tại một thời điểm (`as_of_date`)

Trong thực tế pháp chế, kế toán và giải quyết tranh chấp, **ngày xảy ra sự kiện** (ngày ký hợp đồng, ngày lập hóa đơn, ngày phát sinh nghĩa vụ thuế) thường **khác với ngày hôm nay**. Nếu áp dụng quy định hiện hành cho một giao dịch đã xảy ra từ 1–2 năm trước, kết luận có thể sai hoàn toàn.

Luat.app hỗ trợ tra cứu **song thời (bitemporal)** bằng tham số ngày hiệu lực `as_of_date` (`YYYY-MM-DD`):

| Trạng thái (`effectiveness_status`) | Ý nghĩa thực tế                                                                                                                                                             |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`effective`**                     | Đang có hiệu lực đầy đủ tại ngày `as_of_date`.                                                                                                                              |
| **`amended`**                       | Còn hiệu lực nhưng đã bị sửa đổi, bổ sung một phần bởi văn bản khác có hiệu lực tại hoặc trước `as_of_date`. Luôn xem danh sách `modifying_edges` để đọc nội dung mới nhất. |
| **`expired`**                       | Đã hết hiệu lực hoặc bị bãi bỏ hoàn toàn tại `as_of_date` (không áp dụng cho giao dịch phát sinh tại ngày đó).                                                              |
| **`not_yet_effective`**             | Đã ban hành nhưng chưa đến ngày có hiệu lực tại `as_of_date`.                                                                                                               |

> **Mẹo kiểm tra nhanh:** Khi rà soát một hợp đồng ký ngày `2024-06-15` nhưng đang đối chiếu với quy định năm `2026-01-01`, hãy kiểm tra hiệu lực ở **cả hai mốc ngày** để phát hiện nghĩa vụ chuyển tiếp hoặc điều khoản cần ký phụ lục cập nhật.

***

## 3. So sánh phiên bản giữa hai mốc thời gian

Tính năng **So sánh phiên bản** (`POST /v1/law/compare` hoặc công cụ MCP `compare_versions`) cho phép đặt hai mốc ngày `date_a` và `date_b` cạnh nhau trên cùng một `node_uri` (ví dụ `vn/nd/2020/123-nd-cp/art-10`):

* **Hiển thị diff chi tiết theo từng đoạn và từng từ** (`diff_hunks`, `word_diff_ops`): biết ngay cụm từ nào được thêm mới, cụm từ nào bị bãi bỏ hoặc thay thế.
* **Truy ngược văn bản sửa đổi trực tiếp:** trả về `amending_doc_number`, `amending_doc_uri` và `amendment_effective_date` để bạn kiểm chứng nguồn chính thức.
* **Kết hợp đánh giá tác động quy định:** nếu cần biết thay đổi câu chữ giữa `date_a` và `date_b` làm phát sinh/thay đổi nghĩa vụ tuân thủ nào, sử dụng `POST /v1/law/compliance/impact` (hoặc công cụ MCP `assess_regulatory_impact`), luôn kèm cảnh báo `human_review_required: true`.

***

## 4. Tách biệt Văn bản hợp nhất (VBHN) và Văn bản sửa đổi thi hành

Đây là nguyên tắc nghiệp vụ quan trọng bậc nhất khi trích dẫn pháp luật Việt Nam:

| Tiêu chí                                                | Văn bản sửa đổi, bổ sung đang thi hành                                                             | Văn bản hợp nhất (VBHN)                                                                                                                                                                        |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Bản chất pháp lý**                                    | Văn bản quy phạm pháp luật **có hiệu lực thi hành trực tiếp** (Luật, Nghị định, Thông tư sửa đổi). | Văn bản biên tập kỹ thuật gộp văn bản gốc và các lần sửa đổi để **tiện tra cứu, tham khảo**.                                                                                                   |
| **Trong Luat.app & API**                                | Được tách riêng qua `operative_amending_acts`, `amending_doc_number`, `amending_doc_uri`.          | Được gắn nhãn rõ là `official_consolidated` (VBHN chính thức từ cơ quan nhà nước) hoặc `synthesized` (bản hợp nhất tổng hợp theo ngày `as_of_date`), luôn đi kèm `official_source_disclaimer`. |
| **Khi lập hợp đồng, công văn giải trình, hồ sơ tòa án** | **BẮT BUỘC viện dẫn** văn bản gốc và các văn bản sửa đổi, bổ sung tương ứng.                       | **KHÔNG dùng thay thế** văn bản gốc/văn bản sửa đổi làm căn cứ pháp lý duy nhất.                                                                                                               |

### Ví dụ trích dẫn đúng chuẩn

* **Đúng:** _"Căn cứ khoản 2 Điều 10 Nghị định số 123/2020/NĐ-CP ngày 19/10/2020 của Chính phủ (đã được sửa đổi, bổ sung bởi Nghị định số 70/2025/NĐ-CP có hiệu lực từ 01/06/2025)..."_
* **Tránh dùng đơn lẻ:** _"Căn cứ Văn bản hợp nhất số .../VBHN-BTC..."_ mà không nêu văn bản gốc và văn bản sửa đổi có hiệu lực thi hành.

***

## Tài liệu liên quan

* [Tra cứu Án lệ TANDTC](an-le-tandtc.md)
* [Kết nối AI 1-chạm (`DOS.Me` OAuth 2.1)](ket-noi-ai-mot-cham.md)
* [Đặc tả Canonical ELI/AKN URI](../dac-ta-ky-thuat-and-van-hanh-production/canonical-uri.md)
* [Tài liệu 16 công cụ MCP (`search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`)](../giao-thuc-mcp-and-tich-hop-ai-agent/mcp-tools.md)
