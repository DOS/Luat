# REST API v1 & OpenAPI 3.1.0

**DOS Legal Core REST API v1** cung cấp **37 thao tác trên 34 đường dẫn** qua Gateway thống nhất **`https://api.dos.ai/v1/law`** (môi trường thử nghiệm Beta: `https://beta-api.dos.ai/v1/law`), mô tả đầy đủ theo chuẩn **OpenAPI 3.1.0**.

- **URL khám phá OpenAPI 3.1.0 trực tiếp:** [`https://api.dos.ai/v1/law/openapi.json`](https://api.dos.ai/v1/law/openapi.json)
- **Tệp OpenAPI trong mã nguồn (`Apache-2.0`):** [`docs/openapi-v1.yaml`](https://github.com/DOS/Luat/blob/main/docs/openapi-v1.yaml)
- **Xác thực:** `Authorization: Bearer <YOUR_DOS_API_KEY>` (cấp tại [`app.dos.ai`](https://app.dos.ai)). Xem thêm [Xác thực & Bảo mật Webhook](../authentication.md).

---

## 1. Danh mục đầy đủ 37 thao tác REST API v1 (34 đường dẫn)

### A. Tra cứu, Hợp nhất song thời & Đồ thị quan hệ (10 thao tác)

| Phương thức | Đường dẫn | Mô tả |
|---|---|---|
| `POST` | `/search` | Tìm kiếm lai song thời (exact + FTS + vector + graph rerank), lọc theo `as_of_date`, `doc_type`, `status`, `issuer`, `year`, `scope` (`central`/`provincial`) và 64 tỉnh/thành (`province`) |
| `GET` | `/article` | Lấy chính xác 1 Điều/Khoản/Điểm theo Canonical ELI/AKN URI kèm breadcrumb và các sửa đổi liên quan |
| `GET` | `/as-of` | Tái dựng bản hợp nhất văn bản tại `as_of_date`, phân biệt rõ `official_consolidated` vs `synthesized` kèm `official_source_disclaimer` |
| `POST` | `/effectiveness` | Kiểm tra tất định trạng thái hiệu lực (`effective`, `amended`, `expired`, `not_yet_effective`) tại `as_of_date` |
| `POST` | `/compare` | So sánh diff cấp điều khoản và cấp từ giữa hai mốc ngày `date_a` và `date_b` |
| `POST` | `/related` | Duyệt đệ quy đồ thị quan hệ pháp lý (sửa đổi, bổ sung, bãi bỏ, hướng dẫn, dẫn chiếu) |
| `POST` | `/recent-changes` | Liệt kê văn bản/điều khoản mới ban hành, vừa sửa đổi, sắp hết hiệu lực hoặc sắp có hiệu lực |
| `GET` | `/catalog` | Duyệt danh mục văn bản quy phạm pháp luật kèm bộ đếm facet theo lĩnh vực, loại văn bản, phạm vi và tỉnh/thành |
| `POST` | `/wiki/topics` | Tra cứu chủ đề tổng hợp Legal Wiki theo slug hoặc từ khóa tìm kiếm |
| `GET` | `/wiki/topics/{slug}` | Lấy chi tiết một chủ đề Legal Wiki theo slug chính xác |

### B. Kiểm chứng trích dẫn, Tuân thủ & Đánh giá tác động quy định (3 thao tác)

| Phương thức | Đường dẫn | Mô tả |
|---|---|---|
| `POST` | `/citations/verify` | Kiểm chứng trích dẫn pháp lý chống bịa đặt (Canonical URI + `version_id` bất biến + hiệu lực tại ngày chỉ định) |
| `POST` | `/compliance/obligations` | Truy vấn nghĩa vụ tuân thủ theo bộ quy tắc `human_approved` (fail-closed) |
| `POST` | `/compliance/impact` | Đánh giá tác động quy định trước-sau giữa `date_a` và `date_b`, tách biệt văn bản sửa đổi thi hành với VBHN, luôn trả về `human_review_required: true` |

### C. Legal Watch Webhooks, Tiện ích người dùng & Quyền sử dụng (8 thao tác)

| Phương thức | Đường dẫn | Mô tả |
|---|---|---|
| `POST` | `/watch/subscriptions` | Tạo đăng ký Legal Watch webhook ký bằng `HMAC-SHA256` |
| `GET` | `/watch/subscriptions` | Liệt kê các đăng ký Legal Watch webhook đang hoạt động |
| `DELETE` | `/watch/subscriptions/{id}` | Xóa một đăng ký Legal Watch webhook theo UUID |
| `POST` | `/feedback` | Gửi phản hồi nghiệp vụ pháp lý từ người hành nghề vào hàng đợi thẩm định (*gói trả phí/write*) |
| `GET` | `/annotations` | Liệt kê bookmark, ghi chú và danh sách theo dõi pháp lý theo không gian làm việc (*gói trả phí*) |
| `POST` | `/annotations` | Tạo bookmark, ghi chú hoặc mục theo dõi mới (*gói trả phí/write*) |
| `DELETE` | `/annotations/{id}` | Xóa ghi chú/bookmark theo UUID (*gói trả phí/write*) |
| `GET` | `/entitlements` | Kiểm tra gói thương mại, hạn mức Watchlist MST và quyền ghi của API key hiện tại |

### D. Rủi ro Doanh nghiệp & Hóa đơn MST / HKD (6 thao tác)

| Phương thức | Đường dẫn | Mô tả |
|---|---|---|
| `POST` | `/risk/lookup` | Tra cứu trạng thái đăng ký thuế MST/HKD & bản tin rủi ro công khai (Thuế, BHXH, Đấu thầu) — chỉ nhận `POST` JSON để bảo mật MST |
| `POST` | `/risk/invoice-check` | Đánh giá rủi ro pháp lý hóa đơn đầu vào theo `invoice_date`, phân biệt `issued_before_notice` và ngưỡng thanh toán 20 triệu / 5 triệu đồng |
| `GET` | `/risk/watchlist` | Liệt kê danh sách MST/HKD đang theo dõi rủi ro định kỳ (*gói trả phí*) |
| `POST` | `/risk/watchlist` | Thêm một hoặc nhiều MST/HKD vào danh sách theo dõi rủi ro (*gói trả phí/write*) |
| `DELETE` | `/risk/watchlist/{id}` | Gỡ một MST/HKD khỏi danh sách theo dõi theo UUID (*gói trả phí/write*) |
| `POST` | `/risk/corrections` | Gửi yêu cầu đính chính / cập nhật hồ sơ khôi phục MST kèm chứng cứ (*gói trả phí/write*) |

### E. Án lệ Tòa án nhân dân tối cao — TANDTC (2 thao tác)

| Phương thức | Đường dẫn | Mô tả |
|---|---|---|
| `GET` | `/case-law` | Tìm kiếm & lọc Án lệ TANDTC theo từ khóa, lĩnh vực, trạng thái (`active`/`superseded`/`revoked`), năm và `doc_uri` |
| `GET` | `/case-law/{slug}` | Lấy toàn văn Án lệ, nguồn chính thức `https://anle.toaan.gov.vn/` và danh sách `legal_bases` liên kết |

### F. Biểu mẫu Pháp lý & Hợp đồng mẫu (`.docx`) (3 thao tác)

| Phương thức | Đường dẫn | Mô tả |
|---|---|---|
| `GET` | `/templates` | Tìm kiếm & lọc Biểu mẫu pháp lý và Hợp đồng mẫu theo từ khóa (`q`), lĩnh vực (`domain`), nguồn (`source_type`: `all`/`curated_contract`/`procedure`/`appendix`), trạng thái (`status`) và `as_of_date` |
| `GET` | `/templates/{id}` | Lấy chi tiết Biểu mẫu hoặc Hợp đồng mẫu theo mã chuẩn (`proc:`/`app:`/`curated:`), `preview_text`, `placeholders`, `sections`, liên kết chính thức `*.gov.vn`/`vbpl.vn`/`quochoi.vn` hoặc `docx_download_path`, và danh sách `legal_bases` |
| `GET` | `/templates/{id}/docx` | Tải tệp Microsoft Word (`.docx`) nhị phân cho Hợp đồng mẫu tuyển chọn (`curated:<slug>`) kèm tiêu đề `Content-Disposition` chuẩn RFC 6266 / RFC 5987 |
| `GET` | `/hs-codes` | Miễn phí | Tìm kiếm mã HS 2/4/6/8 số kèm thuế suất MFN và ưu đãi FTA tốt nhất |
| `GET` | `/hs-codes/{code}` | Miễn phí | Lấy phân cấp mã HS, mã con và biểu thuế MFN/FTA/VAT/SCT theo thời điểm |
| `POST` | `/hs-codes/calculate` | Miễn phí | Tính thuế nhập khẩu, TTĐB, GTGT và tổng chi phí nhập khẩu bằng VND |
| `GET` | `/procedures` | Miễn phí | Tìm kiếm 7.145 Thủ tục hành chính (TTHC) từ DVCQG theo từ khóa, cấp thực hiện, cơ quan, lĩnh vực & trực tuyến toàn trình |
| `GET` | `/procedures/{codeOrSlug}` | Miễn phí | Lấy đầy đủ thành phần hồ sơ, lệ phí, thời hạn giải quyết, tệp mẫu & cảnh báo độ trễ căn cứ pháp lý theo `as_of_date` |

> **Lưu ý triển khai Production (`DOS/Luat#714`):** Hai tuyến REST `GET /v1/law/procedures` và `GET /v1/law/procedures/{codeOrSlug}` (REST `page_size` tối đa `100`; MCP `search_procedures` giới hạn `50`) đã được merge tại `DOS/DOS.AI#12634` (`2e4d1554`, Refs `DOS/DOS.AI#12627`). Việc kích hoạt trực tiếp trên `https://api.dos.ai/v1/law` đang chờ đợt phát hành của `line:api-gateway`.

---

## 2. Bộ sưu tập Postman, Insomnia & Bruno

Kho [`collections/`](https://github.com/DOS/Luat/tree/main/collections) cung cấp sẵn bộ sưu tập API đồng bộ tự động từ OpenAPI v1 cho 3 công cụ phổ biến nhất, kèm **9 bộ kịch bản pháp lý thực tế đầu-cuối (36 yêu cầu)** (thuế GTGT, hóa đơn điện tử, lao động/BHXH, Legal Watch, rủi ro MST, Mã HS/FTA, TTHC DVCQG, BĐS/FinTech AML & Y tế/Thuế Sàn TMĐT):

- **Postman:** [`collections/postman/`](https://github.com/DOS/Luat/tree/main/collections/postman)
- **Insomnia:** [`collections/insomnia/`](https://github.com/DOS/Luat/tree/main/collections/insomnia)
- **Bruno (Git-friendly, offline):** [`collections/bruno/`](https://github.com/DOS/Luat/tree/main/collections/bruno)
- **Kịch bản đầu-cuối (Scenario Packs):** [`collections/scenarios/`](https://github.com/DOS/Luat/tree/main/collections/scenarios)

Sau khi import, chỉ cần khai báo 2 biến môi trường:
- `base_url` = `https://api.dos.ai/v1/law`
- `api_key` = `<YOUR_DOS_API_KEY>`

---

## 3. Tích hợp OpenAPI Reference trực tiếp trên GitBook

Khi vận hành cổng tài liệu `docs.luat.app` trên GitBook, bạn có thể nhúng trực tiếp đặc tả OpenAPI 3.1.0 của DOS Legal Core để GitBook tự sinh trang **API Reference tương tác** mà không cần viết tay từng trang endpoint:

- **URL đặc tả OpenAPI 3.1.0 trực tiếp:**
  ```text
  https://api.dos.ai/v1/law/openapi.json
  ```
- **Tệp OpenAPI trong Git (dùng cho Git Sync / tham chiếu phiên bản):** [`docs/openapi-v1.yaml`](https://github.com/DOS/Luat/blob/main/docs/openapi-v1.yaml)
- **Hướng dẫn cấu hình khối OpenAPI chính thức của GitBook:** [GitBook OpenAPI Documentation](https://docs.gitbook.com/content-editor/blocks/openapi)

---

## Tài liệu liên quan

- [8 SDK chính thức & CLI `dos-law-check`](./sdks.md)
- [Đặc tả `EvidencePack`, Mã lỗi & Webhook](../evidence-pack.md)
- [Đặc tả Canonical ELI/AKN URI](../canonical-uri.md)
- [Hướng dẫn bắt đầu nhanh](../quickstart.md)
