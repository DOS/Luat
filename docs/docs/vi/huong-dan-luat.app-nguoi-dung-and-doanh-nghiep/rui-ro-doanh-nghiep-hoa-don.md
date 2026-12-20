# Kiểm tra rủi ro Doanh nghiệp & Hóa đơn

Hướng dẫn dành cho **kế toán, bộ phận mua hàng, pháp chế và chủ doanh nghiệp** khi sử dụng [**Luat.app**](https://luat.app) (và API/MCP/ERP tích hợp) để tra cứu mã số thuế (MST) doanh nghiệp/hộ kinh doanh, kiểm tra rủi ro hóa đơn đầu vào tại đúng ngày lập hóa đơn và chuẩn bị **hồ sơ giải trình thuế**.

***

## 1. Tra cứu MST doanh nghiệp & Hộ kinh doanh (HKD)

Luat.app hỗ trợ tra cứu đối tác theo 3 định dạng định danh thuế chuẩn Việt Nam:

* **MST doanh nghiệp 10 chữ số** (ví dụ: `0101234567`).
* **MST chi nhánh / đơn vị phụ thuộc 13 chữ số** dạng `10-3` (ví dụ: `0101234567-001`).
* **Số định danh cá nhân / CCCD 12 chữ số** dùng cho Hộ kinh doanh cá thể theo quy định đồng bộ mã số thuế cá nhân.

### Thông tin nhận được từ `POST /v1/law/risk/lookup` (`check_business_risk`)

* **Hồ sơ đăng ký thuế (`entity_profile`):** Tên đơn vị, trạng thái hoạt động, cơ quan thuế quản lý, ngành nghề (khi bật `include_industries`).
* **Tín hiệu rủi ro đã xác nhận (`confirmed_signals`):** Tổng hợp từ các bản tin công khai không CAPTCHA (Thuế – doanh nghiệp bỏ địa chỉ kinh doanh/ngừng hoạt động, BHXH, Đấu thầu) kèm đầy đủ nguồn gốc chứng cứ (_provenance_).
* **Thông báo sắp tới (`upcoming_notices`) & Ứng viên gần đúng (`fuzzy_candidates`)** để tránh bỏ sót biến động.
* **Liên kết kiểm chứng 1-chạm (`official_deep_links`):** Mở thẳng trang tra cứu chính thức của cơ quan nhà nước để kế toán tự đối chiếu và lưu ảnh chụp chứng từ.

> **Nguyên tắc bảo mật MST:** Ở tầng API, mọi truy vấn tra cứu MST đều chỉ chấp nhận `POST` với thân JSON (không bao giờ truyền MST trên URL `GET`) nhằm tránh lộ thông tin đối tác trong lịch sử trình duyệt hoặc nhật ký truy cập máy chủ.

***

## 2. Kiểm tra rủi ro hóa đơn tại đúng ngày xuất (`invoice_date`)

Một trong những sai lầm phổ biến nhất khi rà soát hóa đơn đầu vào là **chỉ nhìn trạng thái hiện tại của nhà cung cấp**. Trên thực tế, theo Nghị định `125/2020/NĐ-CP`, Luật Thuế GTGT số `48/2024/QH15` và Luật `108/2025`, rủi ro pháp lý của một tờ hóa đơn phụ thuộc quyết định vào **mối quan hệ thời gian giữa `invoice_date` (ngày lập hóa đơn) và ngày cơ quan thuế ra thông báo rủi ro/bỏ địa chỉ kinh doanh**.

Khi chạy `POST /v1/law/risk/invoice-check` (hoặc công cụ MCP `check_invoice_vendor_risk`), hệ thống đối chiếu đồng thời:

1. **Cửa sổ thời gian thông báo thuế lịch sử:** Hóa đơn được lập **trước** hay **sau** mốc `earliest_subsequent_adverse_notice_date`.
2. **Ngưỡng thanh toán không dùng tiền mặt theo mốc thời gian:**
   * Hóa đơn lập **trước ngày `2025-07-01`**: ngưỡng **20 triệu đồng**.
   * Hóa đơn lập **từ ngày `2025-07-01` trở đi**: ngưỡng **5 triệu đồng** (theo Luật Thuế GTGT `48/2024/QH15`), bao gồm cả tổng hóa đơn mua hàng trong cùng một ngày (`same_day_total_vnd`).
3. **Trích dẫn căn cứ pháp lý (`statutory_citations`)** dựa trên quy tắc đã qua thẩm định bởi con người (_Gate 4 human-approved_).

### Ý nghĩa trạng thái `issued_before_notice`

Khi nhà cung cấp hiện tại có thông báo bỏ địa chỉ kinh doanh hoặc rủi ro thuế, **nhưng tờ hóa đơn của bạn được lập TRƯỚC ngày cơ quan thuế ban hành thông báo đó**, hệ thống sẽ ghi nhận kết luận thời điểm là **`issued_before_notice`**:

* Hóa đơn **không bị kết luận tự động là hóa đơn bất hợp pháp**, nhưng doanh nghiệp cần chứng minh **giao dịch mua bán là có thật** và lưu đầy đủ bộ hồ sơ giải trình trước khi cơ quan thuế thanh kiểm tra.

***

## 3. Đọc kết quả cổng kế toán: `PASS` vs `ALLOW_WITH_DOSSIER` vs `HOLD`

Trong các tích hợp ERP (MISA meInvoice, Bravo ERP, Odoo `l10n_vn`) và GitHub Action (`vendor-risk-gate`), kết quả kiểm tra hóa đơn được ánh xạ theo cơ chế **fail-closed** (an toàn mặc định — nghi ngờ hoặc mất kết nối là chặn hạch toán ngay):

| Quyết định               | Khi nào xuất hiện                                                                                                                                                                                      | Hành động khuyến nghị cho Kế toán                                                                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`PASS`**               | MST đang hoạt động bình thường, không có tín hiệu rủi ro ảnh hưởng tới ngày xuất hóa đơn và thỏa mãn điều kiện chứng từ thanh toán.                                                                    | Cho phép hạch toán và thanh toán theo quy trình chuẩn.                                                                                                                     |
| **`ALLOW_WITH_DOSSIER`** | Phát hiện trạng thái **`issued_before_notice`** (hóa đơn xuất trước ngày cơ quan thuế ra thông báo rủi ro đối với nhà cung cấp).                                                                       | Chỉ hạch toán sau khi **đính kèm đủ Bộ hồ sơ giải trình thuế** (`explanatory_dossier_checklist`) và được Kế toán trưởng phê duyệt.                                         |
| **`HOLD`**               | Rủi ro mức **`HIGH` / `CRITICAL`** (hóa đơn xuất sau ngày thông báo bỏ địa chỉ/ngừng sử dụng hóa đơn), trạng thái **`UNVERIFIED`**, thiếu quy tắc đã duyệt, hoặc xảy ra lỗi mạng/timeout khi kiểm tra. | **Tạm dừng hạch toán và tạm giữ thanh toán ngay lập tức.** Chuyển Pháp chế/Kế toán trưởng xác minh trực tiếp qua `official_deep_links` và yêu cầu nhà cung cấp giải trình. |

***

## 4. Bộ hồ sơ giải trình thuế (`explanatory_dossier_checklist`)

Khi nhận kết quả `issued_before_notice` (`ALLOW_WITH_DOSSIER`) hoặc cần làm việc với cơ quan thuế, mỗi phản hồi từ `check_invoice_vendor_risk` trả về danh mục kiểm tra hồ sơ cụ thể (`explanatory_dossier_checklist`). Thông thường, doanh nghiệp cần chuẩn bị sẵn và lưu đồng bộ 5 nhóm chứng từ:

1. **Hợp đồng kinh tế / Đơn đặt hàng** và các phụ lục ký kết giữa hai bên trước hoặc tại thời điểm giao dịch.
2. **Biên bản bàn giao hàng hóa / Nghiệm thu dịch vụ**, phiếu xuất kho, phiếu nhập kho, vận đơn hoặc bằng chứng giao nhận thực tế.
3. **Chứng từ thanh toán không dùng tiền mặt** (ủy nhiệm chi, sao kê ngân hàng khớp đúng tài khoản công ty của bên bán và đúng mốc ngưỡng 20 triệu / 5 triệu đồng theo ngày hóa đơn).
4. **Hóa đơn điện tử gốc (file XML & PDF)** kèm ảnh chụp/biên bản đối chiếu trạng thái MST từ `official_deep_links` và mốc `earliest_subsequent_adverse_notice_date`.
5. **Văn bản giải trình giao dịch thực tế** (kèm bằng chứng hàng hóa/dịch vụ đã được đưa vào sản xuất kinh doanh hoặc xuất bán đầu ra).

> **Lưu ý về quyền yêu cầu đính chính:** Nếu doanh nghiệp đã khôi phục MST hoặc cập nhật thông tin trên cổng cơ quan thuế, có thể gửi yêu cầu cập nhật kèm chứng cứ qua `POST /v1/law/risk/corrections` và theo dõi danh sách MST đối tác định kỳ bằng `POST /v1/law/risk/watchlist`.

***

## Tài liệu liên quan

* [ERP Việt Nam (MISA, Bravo, Odoo) & 5 Chat Bot (`/mst`, `/hoadon`)](../he-sinh-thai-dos-legal/erp-bots-ide.md)
* [Tự động hóa & GitHub Action `vendor-risk-gate`](../he-sinh-thai-dos-legal/automation-workflows.md)
* [AI Connectors & 9 Agent Skills (`vn-invoice-vendor-risk-check`)](../he-sinh-thai-dos-legal/ai-connectors-and-skills.md)
* [REST API v1 (`POST /risk/lookup`, `POST /risk/invoice-check`)](../he-sinh-thai-dos-legal/rest-api-v1.md)
