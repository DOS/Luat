# Bộ sưu tập API Client (`law.dos.ai`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

Bộ sưu tập sẵn sàng import cho **Postman**, **Insomnia** và **Bruno**, được sinh tất định (*deterministic*) từ [`docs/openapi-v1.yaml`](../docs/openapi-v1.yaml) (bao gồm đầy đủ **19 thao tác REST v1** và **`GET /openapi.json`** = **20 request** chia theo 5 nhóm nghiệp vụ).

---

## Danh sách bộ sưu tập

| Công cụ | Tệp / Thư mục | Định dạng | Biến môi trường mặc định |
|---|---|---|---|
| **Postman** | [`postman/law-dos-ai-v1.postman_collection.json`](./postman/law-dos-ai-v1.postman_collection.json) | Postman Collection v2.1.0 | Biến collection `base_url` (`https://law.dos.ai`) và `api_key` (rỗng) |
| **Insomnia** | [`insomnia/law-dos-ai-v1.insomnia.json`](./insomnia/law-dos-ai-v1.insomnia.json) | Insomnia Export v4 | `Base Environment` với `base_url` (`https://law.dos.ai`) và `api_key` (rỗng) |
| **Bruno** | [`bruno/`](./bruno/bruno.json) | Thư mục `.bru` chuẩn Git + `bruno.json` | [`bruno/environments/production.bru`](./bruno/environments/production.bru) (`base_url`, bí mật `api_key`) |

---

## Hướng dẫn Import nhanh & Cài đặt `api_key`

Tất cả bộ sưu tập đều đặt sẵn `base_url` là `https://law.dos.ai` và để trống/bí mật `api_key` để không bao giờ lộ khóa thật trong Git.

### 1. Postman
1. Mở Postman → chọn **Import** → kéo thả [`postman/law-dos-ai-v1.postman_collection.json`](./postman/law-dos-ai-v1.postman_collection.json) (hoặc dán raw GitHub URL).
2. Mở collection **DOS Legal Core API (law.dos.ai / Luat.app)** → tab **Variables**.
3. Giữ nguyên `base_url` là `https://law.dos.ai`, dán khóa `dos_sk_...` vào cột **Current value** của biến `api_key` rồi lưu. (Điền ở **Current value** giúp khóa chỉ lưu cục bộ trên máy bạn.)
4. Chạy thử **Discovery → Get OpenAPI Spec** (không cần khóa) hoặc bất kỳ endpoint `/v1/*` nào.

### 2. Insomnia
1. Mở Insomnia → chọn **Create / Import** → **From File** và chọn [`insomnia/law-dos-ai-v1.insomnia.json`](./insomnia/law-dos-ai-v1.insomnia.json).
2. Mở **Base Environment** ở góc trên bên trái.
3. Kiểm tra `base_url` là `https://law.dos.ai` và điền khóa `dos_sk_...` vào `api_key` (hoặc tạo sub-environment riêng tư ghi đè `api_key`).
4. Mọi request `/v1/*` tự động gắn header `Authorization: Bearer {{ _.api_key }}`, riêng **Discovery → Get OpenAPI Spec** gọi không cần xác thực.

### 3. Bruno (Ứng dụng Desktop & CLI)
1. Mở Bruno → chọn **Open Collection** → trỏ trực tiếp tới thư mục [`collections/bruno`](./bruno/bruno.json) trong repo.
2. Chọn môi trường **`production`** ở góc trên bên phải (`environments/production.bru`).
3. Nhấn **Configure** trên môi trường `production` và nhập khóa `dos_sk_...` vào biến bí mật **`api_key`** (được Bruno mã hóa lưu cục bộ, không ghi ngược vào Git).
4. Hoặc chạy trực tiếp bằng Bruno CLI:
   ```bash
   bru run --env production --env-var api_key="dos_sk_<your_key>"
   ```

---

## Phân nhóm Endpoint (20 Request)

| Nhóm thư mục | Các endpoint | Xác thực & Gói dịch vụ |
|---|---|---|
| **Discovery** | `GET /openapi.json` | Công khai (không cần xác thực, tải đặc tả OpenAPI 3.1.0) |
| **Laws & Bitemporal** | `POST /v1/laws/search`, `GET /v1/laws/article`, `GET /v1/laws/as-of`, `POST /v1/laws/effectiveness`, `POST /v1/laws/compare`, `POST /v1/laws/related`, `POST /v1/laws/recent-changes`, `GET /v1/laws/catalog` | Bearer `{{api_key}}` — Gói Free & Paid |
| **Citations & Wiki** | `POST /v1/wiki/topics`, `GET /v1/wiki/topics/{slug}`, `POST /v1/citations/verify` | Bearer `{{api_key}}` — Gói Free & Paid |
| **Compliance & Watch** | `POST /v1/compliance/obligations`, `POST /v1/watch/subscriptions`, `GET /v1/watch/subscriptions`, `DELETE /v1/watch/subscriptions/{id}` | Bearer `{{api_key}}` — Gói Paid (thao tác ghi yêu cầu quyền khác viewer) |
| **Feedback & Annotations** | `POST /v1/feedback`, `GET /v1/annotations`, `POST /v1/annotations`, `DELETE /v1/annotations/{id}` | Bearer `{{api_key}}` — Gói Paid (thao tác ghi yêu cầu quyền khác viewer) |

> **Lưu ý về tham số tùy chọn & bảo mật:**
> - Các tham số query tùy chọn chưa có giá trị mặc định đang bật (như `locale` ở `/v1/laws/as-of`, `as_of_date`/`status`/`issuer`/`year`/`scope`/`province` ở `/v1/laws/catalog`, hay `include_stale` ở `/v1/wiki/topics/{slug}`) đều được điền sẵn mẫu hợp lệ ở trạng thái tắt (*disabled*) để request chạy được ngay và có thể bật lên chỉ với một cú nhấp chuột. Lưu ý không kết hợp `province` với `scope=central` (sẽ trả về lỗi `400`).
> - **Cách ly tổ chức (`tenant_org_id`):** Quyền sở hữu tổ chức luôn được gắn phía server từ khóa `dos_sk_...` hoặc `DOS.Me` SSO JWT (xem [`docs/authentication.md`](../docs/authentication.md)). Không bao giờ truyền `tenant_org_id` trong body của `POST /v1/watch/subscriptions` hoặc bất kỳ request nào.
> - **Vệ sinh bí mật:** Không bao giờ commit khóa `dos_sk_...` thật vào `collections/` hoặc bất kỳ tệp nào trong kho mã nguồn.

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
