# Xác thực & Bảo mật Webhook

> **Ngôn ngữ / Language:** Tiếng Việt | [English](../../../authentication.md)

## 1. Xác thực bằng API Key (`dos_sk_...`)

Cả REST API (`https://api.dos.ai/v1/law/*`; Beta: `https://beta-api.dos.ai/v1/law/*`) và điểm cuối Streamable HTTP MCP (`https://api.dos.ai/mcp/law`; Beta: `https://beta-api.dos.ai/mcp/law`) đều xác thực caller bằng **1 API key `DOS.AI` (`dos_sk_...`) thống nhất trên cùng tên miền gốc `api.dos.ai`** cho toàn bộ hệ sinh thái DOS (thay thế tên miền cũ `law.dos.ai`) qua cơ chế HTTP Bearer:

```http
Authorization: Bearer dos_sk_<your_key>
```

* Mỗi API key được gắn với tổ chức `DOS.AI` của bạn (`tenant_org_id`), hạch toán theo ví credit `DOS.AI` và áp dụng giới hạn tần suất theo gói dịch vụ.
* **Gắn kết thuê bao phía server (Tenant Binding):** Giá trị `tenant_org_id` luôn được suy xuất phía server từ API key đã xác thực hoặc claim của gateway `DOS.Me`. Không bao giờ truyền `tenant_org_id` trong body request.
* **Vệ sinh bí mật (Secret Hygiene):** Không bao giờ ghi log, in ra stdout hoặc commit key `dos_sk_...` thật hay khóa bí mật ký webhook vào mã nguồn, ticket hay tài liệu.

***

## 2. Đăng nhập Web Portal (`DOS.Me` SSO) & Phạm vi Tổ chức

* `https://luat.app` sử dụng `DOS.Me` SSO cho các tính năng có xác thực của người dùng (bookmark cô lập theo tenant, ghi chú riêng từng điều khoản, danh sách theo dõi và chế độ nhúng trong `An Nhan` và `Ludy`). Tra cứu công khai hoạt động ẩn danh ở gói Free mà không làm lộ bất kỳ dữ liệu riêng tư nào của tenant.
* `https://api.dos.ai` chấp nhận **cả** API key `DOS.AI` (`dos_sk_...`) và `DOS.Me` SSO JWT (được xác minh theo tư cách thành viên tổ chức đang hoạt động qua `active_org_id`). Caller có vai trò chỉ xem (`viewer`) trong tổ chức sẽ nhận lỗi `403 organization_write_forbidden` khi gọi các endpoint ghi (`POST /v1/law/watch/subscriptions`, `DELETE /v1/law/watch/subscriptions/{id}`, `POST /v1/law/feedback`, `POST /v1/law/annotations`, `DELETE /v1/law/annotations/{id}`, hoặc công cụ MCP `subscribe_changes`).

***

## 3. Các gói thương mại, Giới hạn tần suất & Xử lý lỗi Gateway

Gateway pháp lý trên `https://api.dos.ai/v1/law` áp dụng 4 gói quyền thương mại (`free`, `usage_based_cloud`, `enterprise`, `private_deployment`) và cung cấp tài liệu OpenAPI 3.1.0 khớp host tại `GET /v1/law/openapi.json` (`https://api.dos.ai/v1/law/openapi.json`, gồm **29 thao tác trên 26 đường dẫn** ở OpenAPI v1):

| Khả năng                                                                                                                                                                                                                                         | Gói `free`                                                   | Gói `usage_based_cloud` / `enterprise` / `private_deployment`       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ | ------------------------------------------------------------------- |
| **11 thao tác REST v1 chỉ đọc** (`/v1/law/catalog`, `/v1/law/search`, `/v1/law/article`, `/v1/law/as-of`, `/v1/law/effectiveness`, `/v1/law/compare`, `/v1/law/related`, `/v1/law/recent-changes`, `/v1/law/wiki/*`, `/v1/law/citations/verify`) | Được phép (chịu giới hạn RPM & hạn mức ngày)                 | Được phép (tính phí theo mức dùng / hợp đồng)                       |
| **9 công cụ MCP chỉ đọc** (`search_laws` tới `verify_citation`)                                                                                                                                                                                  | Được phép (gọi đơn lẻ; gọi batch nhiều công cụ cần nâng cấp) | Được phép (JSON-RPC batch tối đa `20` request)                      |
| **8 thao tác REST trả phí / theo tenant** (`/v1/law/compliance/obligations`, `/v1/law/watch/subscriptions*`, `/v1/law/feedback`, `/v1/law/annotations*`)                                                                                         | `402 Payment Required` (`tier_entitlement_required`)         | Được phép (các tuyến ghi yêu cầu vai trò tổ chức không phải viewer) |
| **2 công cụ MCP trả phí / theo tenant** (`check_obligations`, `subscribe_changes`)                                                                                                                                                               | `402 Payment Required` (`tier_entitlement_required`)         | Được phép                                                           |

### Định dạng lỗi Gateway & Các Header Retry

Lỗi từ gateway thương mại dùng phong bì JSON có cấu trúc cùng các header truy vết và chờ thử lại chuẩn:

```json
{
  "error": {
    "type": "rate_limit_error",
    "code": "rate_limit_exceeded",
    "message": "Law API tier rate limit exceeded. Please retry after reset."
  }
}
```

* **`402 Payment Required`** (`type: "insufficient_quota"`, các mã gateway như `tier_entitlement_required`, `free_tier_disabled`, `free_tier_batch_requires_upgrade`): nâng cấp gói hoặc nạp credit tại `https://app.dos.ai/billing`.
* **`429 Too Many Requests`** (`type: "rate_limit_error"`, các mã gateway như `rate_limit_exceeded`, `free_daily_limit_exceeded`): kiểm tra `Retry-After` (tính bằng giây), `X-RateLimit-Limit` và `X-RateLimit-Remaining` trước khi thử lại.
* **`503 Service Unavailable`** (`type: "server_error"`, ví dụ `law_proxy_unconfigured`, `law_billing_unavailable`): gián đoạn hạ tầng hoặc billing tạm thời; thử lại với exponential backoff.
* **`503 Service Unavailable` / Tắt tính năng AI (`code: "AI_DISABLED"` trong `LawErrorCode`):** trả về khi trợ lý AI hoặc tính năng sinh nội dung AI đang bị tắt cho tenant hoặc môi trường; khác với sự cố proxy/billing tạm thời, việc retry liên tục sẽ không thành công cho tới khi tính năng AI được bật lại.
* **Tự động retry an toàn trong SDK (`@dos.ai/law` & `dos-law`):** Các lời gọi REST/MCP chỉ đọc (lũy đẳng) tự động retry có giới hạn (`maxRetries` / `max_retries` mặc định `2`, tối đa `5`) đối với HTTP `429` (tôn trọng header `Retry-After` nếu không vượt ngưỡng `retryMaxDelayMs` / `retry_max_delay` mặc định `10s`) và HTTP `503` (backoff lũy thừa). Các lời gọi ghi (`subscribeChanges` / `subscribe_changes`, `submitFeedback` / `submit_feedback`, `createAnnotation` / `create_annotation`) **không bao giờ** tự động retry.
* **`X-Request-Id`:** luôn ghi nhận và đính kèm header này khi báo cáo sự cố. Cả `@dos.ai/law` (`DosLawApiError.requestId`, `.errorType`, `.retryAfterSeconds`) và `dos-law` (`DosLawApiError.request_id`, `.error_type`, `.retry_after_seconds`) đều tự động trích xuất các trường này.

***

## 4. Toàn bộ 13 mã lỗi chuẩn `LawErrorCode`

Định nghĩa trong [`specs/evidence-pack.schema.json`](../../../../specs/evidence-pack.schema.json) và [`docs/openapi-v1.yaml`](../../../openapi-v1.yaml) (chi tiết cấu trúc `LawApiError` xem thêm tại [`./evidence-pack.md`](../dac-ta-ky-thuat-and-van-hanh-production/evidence-pack.md)):

| Mã lỗi (`LawErrorCode`)     | Ý nghĩa                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------------------ |
| `INVALID_URI`               | Canonical URI không đúng ngữ pháp hoặc vi phạm thứ tự độ sâu cấu trúc                            |
| `INVALID_DATE_RANGE`        | Tham số ngày (`as_of_date`, `date_a`, `date_b`, `since_date`, `period_ym`) không hợp lệ          |
| `NOT_FOUND`                 | Không tìm thấy văn bản, điều khoản, chủ đề Wiki hoặc tài nguyên theo tenant                      |
| `INSUFFICIENT_EVIDENCE`     | Không đủ bằng chứng pháp lý đạt chuẩn để đưa ra kết luận có căn cứ                               |
| `EXECUTION_GATE_BLOCKED`    | Tác vụ ở chế độ `execution` bị chặn fail-closed do thiếu quy tắc `human_approved` gắn nguồn Gold |
| `UNAUTHORIZED`              | Thiếu, sai hoặc hết hạn API key (`dos_sk_...`) / `DOS.Me` JWT                                    |
| `FORBIDDEN_REVIEWER_ROLE`   | Vai trò chỉ xem (`viewer`) hoặc thiếu quyền thực hiện thao tác ghi theo tổ chức                  |
| `SSRF_BLOCKED`              | `webhook_url` bị chặn do không dùng `https://` hoặc trỏ tới IP nội bộ / cloud metadata           |
| `WEBHOOK_REPLAY_EXPIRED`    | Timestamp webhook (`X-DOS-Legal-Timestamp`) nằm ngoài cửa sổ chống phát lại ±5 phút              |
| `WEBHOOK_SIGNATURE_INVALID` | Chữ ký HMAC-SHA256 hoặc bộ header `X-DOS-Legal-*` không hợp lệ / bị trùng lặp                    |
| `RATE_LIMITED`              | Vượt quá giới hạn tần suất (RPM hoặc hạn mức ngày); kiểm tra `Retry-After`                       |
| `AI_DISABLED`               | HTTP `503` — tính năng trợ lý AI hoặc sinh nội dung AI đang bị tắt cho tenant hoặc môi trường    |
| `INTERNAL_ERROR`            | Lỗi nội bộ phía máy chủ (đính kèm `X-Request-Id` / `request_id` khi liên hệ hỗ trợ)              |

***

## 5. Xác minh Legal Watch Webhook (`HMAC-SHA256`)

Khi bạn đăng ký theo dõi Legal Watch qua `subscribe_changes` (MCP) hoặc `POST /v1/law/watch/subscriptions` (REST):

1. `api.dos.ai` cấp **một khóa bí mật HMAC-SHA256 có độ entropy cao duy nhất** (`signing_secret_once`, độ dài `>= 32` ký tự) và trả về **chỉ một lần** ngay lúc tạo subscription.
2. Khóa bí mật được lưu trữ mã hóa khi nghỉ (encrypted at rest) và có thể xoay vòng không gây gián đoạn.
3. `webhook_url` BẮT BUỘC dùng `https://` và được bảo vệ phía server chống SSRF egress (chặn địa chỉ loopback, dải mạng riêng RFC 1918, link-local và địa chỉ cloud metadata).

### Các Header khi giao Webhook

Mỗi request `POST` gửi webhook mang theo 3 header đơn trị (BẮT BUỘC từ chối nếu phát hiện header `X-DOS-Legal-*` bị trùng lặp):

| Header                    | Mô tả                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------- |
| `X-DOS-Legal-Timestamp`   | Số nguyên dương Unix epoch (giây) tại thời điểm ký request.                                 |
| `X-DOS-Legal-Delivery-Id` | Khóa lũy đẳng dạng UUID hợp lệ, duy nhất cho mỗi lần gửi logic (dùng để chống xử lý trùng). |
| `X-DOS-Legal-Signature`   | `v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_request_body>"))>`                           |

### Ví dụ Payload phẳng (`legal.obligation.impacted`)

Payload webhook tuân theo cấu trúc discriminated union phẳng dựa trên `event_type` (xem [`specs/webhook-events.schema.json`](../../../../specs/webhook-events.schema.json)):

```json
{
  "event_type": "legal.obligation.impacted",
  "delivery_id": "01950000-0000-7000-8000-000000000002",
  "occurred_at": "2026-12-10T02:00:00Z",
  "doc_uri": "vn/nd/2020/123-nd-cp",
  "doc_number": "123/2020/ND-CP",
  "domains": ["tax", "e-invoices"],
  "effective_from": "2026-07-01",
  "affected_entity_profiles": ["sme", "hkd"],
  "gold_verified": true
}
```

### Thuật toán xác minh (Bắt buộc)

Bên nhận webhook (receiver) BẮT BUỘC thực hiện đủ 7 bước:

1. Kiểm tra khóa bí mật đang cấu hình có độ dài tối thiểu `16` ký tự.
2. Từ chối nếu `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, hoặc `X-DOS-Legal-Signature` bị thiếu hoặc xuất hiện lặp lại nhiều lần.
3. Xác thực `X-DOS-Legal-Delivery-Id` đúng định dạng UUID.
4. Đọc **đúng từng byte nguyên văn của HTTP request body** trước khi parse JSON.
5. Parse `X-DOS-Legal-Timestamp` thành số nguyên dương Unix epoch và **từ chối** (`WEBHOOK_REPLAY_EXPIRED`) nếu lệch quá **cửa sổ chống phát lại ±5 phút (300 giây)**.
6. Tính `expected = "v1=" + hex(HMAC-SHA256(secret, f"{timestamp}.{raw_body}"))`.
7. So sánh `X-DOS-Legal-Signature` với `expected` theo **thời gian hằng số (constant-time)** (`crypto.timingSafeEqual` trong Node.js, `hmac.compare_digest` trong Python), từ chối nếu sai lệch bằng mã `WEBHOOK_SIGNATURE_INVALID`.

### Ví dụ TypeScript (`@dos.ai/law`)

```ts
import { assertValidWebhookSignature } from "@dos.ai/law";

const { deliveryId, timestamp } = assertValidWebhookSignature({
  secret: process.env.DOS_LEGAL_WEBHOOK_SECRET!,
  rawBody, // chuỗi UTF-8 hoặc Buffer nguyên văn chưa parse
  headers: req.headers,
  toleranceSeconds: 300, // mặc định ±5 phút
});
```

### Ví dụ Python (`dos-law` / `dos_law`)

```python
import os
from dos_law import assert_valid_webhook_signature

result = assert_valid_webhook_signature(
    secret=os.environ["DOS_LEGAL_WEBHOOK_SECRET"],
    raw_body=raw_body_bytes,  # bytes hoặc str nguyên văn chưa parse
    headers=request.headers,
    tolerance_seconds=300,  # mặc định ±5 phút
)
print(result.delivery_id, result.timestamp)
```

> Xem thêm receiver hoàn chỉnh chạy được ngay tại [`examples/typescript/webhook-receiver.ts`](../../../../examples/typescript/webhook-receiver.ts) và [`examples/python/webhook_receiver.py`](../../../../examples/python/webhook_receiver.py).
