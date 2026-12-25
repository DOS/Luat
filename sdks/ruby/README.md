# `dos-law` (Ruby 3.2+ SDK)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Official, zero-dependency Ruby 3.2+ SDK (`Apache-2.0`) for **DOS Legal Core API (`https://api.dos.ai/v1/law`, `https://api.dos.ai/mcp/law`, [Luat.app](https://luat.app))**:

- `DosLaw::Client` — REST v1 client covering all **37 verified OpenAPI v1 operations** across 34 paths + `get_openapi_spec` (`https://api.dos.ai/v1/law`), with HTTPS/SSRF enforcement on non-loopback URLs, bounded automatic retries on HTTP `429`/`503` honoring `Retry-After` (capped), `X-Request-Id` propagation, strict server-bound `tenant_org_id` client-side rejection, binary `.docx` download support, and injectable HTTP transport using Ruby's pure stdlib `Net::HTTP`.
- `DosLaw::McpClient` — Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`) client targeting `https://api.dos.ai/mcp/law`, supporting `initialize_session` (`initialize` + `notifications/initialized`), sticky `Mcp-Session-Id` tracking, `MCP-Protocol-Version: 2025-03-26`, both `application/json` and `text/event-stream` (SSE) responses, `list_tools`, `call_tool`, and typed helpers for all **22 canonical MCP tools** (17 Free + 5 Paid).
- `DosLaw::Uri` — Canonical ELI/AKN URI parser, validator, normalizer, and builders (`parse_canonical_uri`, `valid_canonical_uri?`, `valid_document_uri?`, `build_document_uri`, `build_node_uri`, `is_consolidated_legal_doc_ref` for non-operative `VBHN` references, plus Case Law, Template, HS Code, and DVCQG Procedure validators).
- `DosLaw::TaxCode` — Strict ASCII Vietnamese MST / CCCD HKD validator, normalizer, classifier (`valid?`, `normalize`, `classify_kind` -> `enterprise`, `branch`, `household`), and Ministry of Finance modulo-11 check-digit helper (`valid_check_digit?`).
- `DosLaw::Webhooks` — Constant-time (`OpenSSL.fixed_length_secure_compare`) `HMAC-SHA256` webhook signing and verification (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id` strict UUID, `X-DOS-Legal-Signature: v1=...`) with ±300s replay protection and structured event parsing across all 4 discriminated webhook event schema branches.
- `DosLaw::ApiError` — Structured error mapping across all **13 `LawErrorCode` values** (`http_status`, `error_code`, `request_id`, `retry_after_seconds`, `details`) with automatic `dos_sk_...` API key and Bearer token redaction.

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.

## Installation

### RubyGems / Bundler / Source

```ruby
# Gemfile (RubyGems once published, or directly from Git):
gem "dos-law", "~> 0.51.0"
# Or from source:
# gem "dos-law", git: "https://github.com/DOS/Luat.git", glob: "sdks/ruby/dos-law.gemspec"
```

```bash
gem install dos-law
```

Requires Ruby `>= 3.2.0` (verified on Ruby 3.2–4.0) with **zero runtime gem dependencies** (pure Ruby standard library only: `net/http`, `json`, `openssl`, `uri`, `time`, `date`, `ipaddr`, `securerandom`).

Manage your API keys at **[https://luat.app/api-mcp](https://luat.app/api-mcp)**. Never commit real `dos_sk_...` keys to source control.

## Quickstart

### 1. Bitemporal Legal Search & Catalog Filtering (REST v1)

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

  puts "Confidence=#{pack["confidence"]}, Matches=#{pack["evidence"].length}"
  pack["evidence"].each do |item|
    puts "- #{item["doc_number"]} (#{item["node_uri"]}): #{item["excerpt"]}"
  end
rescue DosLaw::ApiError => e
  warn "API error #{e.http_status} (#{e.error_code || "UNKNOWN"}, request_id=#{e.request_id || "none"}): #{e.message}"
end
```

### 2. Streamable HTTP MCP `2025-03-26` Tool Call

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

### 3. Legal Watch Webhook Verification, Canonical URI & Tax Code Helpers

```ruby
require "dos_law"

# Constant-time HMAC-SHA256 verification with ±300s replay protection:
verified = DosLaw::Webhooks.assert_valid_webhook_signature!(
  ENV.fetch("DOS_LEGAL_WEBHOOK_SECRET"),
  raw_request_body,
  request_headers
)
event = DosLaw::Webhooks.parse_webhook_event(raw_request_body)
puts "Verified delivery #{verified[:delivery_id]} (#{event["event_type"]})"

# Canonical ELI/AKN URI & VBHN helper:
parsed = DosLaw::Uri.parse_canonical_uri("vn/nd/2020/123-nd-cp/art-10/cl-2")
# => { doc_uri: "vn/nd/2020/123-nd-cp", node_type: "clause", ... }
DosLaw::Uri.is_consolidated_legal_doc_ref("vn/vbhn/2025/01-vbhn-vpqh") # => true (non-operative reference)

# Vietnam MST / CCCD HKD validator:
DosLaw::TaxCode.valid?("0101234567-001")        # => true
DosLaw::TaxCode.classify_kind("0101234567-001") # => "branch"
```

## Ruby on Rails Webhook Controller Example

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

    # Process event["event_type"] idempotently keyed by the signed body event["delivery_id"]
    render json: { status: "processed", delivery_id: event["delivery_id"], event_type: event["event_type"] }
  rescue DosLaw::ApiError => e
    render json: { error: e.error_code, message: e.message }, status: :unauthorized
  rescue ArgumentError => e
    render json: { error: "INVALID_PAYLOAD", message: e.message }, status: :bad_request
  end
end
```

## Endpoint & Tool Coverage

- **37 REST v1 operations (+ `get_openapi_spec`):** `browse_catalog`, `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic`, `get_wiki_topic_by_slug`, `verify_citation`, `check_obligations`, `assess_regulatory_impact` (enforces `date_a <= date_b`, always `human_review_required: true`), `subscribe_changes`, `list_watch_subscriptions`, `delete_watch_subscription`, `submit_feedback`, `list_annotations`, `create_annotation`, `delete_annotation`, `get_entitlements`, `check_business_risk`, `check_invoice_vendor_risk`, `list_mst_watchlist`, `add_mst_watchlist`, `delete_mst_watchlist_item`, `create_business_risk_correction`, `search_case_law_precedents`, `get_case_law_precedent`, `list_templates`, `get_template_by_id`, `download_template_docx`, `search_hs_codes`, `get_hs_code_detail`, `calculate_hs_tariff`, `search_procedures`, `get_procedure`, `get_openapi_spec`.
- **22 MCP `2025-03-26` tools (17 Free + 5 Paid):** `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic`, `verify_citation`, `check_obligations`, `subscribe_changes`, `assess_regulatory_impact`, `search_precedents`, `get_precedent`, `search_templates`, `get_template`, `check_business_risk`, `check_invoice_vendor_risk`, `search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure`.
- **Security & Write Safety:** Mutating calls (`subscribe_changes`, `submit_feedback`, `create_annotation`, `add_mst_watchlist`, `create_business_risk_correction`) are never auto-retried; `tenant_org_id` is strictly rejected client-side; non-loopback `http://` base URLs and non-HTTPS or private/loopback `webhook_url` values are rejected; API keys are redacted from `ApiError` messages, details, and `#inspect`.

## Development & Tests

```bash
ruby sdks/ruby/test/run_tests.rb
cd sdks/ruby && gem build dos-law.gemspec
```
