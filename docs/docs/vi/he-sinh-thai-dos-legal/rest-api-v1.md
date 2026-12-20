# REST API v1 & OpenAPI 3.1.0

**DOS Legal Core REST API v1** cung cấp **31 thao tác trên 28 đường dẫn** qua Gateway thống nhất **`https://api.dos.ai/v1/law`** (môi trường thử nghiệm Beta: `https://beta-api.dos.ai/v1/law`), mô tả đầy đủ theo chuẩn **OpenAPI 3.1.0**.

* **URL khám phá OpenAPI 3.1.0 trực tiếp:** [`https://api.dos.ai/v1/law/openapi.json`](https://api.dos.ai/v1/law/openapi.json)
* **Tệp OpenAPI trong mã nguồn (`Apache-2.0`):** [`docs/openapi-v1.yaml`](https://github.com/DOS/Luat/blob/main/docs/openapi-v1.yaml)
* **Xác thực:** `Authorization: Bearer <YOUR_DOS_API_KEY>` (cấp tại [`app.dos.ai`](https://app.dos.ai)). Xem thêm [Xác thực & Bảo mật Webhook](../bat-dau-cho-lap-trinh-vien/authentication.md).

***

## 1. Danh mục đầy đủ 31 thao tác REST API v1 (28 đường dẫn)

### A. Tra cứu, Hợp nhất song thời & Đồ thị quan hệ (10 thao tác)

| Phương thức | Đường dẫn             | Mô tả                                                                                                                                                                                       |
| ----------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST`      | `/search`             | Tìm kiếm lai song thời (exact + FTS + vector + graph rerank), lọc theo `as_of_date`, `doc_type`, `status`, `issuer`, `year`, `scope` (`central`/`provincial`) và 64 tỉnh/thành (`province`) |
| `GET`       | `/article`            | Lấy chính xác 1 Điều/Khoản/Điểm theo Canonical ELI/AKN URI kèm breadcrumb và các sửa đổi liên quan                                                                                          |
| `GET`       | `/as-of`              | Tái dựng bản hợp nhất văn bản tại `as_of_date`, phân biệt rõ `official_consolidated` vs `synthesized` kèm `official_source_disclaimer`                                                      |
| `POST`      | `/effectiveness`      | Kiểm tra tất định trạng thái hiệu lực (`effective`, `amended`, `expired`, `not_yet_effective`) tại `as_of_date`                                                                             |
| `POST`      | `/compare`            | So sánh diff cấp điều khoản và cấp từ giữa hai mốc ngày `date_a` và `date_b`                                                                                                                |
| `POST`      | `/related`            | Duyệt đệ quy đồ thị quan hệ pháp lý (sửa đổi, bổ sung, bãi bỏ, hướng dẫn, dẫn chiếu)                                                                                                        |
| `POST`      | `/recent-changes`     | Liệt kê văn bản/điều khoản mới ban hành, vừa sửa đổi, sắp hết hiệu lực hoặc sắp có hiệu lực                                                                                                 |
| `GET`       | `/catalog`            | Duyệt danh mục văn bản quy phạm pháp luật kèm bộ đếm facet theo lĩnh vực, loại văn bản, phạm vi và tỉnh/thành                                                                               |
| `POST`      | `/wiki/topics`        | Tra cứu chủ đề tổng hợp Legal Wiki theo slug hoặc từ khóa tìm kiếm                                                                                                                          |
| `GET`       | `/wiki/topics/{slug}` | Lấy chi tiết một chủ đề Legal Wiki theo slug chính xác                                                                                                                                      |

### B. Kiểm chứng trích dẫn, Tuân thủ & Đánh giá tác động quy định (3 thao tác)

| Phương thức | Đường dẫn                 | Mô tả                                                                                                                                                  |
| ----------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST`      | `/citations/verify`       | Kiểm chứng trích dẫn pháp lý chống bịa đặt (Canonical URI + `version_id` bất biến + hiệu lực tại ngày chỉ định)                                        |
| `POST`      | `/compliance/obligations` | Truy vấn nghĩa vụ tuân thủ theo bộ quy tắc `human_approved` (fail-closed)                                                                              |
| `POST`      | `/compliance/impact`      | Đánh giá tác động quy định trước-sau giữa `date_a` và `date_b`, tách biệt văn bản sửa đổi thi hành với VBHN, luôn trả về `human_review_required: true` |

### C. Legal Watch Webhooks, Tiện ích người dùng & Quyền sử dụng (8 thao tác)

| Phương thức | Đường dẫn                   | Mô tả                                                                                            |
| ----------- | --------------------------- | ------------------------------------------------------------------------------------------------ |
| `POST`      | `/watch/subscriptions`      | Tạo đăng ký Legal Watch webhook ký bằng `HMAC-SHA256`                                            |
| `GET`       | `/watch/subscriptions`      | Liệt kê các đăng ký Legal Watch webhook đang hoạt động                                           |
| `DELETE`    | `/watch/subscriptions/{id}` | Xóa một đăng ký Legal Watch webhook theo UUID                                                    |
| `POST`      | `/feedback`                 | Gửi phản hồi nghiệp vụ pháp lý từ người hành nghề vào hàng đợi thẩm định (_gói trả phí/write_)   |
| `GET`       | `/annotations`              | Liệt kê bookmark, ghi chú và danh sách theo dõi pháp lý theo không gian làm việc (_gói trả phí_) |
| `POST`      | `/annotations`              | Tạo bookmark, ghi chú hoặc mục theo dõi mới (_gói trả phí/write_)                                |
| `DELETE`    | `/annotations/{id}`         | Xóa ghi chú/bookmark theo UUID (_gói trả phí/write_)                                             |
| `GET`       | `/entitlements`             | Kiểm tra gói thương mại, hạn mức Watchlist MST và quyền ghi của API key hiện tại                 |

### D. Rủi ro Doanh nghiệp & Hóa đơn MST / HKD (6 thao tác)

| Phương thức | Đường dẫn              | Mô tả                                                                                                                                      |
| ----------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST`      | `/risk/lookup`         | Tra cứu trạng thái đăng ký thuế MST/HKD & bản tin rủi ro công khai (Thuế, BHXH, Đấu thầu) — chỉ nhận `POST` JSON để bảo mật MST            |
| `POST`      | `/risk/invoice-check`  | Đánh giá rủi ro pháp lý hóa đơn đầu vào theo `invoice_date`, phân biệt `issued_before_notice` và ngưỡng thanh toán 20 triệu / 5 triệu đồng |
| `GET`       | `/risk/watchlist`      | Liệt kê danh sách MST/HKD đang theo dõi rủi ro định kỳ (_gói trả phí_)                                                                     |
| `POST`      | `/risk/watchlist`      | Thêm một hoặc nhiều MST/HKD vào danh sách theo dõi rủi ro (_gói trả phí/write_)                                                            |
| `DELETE`    | `/risk/watchlist/{id}` | Gỡ một MST/HKD khỏi danh sách theo dõi theo UUID (_gói trả phí/write_)                                                                     |
| `POST`      | `/risk/corrections`    | Gửi yêu cầu đính chính / cập nhật hồ sơ khôi phục MST kèm chứng cứ (_gói trả phí/write_)                                                   |

### E. Án lệ Tòa án nhân dân tối cao — TANDTC (2 thao tác)

| Phương thức | Đường dẫn          | Mô tả                                                                                                              |
| ----------- | ------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `GET`       | `/case-law`        | Tìm kiếm & lọc Án lệ TANDTC theo từ khóa, lĩnh vực, trạng thái (`active`/`superseded`/`revoked`), năm và `doc_uri` |
| `GET`       | `/case-law/{slug}` | Lấy toàn văn Án lệ, nguồn chính thức `https://anle.toaan.gov.vn/` và danh sách `legal_bases` liên kết              |

### F. Biểu mẫu Pháp lý Chính thức (2 thao tác)

| Phương thức | Đường dẫn          | Mô tả                                                                                                                                             |
| ----------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`       | `/templates`       | Tìm kiếm & lọc Biểu mẫu pháp lý chính thức theo từ khóa (`q`), lĩnh vực (`domain`), nguồn (`source_type`), trạng thái (`status`) và `as_of_date`  |
| `GET`       | `/templates/{id}`  | Lấy chi tiết Biểu mẫu theo mã chuẩn (`proc:`/`app:`), `preview_text`, liên kết chính thức `*.gov.vn`/`vbpl.vn`/`quochoi.vn` và `legal_bases`      |

***

## 2. Bộ sưu tập Postman, Insomnia & Bruno

Kho [`collections/`](../../../../collections) cung cấp sẵn bộ sưu tập API đồng bộ tự động từ OpenAPI v1 cho 3 công cụ phổ biến nhất, kèm các bộ kịch bản pháp lý thực tế đầu-cuối (tra cứu hóa đơn điện tử, kiểm chứng trích dẫn, kiểm tra rủi ro MST, Án lệ TANDTC):

* **Postman:** [`collections/postman/`](../../../../collections/postman)
* **Insomnia:** [`collections/insomnia/`](../../../../collections/insomnia)
* **Bruno (Git-friendly, offline):** [`collections/bruno/`](../../../../collections/bruno)
* **Kịch bản đầu-cuối (Scenario Packs):** [`collections/scenarios/`](../../../../collections/scenarios)

Sau khi import, chỉ cần khai báo 2 biến môi trường:

* `base_url` = `https://api.dos.ai/v1/law`
* `api_key` = `<YOUR_DOS_API_KEY>`

***

## 3. Tích hợp OpenAPI Reference trực tiếp trên GitBook

Khi vận hành cổng tài liệu `docs.luat.app` trên GitBook, bạn có thể nhúng trực tiếp đặc tả OpenAPI 3.1.0 của DOS Legal Core để GitBook tự sinh trang **API Reference tương tác** mà không cần viết tay từng trang endpoint:

*   **URL đặc tả OpenAPI 3.1.0 trực tiếp:**

    ```
    https://api.dos.ai/v1/law/openapi.json
    ```
* **Tệp OpenAPI trong Git (dùng cho Git Sync / tham chiếu phiên bản):** [`docs/openapi-v1.yaml`](https://github.com/DOS/Luat/blob/main/docs/openapi-v1.yaml)
* **Hướng dẫn cấu hình khối OpenAPI chính thức của GitBook:** [GitBook OpenAPI Documentation](https://docs.gitbook.com/content-editor/blocks/openapi)

***

## Tài liệu liên quan

* [7 SDK chính thức & CLI `dos-law-check`](sdks.md)
* [Đặc tả `EvidencePack`, Mã lỗi & Webhook](../dac-ta-ky-thuat-and-van-hanh-production/evidence-pack.md)
* [Đặc tả Canonical ELI/AKN URI](../dac-ta-ky-thuat-and-van-hanh-production/canonical-uri.md)
* [Hướng dẫn bắt đầu nhanh](../bat-dau-cho-lap-trinh-vien/quickstart.md)
