# `dos-law` (Ruby 3.2+ SDK)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

SDK Ruby 3.2+ chính thức **không phụ thuộc thư viện ngoài** (*zero-dependency*, giấy phép `Apache-2.0`) cho **DOS Legal Core API (`https://api.dos.ai/v1/law`, `https://api.dos.ai/mcp/law`, [Luat.app](https://luat.app))**:

- `DosLaw::Client` — Client REST v1 bao phủ đầy đủ **37 thao tác OpenAPI v1** trên 34 đường dẫn + `get_openapi_spec` (`https://api.dos.ai/v1/law`), bắt buộc `https://` cho máy chủ ngoài *loopback* (chống SSRF), tự động thử lại có giới hạn cho HTTP `429`/`503` tuân theo `Retry-After` (có trần), truyền `X-Request-Id`, từ chối `tenant_org_id` phía client, hỗ trợ tải nhị phân `.docx`, và dùng thư viện chuẩn `Net::HTTP` thuần Ruby.
- `DosLaw::McpClient` — Client Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`) kết nối tới `https://api.dos.ai/mcp/law`, hỗ trợ bắt tay `initialize_session` (`initialize` + `notifications/initialized`), duy trì phiên `Mcp-Session-Id`, header `MCP-Protocol-Version: 2025-03-26`, giải mã cả `application/json` lẫn `text/event-stream` (SSE), `list_tools`, `call_tool` và đủ **22 hàm công cụ MCP chuẩn** (17 Miễn phí + 5 Trả phí).
- `DosLaw::Uri` — Phân tích, kiểm tra hợp lệ, chuẩn hóa số hiệu văn bản và tạo Canonical ELI/AKN URI (`parse_canonical_uri`, `valid_canonical_uri?`, `valid_document_uri?`, `build_document_uri`, `build_node_uri`, `is_consolidated_legal_doc_ref` nhận diện văn bản hợp nhất `VBHN` chỉ mang tính tham khảo biên tập, cùng các hàm kiểm tra Án lệ, Biểu mẫu, Mã HS và Thủ tục hành chính DVCQG).
- `DosLaw::TaxCode` — Bộ kiểm tra, chuẩn hóa và phân loại MST / CCCD HKD Việt Nam chuẩn ASCII nghiêm ngặt (`valid?`, `normalize`, `classify_kind` -> `enterprise`, `branch`, `household`) kèm hàm kiểm tra chữ số kiểm soát MST theo quy định Bộ Tài chính (`valid_check_digit?`).
- `DosLaw::Webhooks` — Ký và xác thực chữ ký `HMAC-SHA256` theo thời gian hằng (`OpenSSL.fixed_length_secure_compare`) cho `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id` (UUID chuẩn), `X-DOS-Legal-Signature: v1=...` với cửa sổ chống phát lại ±300 giây và bộ phân tích sự kiện cho cả 4 nhánh schema webhook.
- `DosLaw::ApiError` — Ánh xạ lỗi có cấu trúc cho toàn bộ **13 mã lỗi `LawErrorCode`** (`http_status`, `error_code`, `request_id`, `retry_after_seconds`, `details`), tự động che giấu mọi khóa `dos_sk_...` và Bearer token.

> **Tuyên bố miễn trừ trách nhiệm:** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

## Cài đặt

### RubyGems / Bundler / Mã nguồn

```ruby
# Gemfile (RubyGems khi phát hành, hoặc trực tiếp từ Git):
gem "dos-law", "~> 0.55.0"
# Hoặc cài từ mã nguồn:
# gem "dos-law", git: "https://github.com/DOS/Luat.git", glob: "sdks/ruby/dos-law.gemspec"
```

```bash
gem install dos-law
```

Yêu cầu Ruby `>= 3.2.0` (đã kiểm thử trên Ruby 3.2–4.0), **không có phụ thuộc gem ngoài ở runtime** (chỉ dùng thư viện chuẩn Ruby: `net/http`, `json`, `openssl`, `uri`, `time`, `date`, `ipaddr`, `securerandom`).

Quản lý API key tại **[https://luat.app/api-mcp](https://luat.app/api-mcp)**. Không bao giờ commit khóa `dos_sk_...` thật vào mã nguồn.

## Hướng dẫn nhanh

### 1. Tìm kiếm pháp luật lưỡng thời & Lọc danh mục (REST v1)

```ruby
require "dos_law"

client = DosLaw::Client.new(
  api_key: ENV.fetch("DOS_API_KEY"),
  max_retries: 2
)

begin
  pack = client.search_laws(
    query: "hóa đơn điện tử khởi tạo từ máy tính tiền",
    domains: %w[tax einvoice],
    as_of_date: "2026-01-01",
    doc_type: "nd",
    status: "effective",
    year: 2020,
    search_in: "content"
  )

  puts "Độ tin cậy=#{pack["confidence"]}, Số trích dẫn=#{pack["evidence"].length}"
  pack["evidence"].each do |item|
    puts "- #{item["doc_number"]} (#{item["node_uri"]}): #{item["excerpt"]}"
  end
rescue DosLaw::ApiError => e
  warn "Lỗi API #{e.http_status} (#{e.error_code || "UNKNOWN"}, request_id=#{e.request_id || "none"}): #{e.message}"
end
```

### 2. Gọi công cụ Streamable HTTP MCP `2025-03-26`

```ruby
require "dos_law"

mcp = DosLaw::McpClient.new(api_key: ENV.fetch("DOS_API_KEY"))
mcp.initialize_session

res = mcp.check_effectiveness(
  doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
  as_of_date: "2025-12-31"
)

eff = DosLaw::McpClient.extract_structured_content(res)
puts eff["effectiveness_status"]
```

### 3. Xác thực Webhook Legal Watch, Canonical URI & Mã số thuế (MST)

```ruby
require "dos_law"

# Xác thực HMAC-SHA256 thời gian hằng với cửa sổ chống phát lại ±300 giây:
verified = DosLaw::Webhooks.assert_valid_webhook_signature!(
  ENV.fetch("DOS_LEGAL_WEBHOOK_SECRET"),
  raw_request_body,
  request_headers
)
event = DosLaw::Webhooks.parse_webhook_event(raw_request_body)
puts "Đã xác thực delivery #{verified[:delivery_id]} (#{event["event_type"]})"

# Phân tích Canonical ELI/AKN URI & nhận diện VBHN:
parsed = DosLaw::Uri.parse_canonical_uri("vn/nd/2020/123-nd-cp/art-10/cl-2")
DosLaw::Uri.is_consolidated_legal_doc_ref("vn/vbhn/2025/01-vbhn-vpqh") # => true (văn bản hợp nhất tham khảo)

# Kiểm tra MST / CCCD HKD Việt Nam:
DosLaw::TaxCode.valid?("0101234567-001")        # => true
DosLaw::TaxCode.classify_kind("0101234567-001") # => "branch"
```

## Tích hợp với Ruby on Rails

```ruby
class DosLawWebhooksController < ActionController::API
  def create
    raw_body = request.raw_post
    headers = {
      DosLaw::Webhooks::HEADER_TIMESTAMP => request.headers[DosLaw::Webhooks::HEADER_TIMESTAMP],
      DosLaw::Webhooks::HEADER_DELIVERY_ID => request.headers[DosLaw::Webhooks::HEADER_DELIVERY_ID],
      DosLaw::Webhooks::HEADER_SIGNATURE => request.headers[DosLaw::Webhooks::HEADER_SIGNATURE],
    }

    verified = DosLaw::Webhooks.assert_valid_webhook_signature!(
      ENV.fetch("DOS_LEGAL_WEBHOOK_SECRET"),
      raw_body,
      headers
    )
    event = DosLaw::Webhooks.parse_webhook_event(raw_body)
    unless event["delivery_id"] == verified[:delivery_id]
      return render json: { error: "WEBHOOK_SIGNATURE_INVALID", message: "delivery_id header/body mismatch" }, status: :unauthorized
    end

    # Xử lý event["event_type"] đảm bảo idempotent theo event["delivery_id"] trong thân JSON đã ký
    render json: { status: "processed", delivery_id: event["delivery_id"], event_type: event["event_type"] }
  rescue DosLaw::ApiError => e
    render json: { error: e.error_code, message: e.message }, status: :unauthorized
  rescue ArgumentError => e
    render json: { error: "INVALID_PAYLOAD", message: e.message }, status: :bad_request
  end
end
```

## Phạm vi Endpoint & Công cụ

- **37 thao tác REST v1 (+ `get_openapi_spec`):** `browse_catalog`, `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic`, `get_wiki_topic_by_slug`, `verify_citation`, `check_obligations`, `assess_regulatory_impact` (bắt buộc `date_a <= date_b`, luôn yêu cầu `human_review_required: true`), `subscribe_changes`, `list_watch_subscriptions`, `delete_watch_subscription`, `submit_feedback`, `list_annotations`, `create_annotation`, `delete_annotation`, `get_entitlements`, `check_business_risk`, `check_invoice_vendor_risk`, `list_mst_watchlist`, `add_mst_watchlist`, `delete_mst_watchlist_item`, `create_business_risk_correction`, `search_case_law_precedents`, `get_case_law_precedent`, `list_templates`, `get_template_by_id`, `download_template_docx`, `search_hs_codes`, `get_hs_code_detail`, `calculate_hs_tariff`, `search_procedures`, `get_procedure`, `get_openapi_spec`.
- **22 công cụ MCP `2025-03-26` (17 Miễn phí + 5 Trả phí):** `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic`, `verify_citation`, `check_obligations`, `subscribe_changes`, `assess_regulatory_impact`, `search_precedents`, `get_precedent`, `search_templates`, `get_template`, `check_business_risk`, `check_invoice_vendor_risk`, `search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure`.
- **Bảo mật & An toàn ghi dữ liệu:** Các thao tác ghi (`subscribe_changes`, `submit_feedback`, `create_annotation`, `add_mst_watchlist`, `create_business_risk_correction`) không bao giờ tự động thử lại; `tenant_org_id` bị từ chối nghiêm ngặt phía client; từ chối `base_url` dùng `http://` ngoài *loopback* và `webhook_url` không dùng `https://` hoặc trỏ tới IP nội bộ; API key luôn được ẩn khỏi `ApiError` và `#inspect`.

## Phát triển & Kiểm thử

```bash
ruby sdks/ruby/test/run_tests.rb
cd sdks/ruby && gem build dos-law.gemspec
```
