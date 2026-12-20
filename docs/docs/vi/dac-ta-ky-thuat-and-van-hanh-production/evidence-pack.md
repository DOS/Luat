# Đặc tả EvidencePack, Mã lỗi & Webhook

> **Ngôn ngữ / Language:** Tiếng Việt | [English](../../../../specs/evidence-pack.md)

> **JSON Schema:** [`evidence-pack.schema.json`](../../../../specs/evidence-pack.schema.json) · [`webhook-events.schema.json`](../../../../specs/webhook-events.schema.json) **Trạng thái:** `v1.0.0` (Đồng bộ với `packages/luat-contracts`, `Apache-2.0`).

Mọi phản hồi truy xuất và kiểm chứng từ `https://api.dos.ai` (`https://api.dos.ai/v1/law` cho REST v1 và `https://api.dos.ai/mcp/law` cho `MCP 2025-03-26`) đều trả về một **`EvidencePack`** có cấu trúc chặt chẽ thay vì đoạn văn bản tự do thiếu căn cứ.

***

## 1. Ví dụ `EvidencePack` chuẩn (kèm các trường mở rộng tùy chọn)

```json
{
  "query_as_of_date": "2025-12-31",
  "answer_mode": "knowledge",
  "confidence": "high",
  "evidence": [
    {
      "node_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
      "version_id": "01950000-0000-7000-8000-000000000001",
      "doc_number": "123/2020/ND-CP",
      "quality_tier": "gold",
      "effectiveness_at_date": "effective",
      "valid_range": ["2022-07-01", "2026-07-01"],
      "excerpt": "Ký hiệu mẫu số hóa đơn, ký hiệu hóa đơn, số hóa đơn theo quy định tại Điều 10.",
      "official_url": "https://vanban.chinhphu.vn/default.aspx?pageid=27160&docid=201371",
      "related_modifications": [
        {
          "relation_type": "replaced_by",
          "target_doc": "254/2026/ND-CP",
          "target_uri": "vn/nd/2026/254-nd-cp",
          "effective_from": "2026-07-01"
        }
      ],
      "title": "Nghị định quy định về hóa đơn, chứng từ",
      "doc_type": "nd",
      "doc_type_label": "Nghị định",
      "issuer": "Chính phủ",
      "issued_date": "2020-10-19",
      "effective_date": "2022-07-01",
      "domains": ["tax", "einvoice"],
      "breadcrumb": "Chương II > Mục 1 > Điều 10 > Khoản 2",
      "highlights": [
        { "start": 0, "end": 23 }
      ],
      "jurisdiction_scope": "central",
      "province_code": null,
      "province_name": null
    }
  ],
  "wiki_context": [
    {
      "page_id": "01950000-0000-7000-8000-000000000099",
      "slug": "hoa-don-dien-tu",
      "title": "Hóa đơn điện tử theo NĐ 123/2020/NĐ-CP",
      "as_of_date": "2025-12-31",
      "verification_status": "verified",
      "summary_excerpt": "Quy định nội dung hóa đơn điện tử...",
      "source_version_ids": ["01950000-0000-7000-8000-000000000001"]
    }
  ],
  "warnings": [
    "Document 123/2020/ND-CP expired on 2026-07-01; valid for requested 2025 period."
  ]
}
```

### Các trường bắt buộc của `EvidencePack`

* `query_as_of_date` (`YYYY-MM-DD`): ngày pháp lý được đánh giá cho phản hồi.
* `answer_mode` (`"knowledge" | "execution"`): chế độ an toàn của agent.
* `confidence` (`"high" | "medium" | "insufficient_evidence"`): mức độ tin cậy có căn cứ.
* `evidence` (`EvidenceItem[]`): danh sách có thứ tự các điều khoản gốc hậu thuẫn câu trả lời.
* `wiki_context` (`WikiContextItem[]`, mặc định `[]`): tóm tắt Legal Wiki phái sinh gắn chặt `source_version_ids`.
* `warnings` (`string[]`, mặc định `[]`): cảnh báo về thời hiệu, tầng dữ liệu (`silver`), xung đột hoặc thiếu bằng chứng.

***

## 2. Cấu trúc `EvidenceItem` & 12 trường mở rộng tùy chọn

Mỗi phần tử trong `evidence` luôn có 9 trường bắt buộc (`node_uri`, `version_id`, `doc_number`, `quality_tier`, `effectiveness_at_date`, `valid_range`, `excerpt`, `official_url`, `related_modifications`) và có thể mang thêm 12 trường hiển thị & phạm vi địa bàn tùy chọn (giữ tương thích ngược hoàn toàn với payload `EvidenceItem` tối giản):

| Trường tùy chọn      | Kiểu dữ liệu                                              | Mô tả                                                                                                                            |
| -------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `title`              | `string`                                                  | Tên hiển thị đầy đủ của văn bản được trích dẫn                                                                                   |
| `doc_type`           | `string`                                                  | Mã loại văn bản chuẩn (ví dụ: `luat`, `nd`, `tt`)                                                                                |
| `doc_type_label`     | `string`                                                  | Nhãn tiếng Việt của loại văn bản (ví dụ: `Luật`, `Nghị định`, `Thông tư`)                                                        |
| `issuer`             | `string`                                                  | Cơ quan ban hành (ví dụ: `Quốc hội`, `Chính phủ`, `Bộ Tài chính`)                                                                |
| `issued_date`        | `string \| null`                                          | Ngày ban hành (`YYYY-MM-DD`) hoặc `null` nếu chưa có                                                                             |
| `effective_date`     | `string \| null`                                          | Ngày có hiệu lực ban đầu (`YYYY-MM-DD`) hoặc `null` nếu chưa có                                                                  |
| `domains`            | `string[]`                                                | Danh sách slug lĩnh vực pháp lý của văn bản                                                                                      |
| `breadcrumb`         | `string`                                                  | Chuỗi phân cấp cấu trúc dễ đọc (ví dụ: `Chương II > Mục 1 > Điều 10 > Khoản 2`)                                                  |
| `highlights`         | `ExcerptHighlight[]`                                      | Danh sách đoạn khớp `{ start: int >= 0, end: int >= 1 }` (chỉ số ký tự nửa mở `[start, end)` trong `excerpt`, với `end > start`) |
| `jurisdiction_scope` | `DocumentJurisdictionScope` (`"central" \| "provincial"`) | Phạm vi ban hành của văn bản: trung ương (`central`) hoặc địa phương (`provincial`)                                              |
| `province_code`      | `VietnamProvinceCode \| null`                             | Slug tỉnh/thành phố chuẩn (64 mã `VietnamProvinceCode`: 63 tỉnh/thành hiện hành + mã lịch sử `ha-tay`) hoặc `null`               |
| `province_name`      | `string \| null`                                          | Tên hiển thị tỉnh/thành phố bằng tiếng Việt (chuỗi không rỗng) hoặc `null`                                                       |

> **Ràng buộc lọc phạm vi & tỉnh/thành (`scope` / `province`):** Trên `POST /v1/law/search`, công cụ MCP `search_laws` và `GET /v1/law/catalog`, `scope` nhận `"central" | "provincial" | "all"`, còn `province` (`1..120` ký tự, nhận slug chuẩn trong 64 mã hoặc tên/bí danh tỉnh thành được phân giải phía server) **không được kết hợp với `scope="central"`** (sẽ trả về lỗi `400`).

***

## 3. Tách biệt An toàn cho Agent (`knowledge` vs `execution`)

DOS Legal Core tách bạch nghiêm ngặt giữa nghiên cứu/hỏi đáp và hành động nghiệp vụ có rủi ro cao:

| Tiêu chí                                          | Chế độ `knowledge` (Hỏi đáp, Nghiên cứu)                                         | Chế độ `execution` (Tính thuế, Kê khai, Hợp đồng)                           |
| ------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **Kho dữ liệu được phép**                         | `gold` (ưu tiên) + `silver` (luôn gắn cờ cảnh báo kiểm chứng)                    | **CHỈ dùng `gold` + Quy tắc tất định `human_approved`**                     |
| **Legal Wiki phái sinh**                          | Được phép (luôn gắn `source_version_ids`)                                        | Chỉ dùng để khám phá; mọi phép tính BẮT BUỘC chạy quy tắc tất định đã duyệt |
| **Khi không chắc chắn (`insufficient_evidence`)** | Cảnh báo người dùng, nêu phiên bản xung đột/sắp hết hiệu lực, dẫn `official_url` | **Fail-closed:** dừng thực thi tự động và chuyển chuyên gia rà soát         |

***

## 4. Phong bì Lỗi chuẩn (`LawApiError` — 13 mã `LawErrorCode`)

Mọi phản hồi REST khác `2xx` đều trả về cấu trúc `{ "error": { "type"?: "...", "code": "...", "message": "...", "request_id"?: "..." } }` (trong đó `specs/evidence-pack.schema.json` quy định `code`, `message`, `request_id?`, còn gateway thương mại có thể đính kèm thêm `type` như `invalid_request_error`, `permission_error`, `insufficient_quota`, `rate_limit_error`, `server_error`):

1. `INVALID_URI` — Canonical URI sai định dạng hoặc sai thứ tự độ sâu cấu trúc
2. `INVALID_DATE_RANGE` — Ngày hoặc khoảng ngày không hợp lệ
3. `NOT_FOUND` — Không tìm thấy văn bản, nút cấu trúc hoặc tài nguyên
4. `INSUFFICIENT_EVIDENCE` — Không đủ dữ liệu pháp lý có căn cứ để kết luận
5. `EXECUTION_GATE_BLOCKED` — Bị chặn fail-closed ở chế độ `execution`
6. `UNAUTHORIZED` — Thiếu hoặc sai API key / phiên đăng nhập
7. `FORBIDDEN_REVIEWER_ROLE` — Thiếu quyền ghi ở cấp tổ chức (ví dụ vai trò `viewer`)
8. `SSRF_BLOCKED` — `webhook_url` vi phạm HTTPS-only hoặc quy tắc chống SSRF egress
9. `WEBHOOK_REPLAY_EXPIRED` — Timestamp webhook vượt quá cửa sổ ±5 phút
10. `WEBHOOK_SIGNATURE_INVALID` — Chữ ký HMAC-SHA256 hoặc header `X-DOS-Legal-*` không hợp lệ
11. `RATE_LIMITED` — Vượt giới hạn RPM / hạn mức ngày (xem `Retry-After`)
12. `AI_DISABLED` — HTTP `503` / tính năng bị tắt khi trợ lý AI hoặc khả năng sinh nội dung AI đang tắt cho tenant hoặc môi trường
13. `INTERNAL_ERROR` — Lỗi máy chủ nội bộ (tham chiếu `request_id` / header `X-Request-Id` khi hỗ trợ)

***

## 5. Đặc tả Sự kiện Webhook (`WebhookEvent` — Flat Discriminated Union)

Theo [`specs/webhook-events.schema.json`](../../../../specs/webhook-events.schema.json), payload webhook là hợp nhất phân biệt phẳng (`oneOf` 2 nhánh) dựa trên trường `event_type`:

### Nhánh 1: `ObligationImpactedWebhookEvent` (`event_type: "legal.obligation.impacted"`)

* **Trường bắt buộc:** `event_type`, `delivery_id` (UUID khớp `X-DOS-Legal-Delivery-Id`), `occurred_at` (ISO 8601 `date-time`), `domains` (`string[]`, tối thiểu 1 phần tử), `effective_from` (`YYYY-MM-DD`), `affected_entity_profiles` (`string[]`), `gold_verified` (`boolean`).
* **Trường tùy chọn:** `doc_uri` (Canonical Document URI), `doc_number`.

### Nhánh 2: `StandardLegalWebhookEvent`

* **`event_type` thuộc một trong 4 giá trị:**
  * `legal.document.published`
  * `legal.document.amended`
  * `legal.document.repealed`
  * `legal.wiki.stale`
* **Trường bắt buộc:** `event_type`, `delivery_id` (UUID), `occurred_at` (ISO 8601 `date-time`).
* **Trường tùy chọn:** `doc_uri`, `doc_number`, `domains` (mặc định `[]`), `effective_from` (`YYYY-MM-DD`), `preliminary` (`boolean`, mặc định `true` cho đến khi hàng đợi rà soát bởi con người xác nhận), `summary` (`string`).

Cả `@dos.ai/law` (`WebhookEvent`) và `dos-law` (`WebhookEvent`) đều định nghĩa kiểu đồng bộ 1:1 với hai nhánh trên. Xem hướng dẫn xác minh chữ ký HMAC-SHA256 tại [`./authentication.md`](../bat-dau-cho-lap-trinh-vien/authentication.md).
