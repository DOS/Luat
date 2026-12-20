# Giám sát Production, OpenTelemetry & SLO

> **Language / Ngôn ngữ:** [English](../../../observability.md) | Tiếng Việt **Mẫu khởi tạo OpenTelemetry Go không thư viện ngoài:** [`examples/observability-otel-go/`](../../../../examples/observability-otel-go/README.vi.md)

Tài liệu này quy định **quy ước ngữ nghĩa OpenTelemetry chuẩn (`dos.law.*`)**, **danh sách kiểm tra ẩn bí mật & bảo vệ dữ liệu cá nhân (PII)**, **chỉ tiêu SLO khuyến nghị**, **quy tắc cảnh báo PromQL**, và **kiến trúc pipeline Collector** cho các hệ thống tích hợp DOS Legal Core API:

* **REST v1 Gateway:** `https://api.dos.ai/v1/law` (Beta: `https://beta-api.dos.ai/v1/law`) — **29 thao tác**
* **Streamable HTTP MCP (`2025-03-26`):** `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`) — **16 công cụ**
* **Webhook Legal Watch:** Gói tin `POST` ký số HMAC-SHA256 kèm mã chống trùng lặp `X-DOS-Legal-Delivery-Id` — **7 loại sự kiện**

***

## 1. Quy Ước Ngữ Nghĩa OpenTelemetry Chuẩn (`dos.law.*`)

### 1.1 Thuộc Tính Tài Nguyên (Resource Attributes)

Mọi dịch vụ hoặc AI agent gọi DOS Legal API cần xuất các thuộc tính tài nguyên chuẩn sau:

| Thuộc tính                    | Ví dụ                      | Ghi chú                                                       |
| ----------------------------- | -------------------------- | ------------------------------------------------------------- |
| `service.name`                | `legal-compliance-service` | Tên dịch vụ gọi API                                           |
| `service.version`             | `1.4.0`                    | Phiên bản ứng dụng đang triển khai                            |
| `deployment.environment.name` | `production`               | `production`, `staging`, hoặc `development`                   |
| `dos.law.sdk.name`            | `doslaw-go`                | Định danh SDK (`doslaw-go`, `@dos.ai/law`, `dos-law-py`, ...) |
| `dos.law.sdk.version`         | `0.19.0`                   | Phiên bản SDK đang dùng                                       |

### 1.2 Thuộc Tính Span & Metric

Luôn kiểm soát chặt chẽ độ phân mảnh (cardinality) của nhãn metric Prometheus. Không bao giờ đưa slug văn bản, UUID, hoặc câu truy vấn người dùng vào nhãn metric — chỉ đặt mã tương quan (`dos.law.request_id`, `dos.law.delivery_id`) trên **span và log có cấu trúc**.

| Thuộc tính                    | Kiểu     | Span | Nhãn Metric | Giá trị cho phép / Ghi chú                                                                                                                  |
| ----------------------------- | -------- | ---- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `dos.law.surface`             | `string` | Có   | Có          | `rest`, `mcp`, `webhook`                                                                                                                    |
| `dos.law.operation`           | `string` | Có   | Có          | `operationId` chuẩn OpenAPI, tên công cụ MCP, hoặc `webhookDelivery`                                                                        |
| `http.route`                  | `string` | Có   | Có          | Mẫu route đã tham số hóa (ví dụ `/v1/law/wiki/topics/{slug}`, không dùng slug thật)                                                         |
| `http.response.status_code`   | `int`    | Có   | Có          | Mã HTTP (`200`, `400`, `401`, `402`, `429`, `503`, ...)                                                                                     |
| `dos.law.outcome`             | `string` | Có   | Có          | `ok`, `http_4xx`, `http_5xx`, `transport_error`, `accepted`, `signature_invalid`, `replay_expired`, `replay_duplicate`, `payload_too_large` |
| `dos.law.error.code`          | `string` | Có   | Tùy chọn    | Mã `LawErrorCode` chuẩn (ví dụ `EXECUTION_GATE_BLOCKED`, `AI_DISABLED`, `WEBHOOK_SIGNATURE_INVALID`)                                        |
| `dos.law.answer_mode`         | `string` | Có   | Có          | `knowledge`, `execution` (từ `EvidencePack.answer_mode`)                                                                                    |
| `dos.law.confidence`          | `string` | Có   | Có          | `high`, `medium`, `insufficient_evidence` (từ `EvidencePack.confidence`)                                                                    |
| `dos.law.citation.verdict`    | `string` | Có   | Có          | `supported`, `partially_supported`, `contradicted`, `not_found`, `expired`                                                                  |
| `dos.law.gate.blocked`        | `bool`   | Có   | Có          | `true` khi Gate 4 / `EXECUTION_GATE_BLOCKED` chặn hành động tự động                                                                         |
| `dos.law.webhook.event_type`  | `string` | Có   | Có          | Một trong 7 `event_type` chuẩn của Legal Watch                                                                                              |
| `dos.law.webhook.outcome`     | `string` | Có   | Có          | `accepted`, `signature_invalid`, `replay_expired`, `replay_duplicate`, `payload_too_large`                                                  |
| `dos.law.request_id`          | `string` | Có   | **Không**   | Giá trị header phản hồi `X-Request-Id` (chỉ gắn vào span/log)                                                                               |
| `dos.law.delivery_id`         | `string` | Có   | **Không**   | UUID hợp lệ từ `X-DOS-Legal-Delivery-Id` (chỉ gắn vào span/log)                                                                             |
| `dos.law.ratelimit.remaining` | `int`    | Có   | **Không**   | Số lượt gọi còn lại từ header `X-RateLimit-Remaining`                                                                                       |

### 1.3 Bảng Ánh Xạ Chuẩn Cho Toàn Bộ 29 Thao Tác REST v1

Cả 29 route trong [`docs/openapi-v1.yaml`](../../../openapi-v1.yaml) đều ánh xạ nhất quán sang `dos.law.operation` và `http.route` có cardinality thấp:

| #  | Phương thức | `http.route` tham số hóa           | `dos.law.operation`            | Nhóm độ trễ        |
| -- | ----------- | ---------------------------------- | ------------------------------ | ------------------ |
| 1  | `POST`      | `/v1/law/search`                   | `searchLaws`                   | Tra cứu lai        |
| 2  | `GET`       | `/v1/law/article`                  | `getArticle`                   | Đọc trực tiếp      |
| 3  | `GET`       | `/v1/law/as-of`                    | `getLawAsOf`                   | Đọc trực tiếp      |
| 4  | `POST`      | `/v1/law/effectiveness`            | `checkEffectiveness`           | Đọc trực tiếp      |
| 5  | `POST`      | `/v1/law/compare`                  | `compareVersions`              | Tra cứu lai        |
| 6  | `POST`      | `/v1/law/related`                  | `getRelatedLaws`               | Tra cứu lai        |
| 7  | `POST`      | `/v1/law/recent-changes`           | `getRecentChanges`             | Tra cứu lai        |
| 8  | `GET`       | `/v1/law/catalog`                  | `browseCatalog`                | Đọc trực tiếp      |
| 9  | `POST`      | `/v1/law/wiki/topics`              | `getWikiTopic`                 | Tra cứu lai        |
| 10 | `GET`       | `/v1/law/wiki/topics/{slug}`       | `getWikiTopicBySlug`           | Đọc trực tiếp      |
| 11 | `POST`      | `/v1/law/citations/verify`         | `verifyCitation`               | Xác minh trích dẫn |
| 12 | `POST`      | `/v1/law/compliance/obligations`   | `checkObligations`             | Tuân thủ           |
| 13 | `POST`      | `/v1/law/compliance/impact`        | `assessRegulatoryImpact`       | Tuân thủ           |
| 14 | `POST`      | `/v1/law/watch/subscriptions`      | `subscribeChanges`             | Ghi dữ liệu        |
| 15 | `GET`       | `/v1/law/watch/subscriptions`      | `listWatchSubscriptions`       | Đọc trực tiếp      |
| 16 | `DELETE`    | `/v1/law/watch/subscriptions/{id}` | `deleteWatchSubscription`      | Ghi dữ liệu        |
| 17 | `POST`      | `/v1/law/feedback`                 | `submitFeedback`               | Ghi dữ liệu        |
| 18 | `GET`       | `/v1/law/annotations`              | `listAnnotations`              | Đọc trực tiếp      |
| 19 | `POST`      | `/v1/law/annotations`              | `createAnnotation`             | Ghi dữ liệu        |
| 20 | `DELETE`    | `/v1/law/annotations/{id}`         | `deleteAnnotation`             | Ghi dữ liệu        |
| 21 | `GET`       | `/v1/law/entitlements`             | `getEntitlements`              | Đọc trực tiếp      |
| 22 | `POST`      | `/v1/law/risk/lookup`              | `checkBusinessRisk`            | Tra cứu rủi ro     |
| 23 | `POST`      | `/v1/law/risk/invoice-check`       | `checkInvoiceVendorRisk`       | Tra cứu rủi ro     |
| 24 | `GET`       | `/v1/law/risk/watchlist`           | `listMstWatchlist`             | Đọc trực tiếp      |
| 25 | `POST`      | `/v1/law/risk/watchlist`           | `addMstWatchlistItems`         | Ghi dữ liệu        |
| 26 | `DELETE`    | `/v1/law/risk/watchlist/{id}`      | `deleteMstWatchlistItem`       | Ghi dữ liệu        |
| 27 | `POST`      | `/v1/law/risk/corrections`         | `createBusinessRiskCorrection` | Ghi dữ liệu        |
| 28 | `GET`       | `/v1/law/case-law`                 | `searchCaseLawPrecedents`      | Tra cứu lai        |
| 29 | `GET`       | `/v1/law/case-law/{slug}`          | `getCaseLawPrecedent`          | Đọc trực tiếp      |

### 1.4 Bảng Ánh Xạ Chuẩn Cho Toàn Bộ 16 Công Cụ MCP (`MCP 2025-03-26`)

Với các lời gọi Streamable HTTP JSON-RPC tới `POST https://api.dos.ai/mcp/law`, đặt `dos.law.surface = "mcp"`, `http.route = "/mcp/law"`, và ghi tên công cụ `tools/call` vào `dos.law.operation`:

| #  | Công cụ MCP (`dos.law.operation`) | Gói truy cập                | Thuộc tính Span khuyến nghị                                                   |
| -- | --------------------------------- | --------------------------- | ----------------------------------------------------------------------------- |
| 1  | `search_laws`                     | Miễn phí (đọc)              | `dos.law.answer_mode`                                                         |
| 2  | `get_article`                     | Miễn phí (đọc)              | `dos.law.answer_mode`                                                         |
| 3  | `get_law_as_of`                   | Miễn phí (đọc)              | `dos.law.answer_mode`                                                         |
| 4  | `check_effectiveness`             | Miễn phí (đọc)              | `dos.law.outcome`                                                             |
| 5  | `compare_versions`                | Miễn phí (đọc)              | `dos.law.outcome`                                                             |
| 6  | `get_related_laws`                | Miễn phí (đọc)              | `dos.law.outcome`                                                             |
| 7  | `get_recent_changes`              | Miễn phí (đọc)              | `dos.law.outcome`                                                             |
| 8  | `get_wiki_topic`                  | Miễn phí (đọc)              | `dos.law.outcome`                                                             |
| 9  | `verify_citation`                 | Miễn phí (đọc)              | `dos.law.citation.verdict`, `dos.law.answer_mode`                             |
| 10 | `check_obligations`               | Trả phí (`law:read`)        | `dos.law.outcome`                                                             |
| 11 | `subscribe_changes`               | Trả phí (`law:watch:write`) | `dos.law.outcome` (tuyệt đối không log `signing_secret_once`)                 |
| 12 | `assess_regulatory_impact`        | Trả phí (`law:read`)        | `dos.law.outcome` (`human_review_required` luôn là `true`)                    |
| 13 | `search_precedents`               | Miễn phí (đọc)              | `dos.law.outcome`                                                             |
| 14 | `get_precedent`                   | Miễn phí (đọc)              | `dos.law.outcome`                                                             |
| 15 | `check_business_risk`             | Trả phí (`law:risk:read`)   | `dos.law.outcome` (tuyệt đối không log `tax_code`)                            |
| 16 | `check_invoice_vendor_risk`       | Trả phí (`law:risk:read`)   | `dos.law.gate.blocked`, `dos.law.error.code` (tuyệt đối không log `tax_code`) |

### 1.5 Webhook Legal Watch & Liên Kết Truy Vết Qua `X-DOS-Legal-Delivery-Id`

Legal Watch gửi 7 loại sự kiện phẳng (`legal.document.published`, `legal.document.amended`, `legal.document.repealed`, `legal.wiki.stale`, `legal.obligation.impacted`, `business.risk.detected`, `business.status.changed`) được ký số HMAC-SHA256.

Để liên kết xuyên suốt từ gói tin webhook đầu vào tới các lời gọi REST/MCP xử lý phía sau (như `assessRegulatoryImpact` hoặc `checkObligations`):

1. Xác thực `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, và `X-DOS-Legal-Signature` theo thời gian hằng số **trước khi** chấp nhận gói tin hoặc ghi vào bộ nhớ đệm chống phát lại.
2. Kiểm tra `X-DOS-Legal-Delivery-Id` là UUID hợp lệ và gắn vào server span dưới thuộc tính `dos.law.delivery_id`.
3. Kế thừa header W3C `traceparent` nếu có; nếu không, tạo mới một `TraceID` 16-byte ngẫu nhiên và gắn cả `TraceID` cùng `dos.law.delivery_id` vào `context.Context`.
4. Lan truyền `traceparent` (`00-<traceId>-<spanId>-01`) trên mọi lời gọi `doslaw.Client` tiếp theo để toàn bộ chuỗi xử lý hiển thị trên cùng một distributed trace.

***

## 2. Danh Sách Kiểm Tra Bảo Mật & Ẩn Dữ Liệu Nhạy Cảm (PII / Secret Redaction)

Hệ thống giám sát thường lưu trữ trace và metric từ 30–90 ngày trên các bảng điều khiển nội bộ. Mọi hệ thống production BẮT BUỘC thực thi đầy đủ danh sách kiểm tra sau ở **cả hai lớp**: `RoundTripper` tại ứng dụng và processor tại OpenTelemetry Collector:

* [ ] **Không bao giờ xuất khóa API (`dos_sk_*`)**: Luôn loại bỏ header `Authorization`, `Cookie`, `X-Api-Key`; tự động che mọi chuỗi khớp `dos_sk_[A-Za-z0-9_-]+` hoặc `Bearer <token>` trước khi xuất.
* [ ] **Không bao giờ xuất khóa bí mật hoặc chữ ký webhook**: Tuyệt đối không ghi `DOS_WEBHOOK_SECRET`, `DOS_LEGAL_WEBHOOK_SECRET`, `signing_secret_once` (trả về một lần khi gọi `subscribe_changes`), hoặc `X-DOS-Legal-Signature` (`v1=<64-hex>`) vào span, metric hay thông báo lỗi.
* [ ] **Không bao giờ xuất PII người nộp thuế Việt Nam**: Không ghi `tax_code` (MST doanh nghiệp 10 số, MST chi nhánh `10-3`, hoặc CCCD hộ kinh doanh 12 số), tên người nộp thuế, giá trị hóa đơn hay thông tin đối tác vào thuộc tính span, query string URL hoặc nhãn metric.
* [ ] **Không bao giờ xuất nội dung hợp đồng thô hoặc nội dung yêu cầu pháp lý**: Không ghi `claim_text`, prompt người dùng, điều khoản hợp đồng thô hay toàn bộ nội dung request/response HTTP. Chỉ ghi các nhãn kết quả cardinality thấp (`dos.law.citation.verdict`, `dos.law.answer_mode`).
* [ ] **Không bao giờ xuất query string hoặc đường dẫn URL chưa tham số hóa**: Luôn chuẩn hóa `http.route` (`/v1/law/wiki/topics/{slug}`) và xóa `url.query` ở cả client và collector.
* [ ] **Không đưa mã định danh tổ chức nội bộ vào nhãn metric**: Ngữ cảnh tổ chức được ràng buộc hoàn toàn ở phía máy chủ từ khóa API hoặc token `DOS.Me`; không tạo chuỗi thời gian Prometheus phân mảnh cao theo mã tổ chức.
* [ ] **Áp dụng cơ chế chống SSRF HTTPS/loopback cho endpoint OTLP**: Chỉ cho phép `http://` không mã hóa với sidecar loopback (`127.0.0.1`, `localhost`, `::1`); bắt buộc dùng `https://` với collector từ xa và chặn các địa chỉ IP link-local / không xác định (`169.254.169.254`, `fe80::/10`, `0.0.0.0`, `::`) cũng như tên miền metadata đám mây (`metadata.google.internal`, `metadata.goog`, `metadata.azure.internal`).

***

## 3. Chỉ Tiêu SLO Khuyến Nghị & Quy Tắc Cảnh Báo PromQL

### 3.1 Chỉ Tiêu SLO Production

| Hạng mục SLO                                                                                                                     | Cơ sở đo lường                                                                                          | Mục tiêu khuyến nghị                   | Cửa sổ           |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------- | ---------------- |
| **Độ khả dụng API (trừ lỗi đầu vào `400`/`404`)**                                                                                | `dos_law_client_requests_total`                                                                         | `99.9%` thành công (`2xx`)             | 30 ngày trượt    |
| **Độ trễ p95 — Đọc trực tiếp** (`getArticle`, `getLawAsOf`, `browseCatalog`, `getCaseLawPrecedent`)                              | `dos_law_client_duration_milliseconds_bucket`                                                           | `<= 400 ms`                            | 5 phút / 30 ngày |
| **Độ trễ p95 — Tra cứu lai & Xác minh** (`searchLaws`, `verifyCitation`, `compareVersions`)                                      | `dos_law_client_duration_milliseconds_bucket`                                                           | `<= 1,500 ms`                          | 5 phút / 30 ngày |
| **Độ trễ p95 — Tuân thủ & Rủi ro** (`checkObligations`, `assessRegulatoryImpact`, `checkBusinessRisk`, `checkInvoiceVendorRisk`) | `dos_law_client_duration_milliseconds_bucket`                                                           | `<= 2,500 ms`                          | 5 phút / 30 ngày |
| **Tỷ lệ đóng an toàn khi xác minh trích dẫn**                                                                                    | `dos_law_client_evidence_total` (`dos.law.citation.verdict` thuộc `{not_found, expired, contradicted}`) | `< 5%` nền; cảnh báo khi tăng đột biến | 15 phút          |
| **Tỷ lệ `insufficient_evidence`**                                                                                                | `dos_law_client_evidence_total` (`dos.law.confidence="insufficient_evidence"`)                          | `< 10%` lưu lượng tra cứu              | 15 phút          |
| **Tính toàn vẹn chữ ký & chống phát lại Webhook**                                                                                | `dos.law.webhook.outcome` thuộc `{signature_invalid, replay_expired, replay_duplicate}`                 | `< 1%` tổng lượng webhook              | 10 phút          |

### 3.2 Quy Tắc Cảnh Báo PromQL Sẵn Dùng

> **Lưu ý về `dos.law.client.evidence` (`dos.law.answer_mode`, `dos.law.confidence`, `dos.law.citation.verdict`):** Vì HTTP `RoundTripper` không đọc hay lưu trữ raw response body, hãy ghi các nhãn cardinality thấp này vào bộ đếm riêng `dos.law.client.evidence` ở tầng ứng dụng sau khi giải mã phản hồi SDK có kiểu dữ liệu (ví dụ gọi `exporter.RecordEvidenceOutcome(ctx, "verifyCitation", resp.EvidencePack.AnswerMode, resp.EvidencePack.Confidence, resp.Verdict)` trong [`examples/observability-otel-go/`](../../../../examples/observability-otel-go/README.vi.md)). Dùng bộ đếm riêng giúp không đếm trùng `dos.law.client.requests` và không làm lệch phân vị độ trễ `dos.law.client.duration`.

Lưu bộ quy tắc sau vào cấu hình Prometheus / Alertmanager (`dos-law-alerts.yaml`):

```yaml
groups:
  - name: dos-law-observability
    interval: 30s
    rules:
      # 1. Tăng đột biến tỷ lệ kết quả bất lợi / fail-closed khi xác minh trích dẫn
      - alert: DosLawCitationVerifyFailClosedSpike
        expr: |
          (
            sum(rate(dos_law_client_evidence_total{dos_law_operation="verifyCitation",dos_law_citation_verdict=~"not_found|expired|contradicted"}[15m]))
            /
            clamp_min(sum(rate(dos_law_client_evidence_total{dos_law_operation="verifyCitation",dos_law_citation_verdict!=""}[15m])), 0.01)
          ) > 0.10
        for: 10m
        labels:
          severity: warning
          domain: legal-citations
        annotations:
          summary: "Tỷ lệ fail-closed khi xác minh trích dẫn DOS Legal vượt 10%"
          description: "Hơn 10% lời gọi verifyCitation trả về not_found/expired/contradicted trong 15 phút. Kiểm tra các sửa đổi văn bản mới hoặc hồi quy prompt."

      # 2. Tăng đột biến insufficient_evidence trên các route tra cứu
      - alert: DosLawInsufficientEvidenceSpike
        expr: |
          (
            sum(rate(dos_law_client_evidence_total{dos_law_confidence="insufficient_evidence"}[15m]))
            /
            clamp_min(sum(rate(dos_law_client_evidence_total{dos_law_confidence!=""}[15m])), 0.01)
          ) > 0.15
        for: 10m
        labels:
          severity: warning
          domain: legal-retrieval
        annotations:
          summary: "Tỷ lệ insufficient_evidence của DOS Legal vượt 15%"
          description: "Hơn 15% phản hồi EvidencePack trả về confidence=insufficient_evidence trong 15 phút. Kiểm tra bộ lọc as_of_date, lĩnh vực và độ mới dữ liệu."

      # 3. Tăng đột biến lỗi chữ ký HMAC hoặc quá hạn cửa sổ thời gian webhook
      - alert: DosLawWebhookHmacRejectionSpike
        expr: |
          sum(rate(dos_law_client_errors_total{dos_law_surface="webhook",dos_law_outcome=~"signature_invalid|replay_expired"}[10m])) > 0.05
        for: 5m
        labels:
          severity: critical
          domain: legal-webhooks
        annotations:
          summary: "Tăng đột biến lỗi từ chối HMAC hoặc quá hạn timestamp webhook Legal Watch"
          description: "Hệ thống nhận webhook đang từ chối gói tin với signature_invalid hoặc replay_expired. Kiểm tra xoay vòng DOS_WEBHOOK_SECRET, đồng bộ đồng hồ (NTP) và middleware đọc raw body."

      # 4. Tăng đột biến gói tin webhook phát lại trùng lặp
      - alert: DosLawWebhookReplayDuplicateSpike
        expr: |
          sum(rate(dos_law_client_errors_total{dos_law_surface="webhook",dos_law_outcome="replay_duplicate"}[10m])) > 0.2
        for: 10m
        labels:
          severity: warning
          domain: legal-webhooks
        annotations:
          summary: "Tăng đột biến webhook Legal Watch trùng lặp delivery_id"
          description: "Phát hiện nhiều gói tin trùng X-DOS-Legal-Delivery-Id. Đảm bảo handler trả về 2xx kịp thời trước ngưỡng timeout thử lại."

      # 5. Vượt ngân sách độ trễ p95 (Tra cứu & Xác minh > 1500ms)
      - alert: DosLawRetrievalP95LatencyBreach
        expr: |
          histogram_quantile(
            0.95,
            sum by (le, dos_law_operation) (
              rate(dos_law_client_duration_milliseconds_bucket{dos_law_operation=~"searchLaws|verifyCitation|compareVersions|getRelatedLaws|getRecentChanges|getWikiTopic|searchCaseLawPrecedents"}[5m])
            )
          ) > 1500
        for: 10m
        labels:
          severity: warning
          domain: legal-slo
        annotations:
          summary: "Độ trễ p95 nhóm tra cứu DOS Legal vượt 1500ms ở {{ $labels.dos_law_operation }}"
          description: "Độ trễ p95 của {{ $labels.dos_law_operation }} vượt ngân sách 1500ms liên tục trong 10 phút."

      # 6. Vượt ngân sách độ trễ p95 (Tuân thủ & Rủi ro > 2500ms)
      - alert: DosLawComplianceRiskP95LatencyBreach
        expr: |
          histogram_quantile(
            0.95,
            sum by (le, dos_law_operation) (
              rate(dos_law_client_duration_milliseconds_bucket{dos_law_operation=~"checkObligations|assessRegulatoryImpact|checkBusinessRisk|checkInvoiceVendorRisk"}[5m])
            )
          ) > 2500
        for: 10m
        labels:
          severity: warning
          domain: legal-slo
        annotations:
          summary: "Độ trễ p95 nhóm tuân thủ/rủi ro DOS Legal vượt 2500ms ở {{ $labels.dos_law_operation }}"
          description: "Độ trễ p95 của {{ $labels.dos_law_operation }} vượt ngân sách 2500ms liên tục trong 10 phút."

      # 7. Cảnh báo giới hạn tần suất (429), hết hạn mức (402), hoặc gián đoạn tạm thời (503)
      - alert: DosLawGatewayQuotaOrThrottleSpike
        expr: |
          sum by (http_response_status_code) (
            rate(dos_law_client_errors_total{http_response_status_code=~"402|429|503"}[5m])
          ) > 0.1
        for: 5m
        labels:
          severity: critical
          domain: legal-gateway
        annotations:
          summary: "DOS Legal API đang trả về mã lỗi HTTP {{ $labels.http_response_status_code }}"
          description: "Kiểm tra số dư ví tín dụng (402), cơ chế giãn cách theo Retry-After (429), hoặc trạng thái cổng kết nối (503)."
```

***

## 4. Hướng Dẫn Pipeline OpenTelemetry Collector

Triển khai OpenTelemetry Collector dạng sidecar hoặc gateway cục bộ chỉ lắng nghe trên **`127.0.0.1:4318`** để ứng dụng xuất telemetry qua loopback với độ trễ tối thiểu và không làm lộ dữ liệu trên mạng không tin cậy:

```
doslaw.Client + observabilityotel.Transport
  ├─ Chèn W3C traceparent + span/metric dos.law.* + ẩn bí mật phía client
  ▼ (OTLP/HTTP JSON tới http://127.0.0.1:4318/v1/{traces,metrics})
OpenTelemetry Collector (sidecar / node daemonset)
  ├─► traces  ──► [memory_limiter, attributes/dos_law_redact, batch] ──► Backend OTLP HTTPS (Tempo / Jaeger / Honeycomb / Datadog)
  └─► metrics ──► [memory_limiter, batch] ──► Cổng Prometheus (127.0.0.1:8889) ──► Cảnh báo PromQL
```

Khuyến nghị vận hành quan trọng:

1. **Luôn đặt `memory_limiter` đầu tiên** trong mọi pipeline để khi lưu lượng tăng đột biến, Collector tự xả bớt telemetry an toàn thay vì bị OOM-kill.
2. **Luôn bật `attributes/dos_law_redact`** trên Collector ngay cả khi ứng dụng đã ẩn dữ liệu ở tầng `RoundTripper` (xem mẫu tại [`examples/observability-otel-go/otel-collector-config.yaml`](../../../../examples/observability-otel-go/otel-collector-config.yaml)).
3. **Không bật exporter `debug` ở mức `verbosity: detailed` trên production** để tránh ghi span thô ra stdout của container.
4. **Sử dụng mẫu khởi tạo Go không thư viện ngoài** tại [`examples/observability-otel-go/`](../../../../examples/observability-otel-go/README.vi.md) nếu dịch vụ Go của bạn yêu cầu 0 thư viện bên thứ ba, kiểm chứng an toàn `-race`, và có sẵn kiểm thử chống SSRF + ẩn bí mật.
