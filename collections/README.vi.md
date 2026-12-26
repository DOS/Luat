# Bộ sưu tập API Client (`api.dos.ai/v1/law`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

Bộ sưu tập sẵn sàng import cho **Postman**, **Insomnia** và **Bruno**, được sinh tất định (*deterministic*) từ [`docs/openapi-v1.yaml`](../docs/openapi-v1.yaml) (bao gồm đầy đủ **37 thao tác REST v1** và **`GET /openapi.json`** = **38 request endpoint** chia theo 6 nhóm nghiệp vụ, cộng thêm **9 bộ kịch bản pháp lý thực tế đầu-cuối** = **36 request kịch bản** trong thư mục `Scenarios`).

---

## Danh sách bộ sưu tập

| Công cụ | Tệp / Thư mục | Định dạng | Biến môi trường mặc định |
|---|---|---|---|
| **Postman** | [`postman/law-dos-ai-v1.postman_collection.json`](./postman/law-dos-ai-v1.postman_collection.json) | Postman Collection v2.1.0 | Biến collection `base_url` (`https://api.dos.ai/v1/law`) và `api_key` (rỗng) |
| **Insomnia** | [`insomnia/law-dos-ai-v1.insomnia.json`](./insomnia/law-dos-ai-v1.insomnia.json) | Insomnia Export v4 | `Base Environment` với `base_url` (`https://api.dos.ai/v1/law`) và `api_key` (rỗng) |
| **Bruno** | [`bruno/`](./bruno/bruno.json) | Thư mục `.bru` chuẩn Git + `bruno.json` | [`bruno/environments/production.bru`](./bruno/environments/production.bru) (`base_url`, bí mật `api_key`) |

---

## Hướng dẫn Import nhanh & Cài đặt `api_key`

Tất cả bộ sưu tập đều đặt sẵn `base_url` là `https://api.dos.ai/v1/law` và để trống/bí mật `api_key` để không bao giờ lộ khóa thật trong Git.

### 1. Postman
1. Mở Postman → chọn **Import** → kéo thả [`postman/law-dos-ai-v1.postman_collection.json`](./postman/law-dos-ai-v1.postman_collection.json) (hoặc dán raw GitHub URL).
2. Mở collection **DOS Legal Core API (api.dos.ai/v1/law / Luat.app)** → tab **Variables**.
3. Giữ nguyên `base_url` là `https://api.dos.ai/v1/law`, dán khóa `dos_sk_...` vào cột **Current value** của biến `api_key` rồi lưu. (Điền ở **Current value** giúp khóa chỉ lưu cục bộ trên máy bạn.)
4. Chạy thử **Discovery → Get OpenAPI Spec** (không cần khóa) hoặc bất kỳ endpoint `/v1/law/*` nào.

### 2. Insomnia
1. Mở Insomnia → chọn **Create / Import** → **From File** và chọn [`insomnia/law-dos-ai-v1.insomnia.json`](./insomnia/law-dos-ai-v1.insomnia.json).
2. Mở **Base Environment** ở góc trên bên trái.
3. Kiểm tra `base_url` là `https://api.dos.ai/v1/law` và điền khóa `dos_sk_...` vào `api_key` (hoặc tạo sub-environment riêng tư ghi đè `api_key`).
4. Mọi request `/v1/law/*` tự động gắn header `Authorization: Bearer {{ _.api_key }}`, riêng **Discovery → Get OpenAPI Spec** gọi không cần xác thực.

### 3. Bruno (Ứng dụng Desktop & CLI)
1. Mở Bruno → chọn **Open Collection** → trỏ trực tiếp tới thư mục [`collections/bruno`](./bruno/bruno.json) trong repo.
2. Chọn môi trường **`production`** ở góc trên bên phải (`environments/production.bru`).
3. Nhấn **Configure** trên môi trường `production` và nhập khóa `dos_sk_...` vào biến bí mật **`api_key`** (được Bruno mã hóa lưu cục bộ, không ghi ngược vào Git).
4. Hoặc chạy trực tiếp bằng Bruno CLI:
   ```bash
   bru run --env production --env-var api_key="dos_sk_<your_key>"
   ```

---

## Phân nhóm Endpoint (38 Request)

| Nhóm thư mục | Các endpoint | Xác thực & Gói dịch vụ |
|---|---|---|
| **Discovery** | `GET /v1/law/openapi.json` (`{{base_url}}/openapi.json`) | Công khai (không cần xác thực, tải đặc tả OpenAPI 3.1.0) |
| **Laws & Bitemporal** | `POST /v1/law/search`, `GET /v1/law/article`, `GET /v1/law/as-of`, `POST /v1/law/effectiveness`, `POST /v1/law/compare`, `POST /v1/law/related`, `POST /v1/law/recent-changes`, `GET /v1/law/catalog`, `GET /v1/law/case-law`, `GET /v1/law/case-law/{slug}`, `GET /v1/law/templates`, `GET /v1/law/templates/{id}`, `GET /v1/law/templates/{id}/docx`, `GET /v1/law/hs-codes`, `GET /v1/law/hs-codes/{code}`, `POST /v1/law/hs-codes/calculate`, `GET /v1/law/procedures`, `GET /v1/law/procedures/{codeOrSlug}` | Bearer `{{api_key}}` — Gói Free & Paid |
| **Citations & Wiki** | `POST /v1/law/wiki/topics`, `GET /v1/law/wiki/topics/{slug}`, `POST /v1/law/citations/verify` | Bearer `{{api_key}}` — Gói Free & Paid |
| **Compliance & Watch** | `POST /v1/law/compliance/obligations`, `POST /v1/law/compliance/impact`, `POST /v1/law/watch/subscriptions`, `GET /v1/law/watch/subscriptions`, `DELETE /v1/law/watch/subscriptions/{id}` | Bearer `{{api_key}}` — Gói Paid (thao tác ghi yêu cầu quyền khác viewer) |
| **Feedback & Annotations** | `POST /v1/law/feedback`, `GET /v1/law/annotations`, `POST /v1/law/annotations`, `DELETE /v1/law/annotations/{id}` | Bearer `{{api_key}}` — Gói Paid (thao tác ghi yêu cầu quyền khác viewer) |
| **Business Risk & Entitlements** | `GET /v1/law/entitlements`, `POST /v1/law/risk/lookup`, `POST /v1/law/risk/invoice-check`, `GET /v1/law/risk/watchlist`, `POST /v1/law/risk/watchlist`, `DELETE /v1/law/risk/watchlist/{id}`, `POST /v1/law/risk/corrections` | Bearer `{{api_key}}` — `GET /entitlements` gói Free & Paid; `/risk/*` gói Paid (chỉ POST JSON; thao tác ghi yêu cầu quyền ghi) |

> **Lưu ý về tham số tùy chọn & bảo mật:**
> - Các tham số query tùy chọn chưa có giá trị mặc định đang bật (như `locale` ở `/v1/law/as-of`, `as_of_date`/`status`/`issuer`/`year`/`scope`/`province` ở `/v1/law/catalog`, hay `include_stale` ở `/v1/law/wiki/topics/{slug}`) đều được điền sẵn mẫu hợp lệ ở trạng thái tắt (*disabled*) để request chạy được ngay và có thể bật lên chỉ với một cú nhấp chuột. Lưu ý không kết hợp `province` với `scope=central` (sẽ trả về lỗi `400`).
> - **Cách ly tổ chức (`tenant_org_id`):** Quyền sở hữu tổ chức luôn được gắn phía server từ khóa `dos_sk_...` hoặc `DOS.Me` SSO JWT (xem [`docs/authentication.md`](../docs/authentication.md)). Không bao giờ truyền `tenant_org_id` trong body của `POST /v1/law/watch/subscriptions` hoặc bất kỳ request nào.
> - **Vệ sinh bí mật:** Không bao giờ commit khóa `dos_sk_...` thật vào `collections/` hoặc bất kỳ tệp nào trong kho mã nguồn.

---

## 9 Bộ Kịch bản Pháp lý Việt Nam Đầu-Cuối (`Scenarios/`, 36 Request)

Bên cạnh 6 nhóm endpoint OpenAPI, cả 3 bộ sưu tập đều đi kèm thư mục **`Scenarios`** (`collections/bruno/scenarios/`) gồm **9 bộ kịch bản quy trình thực tế** (mỗi bộ 4 bước nối tiếp) minh họa truy vấn lưỡng thời (*bitemporal*), đối chiếu trích dẫn chống ảo giác, kiểm tra nghĩa vụ tuân thủ, theo dõi biến động qua webhook, kiểm tra rủi ro doanh nghiệp, thuế quan HS/FTA, kiểm toán TTHC DVCQG, tuân thủ Bất động sản & FinTech/AML, và Y tế/Mỹ phẩm & Thuế sàn TMĐT:

| Bộ kịch bản | Trọng tâm nghiệp vụ | Chuỗi API nối tiếp | Gói dịch vụ & Lưu ý |
|---|---|---|---|
| **1. VAT & Tax Rate Transitions 2025 → 2026 (`Thuế GTGT`)** | Chuyển tiếp thuế suất GTGT 2025 → 2026 (`48/2024/QH15`) | `POST /search` → `GET /as-of` → `POST /compare` → `POST /citations/verify` | Gói Free & Paid (`as_of_date`: `2026-01-01`, so sánh `2025-01-01` → `2026-01-01`) |
| **2. E-Invoice & Accounting Compliance (`Hóa đơn điện tử`)** | Hóa đơn điện tử khởi tạo từ máy tính tiền (`vn/nd/2020/123-nd-cp/art-10/cl-2`) | `GET /article` → `POST /effectiveness` → `POST /related` → `POST /compliance/obligations` | Bước 1–3 Free & Paid; Bước 4 (`checkObligations`) gói Paid (`period_ym`: `2026-07`) |
| **3. Labor & Social Insurance HR Check (`Lao động & BHXH`)** | Hợp đồng lao động & BHXH bắt buộc (`41/2024/QH15`) | `POST /search` → `POST /wiki/topics` (`get_wiki_topic`) → `POST /effectiveness` → `POST /citations/verify` | Gói Free & Paid (`as_of_date`: `2026-01-01`; tra cứu Wiki rồi xác minh lại điều khoản gốc) |
| **4. Legal Watch & Change Monitoring (`Theo dõi biến động pháp luật`)** | Theo dõi văn bản mới & vòng đời webhook | `POST /recent-changes` → `POST /watch/subscriptions` → `GET /watch/subscriptions` → `DELETE /watch/subscriptions/{id}` | Bước 1 Free & Paid; Bước 2–4 gói Paid (thao tác ghi cần quyền khác viewer; dùng URL mẫu `https://example.com/webhooks/dos-law`) |
| **5. Business Risk & Invoice Vendor Audit (`Rủi ro doanh nghiệp & Hóa đơn`)** | Rà soát MST người bán & rủi ro hóa đơn điện tử | `GET /entitlements` → `POST /risk/lookup` → `POST /risk/invoice-check` → `POST /risk/watchlist` | Bước 1 Free & Paid; Bước 2–4 gói Paid (Bước 4 cần quyền ghi) |
| **6. Import/Export HS Code & FTA Tariff Comparison (`Mã HS & Thuế quan FTA`)** | Tra cứu mã HS, so sánh thuế MFN/EVFTA/ATIGA & xác minh Nghị định `26/2023/NĐ-CP` | `GET /hs-codes` → `GET /hs-codes/{code}` → `POST /hs-codes/calculate` → `POST /citations/verify` | Gói Free & Paid (`as_of`: `2026-01-01`, mã HS `09012110`, so sánh EVFTA và MFN). *Không phải tư vấn pháp lý, không phải tư vấn thuế và không phải tư vấn chuyên môn.* |
| **7. Administrative Procedures & Legal-Basis Drift Audit (`Thủ tục hành chính TTHC`)** | Tra cứu TTHC từ Cổng DVCQG (`https://dichvucong.gov.vn/`), thành phần hồ sơ, lệ phí & kiểm toán cảnh báo biến động căn cứ pháp lý (`59/2020/QH14`) | `GET /procedures` → `GET /procedures/{codeOrSlug}` → `POST /effectiveness` → `POST /citations/verify` | Gói Free & Paid (`as_of_date`: `2026-01-01`, mã TTHC `1.000123`, Luật Doanh nghiệp `59/2020/QH14`). *Không phải tư vấn pháp lý, không phải tư vấn thuế và không phải tư vấn chuyên môn.* |
| **8. Vietnam Real Estate & FinTech/AML Compliance (`Bất động sản & Thanh toán AML`)** | Luật Đất đai (`31/2024/QH15`), Luật Kinh doanh BĐS (`29/2023/QH15`), Luật Phòng chống rửa tiền (`14/2022/QH15`) & Thanh toán không dùng tiền mặt (`52/2024/NĐ-CP`) | `POST /citations/verify` → `POST /effectiveness` → `POST /compliance/impact` → `POST /risk/lookup` | Bước 1–2 Free & Paid; Bước 3–4 gói Paid (`date_a`: `2024-01-01` ≤ `date_b`: `2026-07-01`, `as_of_date`: `2026-07-01`, tra cứu MST bằng POST JSON). *Không phải tư vấn pháp lý, không phải tư vấn thuế và không phải tư vấn chuyên môn.* |
| **9. Vietnam Healthcare/Cosmetics DVCQG & E-Commerce Tax (`Y tế/Mỹ phẩm & Thuế TMĐT`)** | Mỹ phẩm/Thực phẩm/TTBYT (`06/2011/TT-BYT`, `15/2018/NĐ-CP`, `98/2021/NĐ-CP`), mã DVCQG chuẩn `#545` (`2.002043` Đăng ký DN / `1.001193` Khai sinh / `1.004602` Lữ hành quốc tế) & Thuế sàn TMĐT (`252/2026/NĐ-CP` Chương III Điều 44 từ `2026-07-01`, thay thế `117/2025/NĐ-CP` trước `2026-07-01`, cùng Luật TMĐT `122/2025/QH15` & NĐ `248/2026/NĐ-CP` Điều 53 chuyển tiếp đến `2027-06-30`) | `GET /procedures/{codeOrSlug}` → `GET /hs-codes/{code}` → `POST /citations/verify` → `POST /risk/invoice-check` | Bước 1–3 Free & Paid; Bước 4 gói Paid (`as_of_date`: `2026-07-01`, mã TTHC `2.002043`, mã HS `33049930`, ngưỡng không dùng tiền mặt `5.000.000 VNĐ`). *Không phải tư vấn pháp lý, không phải tư vấn y tế, không phải tư vấn thuế và không phải tư vấn chuyên môn.* |

> **Cách chạy một bộ kịch bản:**
> - **Postman:** Chọn thư mục con bất kỳ trong **Scenarios** và nhấn **Run folder** trên Collection Runner. Ở Kịch bản 4, Bước 2 tự động lưu `subscription_id` vào biến collection `watch_subscription_id` để Bước 4 xóa đúng subscription vừa tạo (hãy thay `https://example.com/webhooks/dos-law` ở Bước 2 bằng endpoint HTTPS của bạn trước khi chạy live).
> - **Insomnia:** Chạy lần lượt các bước `01` → `04` trong thư mục kịch bản tương ứng. Ở Kịch bản 4, cập nhật biến `watch_subscription_id` trong **Base Environment** bằng `subscription_id` nhận được từ Bước 2 hoặc Bước 3 trước khi chạy Bước 4.
> - **Bruno CLI:** Chạy trực tiếp một thư mục kịch bản (Bước 2 của Kịch bản 4 tự động lưu `watch_subscription_id` qua `vars:post-response` để Bước 4 dọn dẹp):
>   ```bash
>   bru run scenarios/01-vat-tax-transitions --env production --env-var api_key="dos_sk_<your_key>"
>   ```
>   *(Trước khi chạy Kịch bản 4 với khóa Paid thật, hãy thay `https://example.com/webhooks/dos-law` ở Bước 2 bằng endpoint HTTPS của bạn.)*

---

## Tái sinh & Kiểm tra đồng bộ OpenAPI v1

Toàn bộ tệp trong `collections/postman/`, `collections/insomnia/` và `collections/bruno/` được sinh tất định bởi [`scripts/generate-collections.mjs`](../scripts/generate-collections.mjs) từ [`docs/openapi-v1.yaml`](../docs/openapi-v1.yaml):

```bash
# Tái sinh cả 3 bộ sưu tập từ docs/openapi-v1.yaml
node scripts/generate-collections.mjs

# Kiểm tra không lệch (zero drift) so với docs/openapi-v1.yaml (chạy tự động trong CI qua validate-specs.mjs)
node scripts/generate-collections.mjs --check

# Chạy kiểm tra toàn bộ spec, đồng bộ collection và vệ sinh bí mật
node scripts/validate-specs.mjs
```
