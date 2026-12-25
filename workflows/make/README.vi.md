# Hướng dẫn Import Blueprint Make.com (`api.dos.ai/v1/law` & `api.dos.ai/mcp/law`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md) · **Workflows:** [Tiếng Việt](../README.vi.md) | [English](../README.md)

Bộ mẫu kịch bản **Make.com** (`blueprint.json`) sẵn sàng import để kết nối trực tiếp tới nền tảng pháp lý Việt Nam **DOS Legal Core (`v0.40.0+` — 37 REST / 22 MCP)** qua **REST v1 ([`https://api.dos.ai/v1/law`](https://luat.app/api-mcp))** và **Streamable HTTP MCP `2025-03-26` (`https://api.dos.ai/mcp/law`)** chỉ với 1 API key `dos_sk_...` lấy từ [`app.dos.ai`](https://app.dos.ai).

> **Miễn trừ trách nhiệm:** Không phải tư vấn pháp lý hoặc thuế. Các mẫu Make.com này chỉ mang tính tham khảo chung về pháp luật, hóa đơn điện tử, hải quan và TTHC Việt Nam. Luôn đối chiếu văn bản quy phạm pháp luật gốc trên cổng thông tin nhà nước chính thức (`https://vbpl.vn`, `https://dichvucong.gov.vn/`, `https://anle.toaan.gov.vn/`) và tham vấn luật sư hoặc chuyên gia thuế có chứng chỉ. *(Not legal or tax advice.)*

---

## Danh sách Blueprint có sẵn (Đủ 22 công cụ MCP `2025-03-26` + REST v1)

| Tệp Blueprint | Công dụng |
|---|---|
| [`dos-law-mcp-22tools-connector.blueprint.json`](./dos-law-mcp-22tools-connector.blueprint.json) | **Bộ kết nối Streamable HTTP MCP `2025-03-26` đủ 22 công cụ** (`POST https://api.dos.ai/mcp/law` kèm header `MCP-Protocol-Version: 2025-03-26` và `Authorization: Bearer {{var.team.DOS_API_KEY}}`): hỗ trợ khám phá `tools/list` và gọi `tools/call` theo allowlist đủ **17 công cụ Free + 5 công cụ Paid** (`mcp/tools.json`), phân nhánh loại trừ lẫn nhau `ALLOW` / `WARN` / `HOLD` và tách bạch VBHN. |
| [`legal-templates-and-version-compare.blueprint.json`](./legal-templates-and-version-compare.blueprint.json) | **Biểu mẫu pháp lý, So sánh phiên bản song thời gian, Đồ thị văn bản, Legal Wiki & Án lệ**: phủ đầy đủ `search_templates` (`GET /templates`), `get_template` (`GET /templates/{id}`), `compare_versions` (`POST /compare`), `get_related_laws` (`POST /related`), `get_article` (`GET /article`), `get_law_as_of` (`GET /as-of`), `check_effectiveness` (`POST /effectiveness`), `get_wiki_topic` (`POST /wiki/topics`), và `get_precedent` (`GET /case-law/{slug}`) kèm cổng `ALLOW` / `WARN` / `HOLD` và cảnh báo VBHN, giúp bộ Make.com đạt 100% tương đương 22 công cụ MCP. |
| [`law-search-and-verify.blueprint.json`](./law-search-and-verify.blueprint.json) | Nhận câu hỏi pháp lý tiếng Việt qua Webhook, làm sạch `query`/`limit`/`as_of_date`/`domains`, gọi `POST https://api.dos.ai/v1/law/search`, kiểm tra `confidence != "insufficient_evidence"`, xác minh trích dẫn hàng đầu qua `POST https://api.dos.ai/v1/law/citations/verify` (`supported` / `partially_supported`) và trả về tóm tắt có căn cứ kèm Canonical URI (`node_uri`), `version_id` và `official_url` (tự động từ chối an toàn nếu không đủ căn cứ). |
| [`legal-watch-webhook-alert.blueprint.json`](./legal-watch-webhook-alert.blueprint.json) | Nhận thông báo đẩy Legal Watch kèm raw body (`JSON pass-through`) và headers, chặn secret mặc định chưa cấu hình, xác thực `X-DOS-Legal-Timestamp` (cửa sổ ±300 giây, `WEBHOOK_REPLAY_EXPIRED`), `X-DOS-Legal-Delivery-Id` (UUID) và chữ ký `X-DOS-Legal-Signature` (`v1=<hex(HMAC-SHA256(secret, "<timestamp>.<rawBody>"))>`), rồi gửi cảnh báo tiếng Việt tới các kênh **Telegram**, **Slack**, hoặc **Email** đã bật. |
| [`regulatory-impact-and-precedents-watch.blueprint.json`](./regulatory-impact-and-precedents-watch.blueprint.json) | Mở rộng kịch bản Legal Watch HMAC-SHA256 bằng làm giàu dữ liệu tự động: gọi `POST https://api.dos.ai/v1/law/compliance/impact` (đánh giá tác động trước/sau kèm `impact_basis` và `human_review_required: true`) và `GET https://api.dos.ai/v1/law/case-law` (tra cứu Án lệ TANDTC đang hiệu lực liên kết theo `doc_uri`), rồi gửi cảnh báo tuân thủ tiếng Việt tới **Telegram**, **Slack**, hoặc **Email** đã bật. |
| [`invoice-vendor-risk-check.blueprint.json`](./invoice-vendor-risk-check.blueprint.json) | Cổng kiểm soát giải ngân hóa đơn ERP: kiểm tra định dạng mã số thuế Việt Nam `seller_tax_id` / `tax_code` (MST 10 số, MST chi nhánh 10-3, hoặc CCCD HKD 12 số; sai/thiếu trả HTTP `400` fail-closed), gọi `POST https://api.dos.ai/v1/law/risk/invoice-check` (`handleErrors: false`), phân nhánh rạch ròi giữa `LOW`/`MEDIUM` duyệt thanh toán (`decision: "PASS"`, `block_payment: false`), `HIGH`/`CRITICAL` tạm giữ (`decision: "HOLD"`, `block_payment: true` + cảnh báo tùy chọn), và lỗi hệ thống non-2xx fail-closed `HOLD`. |
| [`hs-code-fta-tariff-lookup.blueprint.json`](./hs-code-fta-tariff-lookup.blueprint.json) | Webhook tra cứu mã HS & tính thuế xuất nhập khẩu FTA (`metadata.version: 1`, `handleErrors: false`, `escapeJSON`): kiểm tra mã HS 2/4/6/8 chữ số, 21 biểu thuế/FTA chuẩn, trị giá CIF dương và tỷ giá USD trước khi gọi `POST https://api.dos.ai/v1/law/hs-codes/calculate` hoặc `GET https://api.dos.ai/v1/law/hs-codes`, kèm lưu ý miễn trừ trách nhiệm song ngữ EN/VI. |
| [`tthc-procedure-drift-alert.blueprint.json`](./tthc-procedure-drift-alert.blueprint.json) | Webhook tra cứu Thủ tục hành chính (TTHC) & cảnh báo biến động căn cứ pháp lý (`metadata.version: 1`, `handleErrors: false`, `escapeJSON`): kiểm tra mã TTHC/slug DVCQG (`1.001193`, `1.004602`, `2.002043`), ngày `as_of_date`, cấp `level` và `full_process`, định tuyến tới `GET https://api.dos.ai/v1/law/procedures/{codeOrSlug}` (áp dụng allowlist URL chặt `https://dichvucong.gov.vn/` cho `source_url`) hoặc `GET https://api.dos.ai/v1/law/procedures` (trả mảng `items` đã tuần tự hóa), kèm miễn trừ trách nhiệm song ngữ EN/VI (*Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn*). |

---

## Kịch bản 1: Import Tra cứu & Xác minh Trích dẫn (`law-search-and-verify.blueprint.json`)

1. Mở **Make.com → Scenarios → Create a new scenario**.
2. Nhấn biểu tượng **`...` (More)** ở thanh công cụ dưới cùng và chọn **Import Blueprint**.
3. Chọn tệp [`law-search-and-verify.blueprint.json`](./law-search-and-verify.blueprint.json).
4. Nhấn vào module đầu tiên (**Legal Query Webhook Trigger**) → chọn **Create a webhook** (hoặc chọn webhook có sẵn) để lấy URL Webhook của Make.
5. Mở cả 2 module HTTP (**DOS Law Search** và **Verify Top Citation**):
   - Tại header **`Authorization`**, thay `dos_sk_<your_key>` bằng API key `dos_sk_...` của bạn lấy từ [`app.dos.ai`](https://app.dos.ai) *(hoặc lưu vào biến Make Team/Organization nếu dùng gói Pro+)*.
   - Giữ **`Parse response`** ở trạng thái bật (`Yes`) và tắt **`Evaluate all states as errors`** (`handleErrors: false`) để các mã lỗi HTTP khác 2xx đi thẳng tới nhánh từ chối an toàn (fail-closed).
6. Nhấn **Run once** và gửi thử yêu cầu `POST` JSON tới Webhook URL (`query` là trường bắt buộc — thiếu hoặc rỗng `query` sẽ trả về HTTP `400` fail-closed; có thể truyền thêm `claim_text` để xác minh một mệnh đề cụ thể thay vì đối chiếu theo `query`; `domains` hỗ trợ cả mảng JSON lẫn chuỗi phân cách dấu phẩy):
   ```json
   {
     "query": "hóa đơn điện tử khởi tạo từ máy tính tiền",
     "domains": ["tax", "einvoice"],
     "as_of_date": "2026-01-01",
     "limit": 5,
     "claim_text": "Hóa đơn điện tử khởi tạo từ máy tính tiền có kết nối chuyển dữ liệu điện tử với cơ quan thuế"
   }
   ```
7. Kiểm tra phản hồi HTTP `200` gồm `top_citation.node_uri`, `top_citation.official_url`, `verification.verdict` và `summary_vi`. Nếu `confidence` là `"insufficient_evidence"` hoặc `/citations/verify` không trả về `supported` / `partially_supported`, nhánh fail-closed sẽ chặn xuất bản và hướng dẫn kiểm tra trên [`https://luat.app`](https://luat.app).

---

## Kịch bản 2: Import Cảnh báo Webhook Legal Watch (`legal-watch-webhook-alert.blueprint.json`)

1. Trên Make.com, tạo scenario mới → **More (`...`) → Import Blueprint** và tải lên tệp [`legal-watch-webhook-alert.blueprint.json`](./legal-watch-webhook-alert.blueprint.json).
2. Nhấn vào **Legal Watch Webhook** → **Create a webhook**, sau đó bật **Show advanced settings** và đảm bảo **cả hai** tùy chọn sau đều đang bật:
   - **Get request headers:** `Yes` (để đọc `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature`).
   - **JSON pass-through:** `Yes` (để giữ nguyên từng byte raw body phục vụ kiểm tra chữ ký HMAC-SHA256).
3. Mở module **Configure Secret, Channels & Extract Headers** (`Set multiple variables`) và thay `<DOS_WEBHOOK_SECRET>` bằng chuỗi `signing_secret_once` (tối thiểu 16 ký tự) bạn nhận được khi đăng ký `POST https://api.dos.ai/v1/law/watch/subscriptions` (hoặc MCP `subscribe_changes`).
   - *Chống dùng nhầm secret mẫu & chống phát lại:* Chừng nào `webhook_secret` vẫn bằng `<DOS_WEBHOOK_SECRET>`, kịch bản tự động từ chối mọi request với HTTP `401`. Khi đã cấu hình secret thật, kịch bản chặn thiếu/trùng header, `X-DOS-Legal-Delivery-Id` không phải UUID, `X-DOS-Legal-Timestamp` lệch quá **300 giây** (`WEBHOOK_REPLAY_EXPIRED`), và chữ ký `v1=` sai (`WEBHOOK_SIGNATURE_INVALID`).
   - *(Tùy chọn cho Production):* Có thể gắn thêm module **Data store** (`Add/replace a record` theo khóa `delivery_id`) sau `Parse Legal Watch Event` để chống trùng lặp xuyên suốt các lần chạy độc lập.
4. Chỉ bật những kênh thông báo bạn đã cấu hình trong **Configure Secret, Channels & Extract Headers** (cả 3 kênh mặc định là `"false"` để webhook chạy ổn định ngay khi import mà không lỗi thiếu credential):
   - **Telegram Alert:** gắn kết nối Telegram Bot, thay `<TELEGRAM_CHAT_ID>`, và đổi `enable_telegram` thành `"true"`.
   - **Slack Alert:** gắn kết nối Slack Workspace, thay `<SLACK_CHANNEL_ID>`, và đổi `enable_slack` thành `"true"`.
   - **Email Alert:** gắn tài khoản Email/SMTP, thay `compliance-team@example.com`, và đổi `enable_email` thành `"true"`.
5. Bật công tắc **ON** cho scenario và đăng ký HTTPS Webhook URL với `api.dos.ai` theo hướng dẫn tại [`docs/vi/authentication.md`](../../docs/vi/authentication.md).

---

## Kịch bản 3: Import Đánh giá Tác động Pháp lý & Án lệ TANDTC (`regulatory-impact-and-precedents-watch.blueprint.json`)

1. Trên Make.com, tạo scenario mới → **More (`...`) → Import Blueprint** và tải lên tệp [`regulatory-impact-and-precedents-watch.blueprint.json`](./regulatory-impact-and-precedents-watch.blueprint.json).
2. Cấu hình **Legal Watch Webhook** với **Get request headers: `Yes`** và **JSON pass-through: `Yes`** (giữ nguyên chuẩn kiểm tra chữ ký HMAC-SHA256, cửa sổ phát lại ±300 giây và UUID delivery-ID như Kịch bản 2).
3. Mở module **Configure Secret, Entity Profile, Channels & Extract Headers**:
   - Thay `<DOS_WEBHOOK_SECRET>` bằng `signing_secret_once` (tối thiểu 16 ký tự). Nếu chưa thay secret mẫu, webhook tự động từ chối với HTTP `401`.
   - Chọn `entity_type` phù hợp loại hình doanh nghiệp (`sme`, `hkd`, `llc`, `jsc`, `fdi`, `individual`, hoặc `other`; mặc định `"sme"`).
   - Chỉ bật các kênh thông báo đã kết nối (`enable_telegram`, `enable_slack`, `enable_email` đều mặc định `"false"`).
4. Mở cả 2 module HTTP làm giàu dữ liệu (**Assess Regulatory Impact** gọi `POST https://api.dos.ai/v1/law/compliance/impact` và **Lookup Linked Supreme Court Precedents** gọi `GET https://api.dos.ai/v1/law/case-law?doc_uri=...&status=active&limit=5`):
   - Thay `dos_sk_<your_key>` trong header `Authorization` bằng API key `dos_sk_...` của bạn.
   - Giữ tắt **`Evaluate all states as errors`** (`handleErrors: false`) để khi API trả mã lỗi khác 2xx, kịch bản vẫn phát cảnh báo fail-closed `MANUAL_REVIEW_REQUIRED` thay vì dừng đột ngột.
5. Bật công tắc **ON**. Mọi sự kiện Legal Watch hợp lệ sẽ phản hồi HTTP `200` ngay lập tức, chạy đánh giá tác động trước/sau (`date_a` = 90 ngày trước `effective_from`/hôm nay; `date_b` = `effective_from`/hôm nay), tra cứu Án lệ TANDTC đang hiệu lực, cảnh báo `unmapped_text_change` cùng `human_review_required: true`, và gửi bản tin tiếng Việt đầy đủ tới nhóm pháp chế.

---

## Kịch bản 4: Import Kiểm tra Rủi ro Hóa đơn & Nhà cung cấp (`invoice-vendor-risk-check.blueprint.json`)

1. Trên Make.com, tạo scenario mới → **More (`...`) → Import Blueprint** và tải lên tệp [`invoice-vendor-risk-check.blueprint.json`](./invoice-vendor-risk-check.blueprint.json).
2. Nhấn **ERP Invoice Webhook Trigger** → **Create a webhook** để lấy URL Webhook tích hợp vào hệ thống ERP/kế toán.
3. Mở module **Check Invoice Vendor Risk** (`POST https://api.dos.ai/v1/law/risk/invoice-check`):
   - Thay `dos_sk_<your_key>` trong header `Authorization` bằng API key `dos_sk_...` *(nhóm API Business Risk yêu cầu gói trả phí)*.
   - Giữ bật **`Parse response`** (`Yes`) và tắt **`Evaluate all states as errors`** (`handleErrors: false`) để mọi mã lỗi hệ thống (`400`/`401`/`402`/`429`/`503`) đi thẳng tới nhánh fail-closed `HOLD`.
4. *(Tùy chọn)* Tại module **Normalize & Validate MST & Invoice Payload**, bạn có thể bật cảnh báo tạm giữ thanh toán qua Telegram, Slack hoặc Email (`enable_telegram`, `enable_slack`, `enable_email` mặc định `"false"`).
5. Nhấn **Run once** và gửi thử JSON từ ERP (`seller_tax_id`/`tax_code` và `invoice_date` đúng ngày lịch `YYYY-MM-DD` là bắt buộc; các trường tùy chọn `invoice_amount_vnd` hoặc `invoice_type` nếu truyền sai định dạng cũng trả về HTTP `400` kèm `decision: "HOLD"`):
   ```json
   {
     "seller_tax_id": "0101234567",
     "invoice_date": "2026-01-15",
     "invoice_amount_vnd": 12500000,
     "invoice_type": "vat_einvoice",
     "invoice_number": "1C26TAA-00001234"
   }
   ```
6. Kiểm tra kết quả cổng duyệt giải ngân:
   - **`LOW` / `MEDIUM` Duyệt (`decision: "PASS"`, `block_payment: false`):** Chỉ trả về khi HTTP `200`, `temporal_verdict` là `no_notice_recorded_verify_directly` hoặc `issued_before_notice`, `applicable_regime.gate4_approved === true`, `business_risk_summary.overall_status === "no_adverse_record"`, và không có `triggering_notices`. Kèm thông tin ngưỡng thanh toán không dùng tiền mặt (`cashless_threshold_vnd`, `cashless_proof_required`).
   - **`HIGH` / `CRITICAL` Tạm giữ (`decision: "HOLD"`, `block_payment: true`):** Áp dụng khi `issued_during_adverse_notice_window` (`CRITICAL`), nhà cung cấp có trạng thái bất thường/chưa xác thực/không tìm thấy, quy tắc Gate 4 chưa được duyệt, hoặc có `triggering_notices` (`HIGH`), kèm tùy chọn gửi cảnh báo ngay cho Kế toán trưởng/Pháp chế.
   - **Lỗi hệ thống Fail-Closed (`decision: "HOLD"`, `block_payment: true`):** Mọi phản hồi khác HTTP `200` (`400`/`401`/`402`/`429`/`503`) đều tự động chặn giải ngân để rà soát thủ công. *(Lưu ý: `handleErrors: false` xử lý các mã HTTP khác 2xx; lỗi mất kết nối/timeout vẫn tạo lỗi thực thi trên Make, vì vậy hãy cấu hình ERP coi mọi phản hồi khác 200 hoặc timeout là `HOLD`.)*

---

## Kịch bản 5: Import Bộ kết nối MCP `2025-03-26` đủ 22 công cụ (`dos-law-mcp-22tools-connector.blueprint.json`)

1. Mở **Make.com → Team / Organization → Variables** (hoặc **Keychain / HTTP Connection** của Make), tạo biến bí mật tên `DOS_API_KEY` và dán khóa `dos_sk_...` từ [`app.dos.ai`](https://app.dos.ai). *(Tuyệt đối không lưu cứng khóa thật trong file JSON xuất ra.)*
2. Tạo scenario mới → **More (`...`) → Import Blueprint**, tải lên [`dos-law-mcp-22tools-connector.blueprint.json`](./dos-law-mcp-22tools-connector.blueprint.json).
3. Gắn Webhook trigger và kiểm tra cả 2 module HTTP trỏ tới `https://api.dos.ai/mcp/law` với header `MCP-Protocol-Version: 2025-03-26`, `Authorization: Bearer {{var.team.DOS_API_KEY}}`, và `handleErrors: false`.
4. Gửi `{"mode": "list"}` để khám phá đủ 22 công cụ MCP (`17 Free` + `5 Paid`: `check_obligations`, `subscribe_changes`, `assess_regulatory_impact`, `check_business_risk`, `check_invoice_vendor_risk`), hoặc `{"mode": "call", "tool_name": "get_procedure", "arguments": {"code_or_slug": "2.002043", "as_of_date": "2026-07-01"}}` để chạy qua cổng quyết định loại trừ lẫn nhau `ALLOW` / `WARN` / `HOLD`.

---

## Kịch bản 6: Import Biểu mẫu, So sánh Phiên bản, Đồ thị Văn bản, Wiki & Án lệ (`legal-templates-and-version-compare.blueprint.json`)

1. Đảm bảo đã khai báo `{{var.team.DOS_API_KEY}}` trong Make Team/Organization Variables (hoặc gắn Make HTTP Keychain connection).
2. Import [`legal-templates-and-version-compare.blueprint.json`](./legal-templates-and-version-compare.blueprint.json) và gắn Webhook trigger.
3. Gọi webhook theo 1 trong 3 chế độ chuẩn hóa (mọi module HTTP đều đặt `handleErrors: false`, `escapeJSON`, và định tuyến fail-closed `ALLOW` / `WARN` / `HOLD`):
   - **`action: "templates"`:** truyền `template_id` (`proc:...`, `app:...`, hoặc `curated:...`) cho `get_template` (`GET /v1/law/templates/{id}`) hoặc `template_query` cho `search_templates` (`GET /v1/law/templates`).
   - **`action: "compare_and_graph"`:** truyền `node_uri`, `doc_uri`, `date_a`, `date_b` (`YYYY-MM-DD`, `date_a <= date_b`) để chạy chuỗi `compare_versions` (`POST /compare`), `get_related_laws` (`POST /related`), `get_article` (`GET /article`), `get_law_as_of` (`GET /as-of`), và `check_effectiveness` (`POST /effectiveness`).
   - **`action: "wiki_and_precedent"`:** truyền `wiki_query` và `precedent_slug` (vd: `an-le-so-01-2016-al`) để gọi `get_wiki_topic` (`POST /wiki/topics`) và `get_precedent` (`GET /case-law/{slug}` có kiểm tra nguồn `https://anle.toaan.gov.vn/`).

---

## Chuẩn xác Pháp lý, Tách bạch VBHN & Quy tắc Bảo mật

- **Mốc pháp lý chuẩn được áp dụng xuyên suốt bộ Make.com:**
  - **Ngưỡng thanh toán không dùng tiền mặt GTGT:** Luật `48/2024/QH15` (ngưỡng `5,000,000 VND` từ `2025-07-01`; trước `2025-07-01`: `20,000,000 VND`).
  - **Lộ trình Nghị định Hóa đơn điện tử:** Nghị định `123/2020/NĐ-CP` → sửa đổi bởi Nghị định `70/2025/NĐ-CP` (`2025-06-01`) → thay thế bởi Nghị định `254/2026/NĐ-CP` (`2026-07-01`).
  - **Biến động Đăng ký doanh nghiệp (`#545`):** Nghị định `01/2021/NĐ-CP` bị thay thế bởi Nghị định `168/2025/NĐ-CP` hiệu lực từ `2025-07-01`.
  - **Mã TTHC DVCQG chuẩn:** `1.001193` (Đăng ký khai sinh), `1.004602` (Giấy phép lữ hành quốc tế), `2.002043` (Đăng ký thành lập doanh nghiệp) — luôn đối chiếu nguồn `https://dichvucong.gov.vn/`.
- **Cảnh báo VBHN (Văn bản hợp nhất):** VBHN chỉ mang tính tham khảo kỹ thuật, KHÔNG phải văn bản quy phạm pháp luật gốc — luôn dẫn Luật, Nghị định, Thông tư sửa đổi/thay thế gốc.
- **Không bao giờ commit khóa thật hoặc webhook secret:** Luôn gắn `{{var.team.DOS_API_KEY}}` (hoặc Make Connection/Keychain) và `DOS_WEBHOOK_SECRET` trong workspace Make riêng tư của bạn — tuyệt đối không đưa file đã điền khóa lên kho mã nguồn công khai.
- **Cô lập tổ chức phía máy chủ:** `tenant_org_id` luôn được xác định phía server trên `api.dos.ai`, không bao giờ truyền trong JSON gửi đi.
- **Cổng chặn chống bịa đặt & Fail-Closed:** Mọi module HTTP đều đặt `handleErrors: false` để mã lỗi khác 2xx đi vào nhánh từ chối/`HOLD` an toàn, giữ nguyên Canonical URI (`node_uri`), `official_url` và `human_review_required: true`.
- **Miễn trừ trách nhiệm:** Không phải tư vấn pháp lý hoặc thuế (Not legal or tax advice). Luôn đối chiếu văn bản quy phạm pháp luật gốc tại `https://vbpl.vn`, `https://dichvucong.gov.vn/` và tham vấn luật sư hoặc chuyên gia thuế có chứng chỉ.
