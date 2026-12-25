#!/usr/bin/env ruby
# frozen_string_literal: true

# Zero-dependency pure Ruby 3.2+ / 4.0 test suite for the dos-law gem.
# Uses a pure stdlib TCPServer loopback mock HTTP server (no external gems required).

$LOAD_PATH.unshift(File.expand_path("../lib", __dir__))

require "json"
require "socket"
require "uri"
require "dos_law"

class TestRunner
  attr_reader :passed, :failed

  def initialize
    @passed = 0
    @failed = []
  end

  def test(name)
    yield
    @passed += 1
  rescue StandardError => e
    @failed << "#{name}: #{e.class}: #{e.message}\n  #{e.backtrace&.first(3)&.join("\n  ")}"
  end

  def assert(cond, msg = "assertion failed")
    raise msg unless cond
  end

  def assert_equal(expected, actual, msg = nil)
    return if expected == actual

    raise "#{msg || "assert_equal failed"}: expected #{expected.inspect}, got #{actual.inspect}"
  end

  def assert_raises(klass, msg = nil)
    yield
    raise "#{msg || "assert_raises failed"}: expected #{klass} to be raised, but nothing was raised"
  rescue klass => e
    e
  end
end

# Lightweight pure-Ruby HTTP/1.1 loopback mock server built on TCPServer.
class LoopbackHttpServer
  attr_reader :port, :requests

  def initialize(&handler)
    @handler = handler
    @server = TCPServer.new("127.0.0.1", 0)
    @port = @server.addr[1]
    @requests = []
    @running = true
    @thread = Thread.new { serve_loop }
  end

  def url(path = "")
    "http://127.0.0.1:#{@port}#{path}"
  end

  def close
    @running = false
    @server.close rescue nil
    @thread.join(2)
  end

  private

  def serve_loop
    while @running
      client = begin
        @server.accept
      rescue IOError, Errno::EBADF
        break
      end
      handle_connection(client)
    end
  end

  def handle_connection(sock)
    request_line = sock.gets("\r\n")
    return if request_line.nil?

    method, target, = request_line.strip.split(" ", 3)
    headers = {}
    while (line = sock.gets("\r\n"))
      break if line == "\r\n" || line.empty?
      k, v = line.split(":", 2)
      headers[k.strip.downcase] = v.to_s.strip if k
    end

    content_length = headers["content-length"].to_i
    body = content_length > 0 ? (sock.read(content_length) || "".b) : "".b

    uri = URI.parse("http://127.0.0.1#{target}")
    req = {
      method: method,
      target: target,
      path: uri.path,
      query: uri.query.to_s,
      headers: headers,
      body: body,
    }
    @requests << req

    status, resp_headers, resp_body = @handler.call(req)
    raw_body = (resp_body || "".b).b
    out_headers = {
      "Content-Length" => raw_body.bytesize.to_s,
      "Connection" => "close",
    }.merge(resp_headers || {})

    head = +"HTTP/1.1 #{status} OK\r\n"
    out_headers.each { |k, v| head << "#{k}: #{v}\r\n" }
    head << "\r\n"
    sock.write(head.b + raw_body)
  rescue StandardError => e
    err_body = JSON.generate({ "error" => { "code" => "INTERNAL_ERROR", "message" => e.message } }).b
    sock.write("HTTP/1.1 500 Internal Server Error\r\nContent-Type: application/json\r\nContent-Length: #{err_body.bytesize}\r\nConnection: close\r\n\r\n".b + err_body) rescue nil
  ensure
    sock.close rescue nil
  end
end

r = TestRunner.new

# -----------------------------------------------------------------------------
# 1. Version & Constants Tests
# -----------------------------------------------------------------------------
r.test("version and default endpoint constants") do
  r.assert_equal "0.50.0", DosLaw::VERSION
  r.assert_equal "0.50.0", DosLaw::SDK_VERSION
  r.assert_equal "https://api.dos.ai/v1/law", DosLaw::DEFAULT_BASE_URL
  r.assert_equal "https://api.dos.ai/mcp/law", DosLaw::DEFAULT_MCP_URL
  r.assert_equal "2025-03-26", DosLaw::MCP_PROTOCOL_VERSION
  r.assert_equal "dos-law-ruby/0.50.0", DosLaw::DEFAULT_USER_AGENT
end

r.test("schema constants parity (13 errors, 15 doc_types, 64 provinces, 22 MCP tools)") do
  r.assert_equal 13, DosLaw::Constants::LAW_ERROR_CODES.length
  r.assert DosLaw::Constants::LAW_ERROR_CODES.include?("AI_DISABLED")
  r.assert_equal 15, DosLaw::Constants::DOC_TYPES.length
  r.assert_equal 28, DosLaw::Constants::CATALOG_DOC_TYPE_INPUTS.length
  r.assert_equal 64, DosLaw::Constants::VIETNAM_PROVINCE_CODES.length
  r.assert_equal 64, DosLaw::Constants::VIETNAM_PROVINCE_CODES.uniq.length
  r.assert_equal 22, DosLaw::Constants::MCP_TOOL_NAMES.length
  r.assert_equal 160, DosLaw::Constants::CATALOG_QUERY_MAX_LENGTH
  r.assert_equal 21, DosLaw::Constants::HS_TARIFF_REGIMES.length
  r.assert_equal 16, DosLaw::Constants::HS_FTA_REGIMES.length
end

# -----------------------------------------------------------------------------
# 2. DosLaw::Uri & VBHN Tests
# -----------------------------------------------------------------------------
r.test("Uri.normalize_doc_number folds Vietnamese diacritics") do
  r.assert_equal "123-2020-nd-cp", DosLaw::Uri.normalize_doc_number("123/2020/NĐ-CP")
  r.assert_equal "38-2019-qh14", DosLaw::Uri.normalize_doc_number("38/2019/QH14")
  r.assert_equal "01-vbhn-vpqh", DosLaw::Uri.normalize_doc_number(" 01/VBHN-VPQH ")
  r.assert_equal "hoa-don-dien-tu", DosLaw::Uri.normalize_doc_number("Hóa đơn điện tử")
end

r.test("Uri.parse_canonical_uri validates depth, doc_types, and rejects invalid inputs") do
  parsed = DosLaw::Uri.parse_canonical_uri("vn/nd/2020/123-nd-cp/art-10/cl-2/pt-a")
  r.assert !parsed.nil?
  r.assert_equal "vn", parsed[:country]
  r.assert_equal "nd", parsed[:doc_type]
  r.assert_equal 2020, parsed[:year]
  r.assert_equal "123-nd-cp", parsed[:normalized_number]
  r.assert_equal "vn/nd/2020/123-nd-cp", parsed[:doc_uri]
  r.assert_equal "point", parsed[:node_type]
  r.assert_equal false, parsed[:is_document_uri]
  r.assert_equal [{ prefix: "art", id: "10" }, { prefix: "cl", id: "2" }, { prefix: "pt", id: "a" }], parsed[:segments]

  r.assert_equal true, DosLaw::Uri.valid_document_uri?("vn/luat/2019/38-2019-qh14")
  r.assert_equal false, DosLaw::Uri.valid_document_uri?("vn/nd/2020/123-nd-cp/art-10")
  r.assert_equal "vn/nd/2020/123-nd-cp", DosLaw::Uri.extract_document_uri("vn/nd/2020/123-nd-cp/art-10/cl-2")

  built_doc = DosLaw::Uri.build_document_uri("ND", 2020, "123-nd-cp")
  r.assert_equal "vn/nd/2020/123-nd-cp", built_doc
  built_node = DosLaw::Uri.build_node_uri(built_doc, [{ prefix: "art", id: "10" }, { prefix: "cl", id: "2" }])
  r.assert_equal "vn/nd/2020/123-nd-cp/art-10/cl-2", built_node

  [
    "",
    "vn/nd",
    "us/nd/2020/123-nd-cp",
    "vn/unknown/2020/123-nd-cp",
    "vn/nd/1899/123-nd-cp",
    "vn/nd/2200/123-nd-cp",
    "vn/ND/2020/123-nd-cp",
    "vn/nd/2020/123-nd-cp/cl-2/art-10",
    "vn/nd/2020/123-nd-cp/part-1/app-1",
    "vn/nd/2020/123-nd-cp/art-1/art-2",
    " vn/nd/2020/123-nd-cp",
    "vn/nd/2020/../123-nd-cp",
    "vn/nd/2020//123-nd-cp",
    "vn/nd/2020\\123-nd-cp",
    "vn/nd/2020/#{"a" * 65}",
    "vn/nd/2020/123-nd-cp/art-#{"a" * 250}",
  ].each do |bad|
    r.assert_equal false, DosLaw::Uri.valid_canonical_uri?(bad), "Expected invalid URI: #{bad.inspect}"
  end
end

r.test("Uri.is_consolidated_legal_doc_ref detects VBHN references") do
  r.assert_equal true, DosLaw::Uri.is_consolidated_legal_doc_ref("vn/vbhn/2025/01-vbhn-vpqh", nil)
  r.assert_equal true, DosLaw::Uri.is_consolidated_legal_doc_ref("VN/VBHN/2025/01-vbhn-vpqh/art-10", "")
  r.assert_equal true, DosLaw::Uri.is_consolidated_legal_doc_ref(nil, "01/VBHN-VPQH")
  r.assert_equal true, DosLaw::Uri.is_consolidated_legal_doc_ref("vn/nd/2020/123-nd-cp", "01/VBHN-BTC")
  r.assert_equal false, DosLaw::Uri.is_consolidated_legal_doc_ref("vn/nd/2020/123-nd-cp", "123/2020/NĐ-CP")
  r.assert_equal false, DosLaw::Uri.is_consolidated_legal_doc_ref("vn/nd/2020/123-nd-cp", "01/VBHNA-VPQH")
  r.assert_equal false, DosLaw::Uri.is_consolidated_legal_doc_ref(nil, nil)
end

# -----------------------------------------------------------------------------
# 3. DosLaw::TaxCode Tests
# -----------------------------------------------------------------------------
r.test("TaxCode validation, normalization, classification, and MST check-digit") do
  r.assert_equal true, DosLaw::TaxCode.valid?("0101234567")
  r.assert_equal "enterprise", DosLaw::TaxCode.classify_kind("0101234567")
  r.assert_equal true, DosLaw::TaxCode.valid?("0101234567-001")
  r.assert_equal "branch", DosLaw::TaxCode.classify_kind("0101234567-001")
  r.assert_equal true, DosLaw::TaxCode.valid?("012345678901")
  r.assert_equal "household", DosLaw::TaxCode.classify_kind("012345678901")
  r.assert_equal "0101234567", DosLaw::TaxCode.normalize("  0101234567\t")

  # Mod-11 check digit: 010123456 -> weighted sum = 192 -> 192 % 11 = 5 -> 10 - 5 = 5
  r.assert_equal true, DosLaw::TaxCode.valid_check_digit?("0101234565")
  r.assert_equal true, DosLaw::TaxCode.valid_check_digit?("0101234565-001")
  r.assert_equal false, DosLaw::TaxCode.valid_check_digit?("0101234567")
  r.assert_equal false, DosLaw::TaxCode.valid_check_digit?("012345678901")

  ["", "123456789", "0101234567-01", "0101234567\n", " 0101234567", "٠١٠١٢٣٤٥٦٧", "０１０１２３４５６７"].each do |bad|
    r.assert_equal false, DosLaw::TaxCode.valid?(bad), "Expected invalid tax code: #{bad.inspect}"
  end
  r.assert_raises(ArgumentError) { DosLaw::TaxCode.classify_kind("bad") }
  r.assert_raises(ArgumentError) { DosLaw::TaxCode.normalize("0101234567\n") }
end

# -----------------------------------------------------------------------------
# 4. DosLaw::Webhooks Tests
# -----------------------------------------------------------------------------
r.test("Webhooks HMAC-SHA256 signing, verification, replay window, and event parsing") do
  secret = "whsec_ruby_sdk_test_secret_1234567890"
  body = JSON.generate({
    "event_type" => "legal.document.amended",
    "delivery_id" => "01950000-0000-7000-8000-000000000111",
    "occurred_at" => "2026-12-25T10:00:00Z",
    "doc_uri" => "vn/nd/2020/123-nd-cp",
  })
  ts = 1_765_400_000
  deliv = "01950000-0000-7000-8000-000000000111"

  signed = DosLaw::Webhooks.sign_webhook_payload(secret, body, timestamp_sec: ts, delivery_id: deliv)
  r.assert signed[:signature].start_with?("v1=")
  r.assert_equal 67, signed[:signature].length

  ok = DosLaw::Webhooks.verify_webhook_signature(secret, body, signed[:headers], now_seconds: ts + 10)
  r.assert_equal true, ok[:valid]
  r.assert_equal deliv, ok[:delivery_id]
  r.assert_equal ts, ok[:timestamp]

  asserted = DosLaw::Webhooks.assert_valid_webhook_signature!(secret, body, signed[:headers], now_seconds: ts + 10)
  r.assert_equal deliv, asserted[:delivery_id]

  # Case-insensitive headers
  lower_hdrs = signed[:headers].transform_keys(&:downcase)
  ok_lower = DosLaw::Webhooks.verify_webhook_signature(secret, body, lower_hdrs, now_seconds: ts)
  r.assert_equal true, ok_lower[:valid]

  # Replay expired past and future (±300s)
  past = DosLaw::Webhooks.verify_webhook_signature(secret, body, signed[:headers], now_seconds: ts + 301)
  r.assert_equal false, past[:valid]
  r.assert_equal "WEBHOOK_REPLAY_EXPIRED", past[:code]

  future = DosLaw::Webhooks.verify_webhook_signature(secret, body, signed[:headers], now_seconds: ts - 301)
  r.assert_equal false, future[:valid]
  r.assert_equal "WEBHOOK_REPLAY_EXPIRED", future[:code]

  # Wrong secret & tampered body
  wrong = DosLaw::Webhooks.verify_webhook_signature("#{secret}_bad", body, signed[:headers], now_seconds: ts)
  r.assert_equal "WEBHOOK_SIGNATURE_INVALID", wrong[:code]

  tampered = DosLaw::Webhooks.verify_webhook_signature(secret, "#{body} ", signed[:headers], now_seconds: ts)
  r.assert_equal "WEBHOOK_SIGNATURE_INVALID", tampered[:code]

  # Duplicate & comma-joined header rejection
  dup_hdrs = signed[:headers].merge(DosLaw::Webhooks::HEADER_TIMESTAMP => [ts.to_s, ts.to_s])
  dup = DosLaw::Webhooks.verify_webhook_signature(secret, body, dup_hdrs, now_seconds: ts)
  r.assert_equal "WEBHOOK_SIGNATURE_INVALID", dup[:code]

  comma_hdrs = signed[:headers].merge(DosLaw::Webhooks::HEADER_TIMESTAMP => "#{ts},#{ts}")
  comma = DosLaw::Webhooks.verify_webhook_signature(secret, body, comma_hdrs, now_seconds: ts)
  r.assert_equal "WEBHOOK_SIGNATURE_INVALID", comma[:code]

  err = r.assert_raises(DosLaw::ApiError) do
    DosLaw::Webhooks.assert_valid_webhook_signature!(secret, "#{body}!", signed[:headers], now_seconds: ts)
  end
  r.assert_equal 401, err.http_status
  r.assert_equal "WEBHOOK_SIGNATURE_INVALID", err.error_code

  # Parse all 4 discriminated webhook event schema branches
  [
    { "event_type" => "legal.document.published", "delivery_id" => deliv, "occurred_at" => "2026-12-25T10:00:00Z" },
    { "event_type" => "legal.obligation.impacted", "delivery_id" => deliv, "occurred_at" => "2026-12-25T10:00:00Z" },
    { "event_type" => "business.risk.detected", "delivery_id" => deliv, "occurred_at" => "2026-12-25T10:00:00Z" },
    { "event_type" => "business.status.changed", "delivery_id" => deliv, "occurred_at" => "2026-12-25T10:00:00Z" },
  ].each do |ev|
    parsed = DosLaw::Webhooks.parse_webhook_event(JSON.generate(ev))
    r.assert_equal ev["event_type"], parsed["event_type"]
  end

  r.assert_raises(ArgumentError) do
    DosLaw::Webhooks.parse_webhook_event(JSON.generate({ "event_type" => "unknown.event", "delivery_id" => deliv, "occurred_at" => "2026-12-25T10:00:00Z" }))
  end
end

# -----------------------------------------------------------------------------
# 5. Security Guards (HTTPS/SSRF, tenant_org_id, date_a <= date_b, Secret Redaction)
# -----------------------------------------------------------------------------
r.test("HTTPS/SSRF base URL guard allows loopback and blocks non-HTTPS remote hosts") do
  c1 = DosLaw::Client.new(api_key: "dos_sk_test_1234567890", base_url: "http://127.0.0.1:8080/v1/law")
  r.assert_equal "http://127.0.0.1:8080/v1/law", c1.base_url
  r.assert !c1.inspect.include?("dos_sk_test_1234567890")
  r.assert c1.inspect.include?("[REDACTED]")

  c2 = DosLaw::Client.new(api_key: "dos_sk_test_1234567890", base_url: "http://localhost:8080/v1/law")
  r.assert_equal "http://localhost:8080/v1/law", c2.base_url

  r.assert_raises(ArgumentError) do
    DosLaw::Client.new(api_key: "dos_sk_test_1234567890", base_url: "http://api.dos.ai/v1/law")
  end
  r.assert_raises(ArgumentError) do
    DosLaw::Client.new(api_key: "dos_sk_test_1234567890", base_url: "ftp://api.dos.ai/v1/law")
  end
  r.assert_raises(ArgumentError) do
    DosLaw::Client.new(api_key: "dos_sk_test_1234567890", base_url: "https://user:pass@api.dos.ai/v1/law")
  end
  r.assert_raises(ArgumentError) do
    DosLaw::McpClient.new(api_key: "dos_sk_test_1234567890", endpoint: "http://api.dos.ai/mcp/law")
  end
end

r.test("strict client-side tenant_org_id rejection and date_a <= date_b validation") do
  client = DosLaw::Client.new(api_key: "dos_sk_test_1234567890", base_url: "http://127.0.0.1:9/v1/law")
  mcp = DosLaw::McpClient.new(api_key: "dos_sk_test_1234567890", endpoint: "http://127.0.0.1:9/mcp/law")

  r.assert_raises(ArgumentError) do
    client.subscribe_changes(domains: ["tax"], tenant_org_id: "org_spoof", webhook_url: "https://example.com/hook")
  end
  r.assert_raises(ArgumentError) do
    client.subscribe_changes(domains: ["tax"], webhook_url: "http://example.com/hook")
  end
  r.assert_raises(ArgumentError) do
    client.subscribe_changes(domains: ["tax"], webhook_url: "https://169.254.169.254/latest/meta-data")
  end
  r.assert_raises(ArgumentError) do
    client.assess_regulatory_impact(
      node_uri: "vn/nd/2020/123-nd-cp/art-10",
      date_a: "2026-07-01",
      date_b: "2025-01-01",
      entity_profile: { entity_type: "sme" }
    )
  end
  r.assert_raises(ArgumentError) do
    client.assess_regulatory_impact(
      node_uri: "vn/nd/2020/123-nd-cp/art-10",
      date_a: "2025-01-01",
      date_b: "2026-07-01",
      tenant_org_id: "org_spoof",
      entity_profile: { entity_type: "sme" }
    )
  end
  r.assert_raises(ArgumentError) do
    mcp.call_tool("subscribe_changes", domains: ["tax"], tenant_org_id: "org_spoof")
  end
end

# -----------------------------------------------------------------------------
# 6. Full 37-op REST v1 + Retries + Error Codes over Loopback TCPServer
# -----------------------------------------------------------------------------
r.test("REST Client covers all 37 OpenAPI operations + openapi.json over loopback HTTP") do
  api_key = "dos_sk_ruby_loopback_secret_987654"
  pkzip_bytes = "PK\x03\x04\x14\x00\x00\x00\x08\x00ruby-docx-binary-\xFF\xFE\x00\x01".b

  server = LoopbackHttpServer.new do |req|
    unless req[:headers]["authorization"] == "Bearer #{api_key}"
      next [401, { "Content-Type" => "application/json", "X-Request-Id" => "req_unauth" },
            JSON.generate({ "error" => { "code" => "UNAUTHORIZED", "message" => "Bad key" } })]
    end

    if req[:path] == "/v1/law/templates/curated%3Ahdld-khong-xac-dinh-thoi-han/docx"
      next [
        200,
        {
          "Content-Type" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "Content-Disposition" => 'attachment; filename="hdld.docx"',
          "X-Request-Id" => "req_docx_01",
        },
        pkzip_bytes,
      ]
    end

    if req[:method] == "GET" && req[:path] == "/v1/law/annotations"
      next [200, { "Content-Type" => "application/json" }, JSON.generate([{ "id" => "ann-1", "kind" => "bookmark" }])]
    end

    [
      200,
      { "Content-Type" => "application/json", "X-Request-Id" => "req_ok" },
      JSON.generate({
        "ok" => true,
        "method" => req[:method],
        "path" => req[:path],
        "query" => req[:query],
      }),
    ]
  end

  begin
    client = DosLaw::Client.new(api_key: api_key, base_url: server.url("/v1/law"), max_retries: 0)

    r.assert_equal "/v1/law/catalog", client.browse_catalog(q: "hóa đơn", domain: "tax", page: 1, limit: 10)["path"]
    r.assert_equal "/v1/law/search", client.search_laws(query: "hóa đơn điện tử", domains: ["tax"], scope: "all", province: "ha-noi")["path"]
    r.assert_equal "/v1/law/article", client.get_article(node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2", as_of_date: "2026-01-01")["path"]
    r.assert_equal "/v1/law/as-of", client.get_law_as_of(doc_uri: "vn/nd/2020/123-nd-cp", as_of_date: "2026-01-01", locale: "vi")["path"]
    r.assert_equal "/v1/law/effectiveness", client.check_effectiveness(doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp", as_of_date: "2026-01-01")["path"]
    r.assert_equal "/v1/law/compare", client.compare_versions(node_uri: "vn/nd/2020/123-nd-cp/art-10", date_a: "2025-01-01", date_b: "2026-01-01")["path"]
    r.assert_equal "/v1/law/related", client.get_related_laws(doc_uri: "vn/nd/2020/123-nd-cp", depth: 2)["path"]
    r.assert_equal "/v1/law/recent-changes", client.get_recent_changes(since_date: "2026-01-01", impact_level: "high")["path"]
    r.assert_equal "/v1/law/wiki/topics", client.get_wiki_topic(slug_or_query: "hoa-don-dien-tu")["path"]
    r.assert_equal "/v1/law/wiki/topics/hoa-don-dien-tu", client.get_wiki_topic_by_slug("hoa-don-dien-tu", include_stale: true)["path"]
    r.assert_equal "/v1/law/citations/verify", client.verify_citation(claim_text: "claim", cited_doc_number: "123/2020/ND-CP")["path"]
    r.assert_equal "/v1/law/compliance/obligations", client.check_obligations(entity_profile: { entity_type: "sme" }, period_ym: "2026-07")["path"]
    r.assert_equal "/v1/law/compliance/impact", client.assess_regulatory_impact(node_uri: "vn/nd/2020/123-nd-cp/art-10", date_a: "2025-01-01", date_b: "2026-07-01", entity_profile: { entity_type: "sme" })["path"]
    r.assert_equal "/v1/law/watch/subscriptions", client.subscribe_changes(domains: ["tax"], webhook_url: "https://example.com/hook")["path"]
    r.assert_equal "/v1/law/watch/subscriptions", client.list_watch_subscriptions["path"]
    r.assert_equal "/v1/law/watch/subscriptions/01950000-0000-7000-8000-000000000010", client.delete_watch_subscription("01950000-0000-7000-8000-000000000010")["path"]
    r.assert_equal "/v1/law/feedback", client.submit_feedback(category: "text_error", summary: "Typo")["path"]
    r.assert_equal 1, client.list_annotations.length
    r.assert_equal "/v1/law/annotations", client.create_annotation(kind: "bookmark", node_uri: "vn/nd/2020/123-nd-cp/art-10", title: "Note")["path"]
    r.assert_equal "/v1/law/annotations/01950000-0000-7000-8000-000000000020", client.delete_annotation("01950000-0000-7000-8000-000000000020")["path"]
    r.assert_equal "/v1/law/entitlements", client.get_entitlements["path"]
    r.assert_equal "/v1/law/risk/lookup", client.check_business_risk(tax_code: "0101234567", include_industries: true)["path"]
    r.assert_equal "/v1/law/risk/invoice-check", client.check_invoice_vendor_risk(tax_code: "0101234567", invoice_date: "2026-01-15")["path"]
    r.assert_equal "/v1/law/risk/watchlist", client.list_mst_watchlist(limit: 10, offset: 0)["path"]
    r.assert_equal "/v1/law/risk/watchlist", client.add_mst_watchlist(items: [{ tax_code: "0101234567", label: "A" }])["path"]
    r.assert_equal "/v1/law/risk/watchlist/01950000-0000-7000-8000-000000000040", client.delete_mst_watchlist_item("01950000-0000-7000-8000-000000000040")["path"]
    r.assert_equal "/v1/law/risk/corrections", client.create_business_risk_correction(tax_code: "0101234567", evidence_note: "Fixed")["path"]
    r.assert_equal "/v1/law/case-law", client.search_case_law_precedents(domain: "dan-su", status: "active")["path"]
    r.assert_equal "/v1/law/case-law/an-le-so-01-2016-al", client.get_case_law_precedent("an-le-so-01-2016-al")["path"]
    r.assert_equal "/v1/law/templates", client.list_templates(source_type: "procedure", status: "valid")["path"]
    r.assert_equal "/v1/law/templates/proc%3A1.000123-mau-01", client.get_template_by_id("proc:1.000123-mau-01", as_of_date: "2026-12-20")["path"]

    docx = client.download_template_docx("curated:hdld-khong-xac-dinh-thoi-han")
    r.assert_equal pkzip_bytes, docx["data"]
    r.assert_equal "hdld.docx", docx["filename"]
    r.assert_equal "req_docx_01", docx["request_id"]
    r.assert_equal "hop-dong.docx", DosLaw::Client.parse_content_disposition_filename("attachment; filename*=UTF-8''hop-dong.docx")
    r.assert_equal nil, DosLaw::Client.parse_content_disposition_filename('attachment; filename="../evil.docx"')

    r.assert_equal "/v1/law/hs-codes", client.search_hs_codes(q: "laptop", chapter: "84", level: 8, regime: "EVFTA")["path"]
    r.assert_equal "/v1/law/hs-codes/84713020", client.get_hs_code_detail("8471.30.20", regime: "EVFTA")["path"]
    r.assert_equal "/v1/law/hs-codes/calculate", client.calculate_hs_tariff(hs_code: "8471.30.20", cif_value: 1000, currency: "USD", exchange_rate_vnd: 25_000, regime: "EVFTA")["path"]
    r.assert_equal "/v1/law/procedures", client.search_procedures(q: "hóa đơn", level: "ministry", full_process: true)["path"]
    r.assert_equal "/v1/law/procedures/1.002044", client.get_procedure("1.002044", as_of_date: "2025-07-01")["path"]
    r.assert_equal "/v1/law/openapi.json", client.get_openapi_spec["path"]

    r.assert_equal 38, server.requests.length
  ensure
    server.close
  end
end

r.test("REST bounded 429/503 retries honoring Retry-After, no retry on mutating writes, and all 13 LawErrorCode mappings") do
  attempts = 0
  slept = []
  api_key = "dos_sk_retry_secret_abcdef1234"

  server = LoopbackHttpServer.new do |req|
    attempts += 1
    if req[:path] == "/v1/law/search" && attempts == 1
      next [429, { "Content-Type" => "application/json", "Retry-After" => "2", "X-Request-Id" => "req_429" },
            JSON.generate({ "error" => { "code" => "RATE_LIMITED", "message" => "Slow down" } })]
    end
    if req[:path] == "/v1/law/search" && attempts == 2
      next [503, { "Content-Type" => "application/json", "X-Request-Id" => "req_503" },
            JSON.generate({ "error" => { "code" => "INTERNAL_ERROR", "message" => "Unavailable" } })]
    end
    if req[:path] == "/v1/law/watch/subscriptions"
      next [503, { "Content-Type" => "application/json", "X-Request-Id" => "req_mut_503" },
            JSON.generate({ "error" => { "code" => "INTERNAL_ERROR", "message" => "Leaked #{api_key}" } })]
    end
    if req[:path].start_with?("/v1/law/wiki/topics/")
      err_code = req[:path].split("/").last
      next [400, { "Content-Type" => "application/json", "X-Request-Id" => "req_#{err_code}" },
            JSON.generate({ "error" => { "code" => err_code, "message" => "Simulated #{err_code}" } })]
    end
    [200, { "Content-Type" => "application/json" }, JSON.generate({ "recovered" => true })]
  end

  begin
    client = DosLaw::Client.new(
      api_key: api_key,
      base_url: server.url("/v1/law"),
      max_retries: 2,
      retry_base_delay_seconds: 0.25,
      retry_max_delay_seconds: 5.0,
      sleep_fn: ->(sec) { slept << sec }
    )

    res = client.search_laws(query: "test retry")
    r.assert_equal true, res["recovered"]
    r.assert_equal 3, attempts
    r.assert_equal [2.0, 0.5], slept

    # Mutating POST subscribe_changes must NEVER auto-retry even on 503, and must redact API key
    before_mut = attempts
    err = r.assert_raises(DosLaw::ApiError) do
      client.subscribe_changes(domains: ["tax"], webhook_url: "https://example.com/hook")
    end
    r.assert_equal before_mut + 1, attempts
    r.assert_equal "req_mut_503", err.request_id
    r.assert !err.message.include?(api_key)
    r.assert err.message.include?("[REDACTED]")

    # All 13 LawErrorCode values map cleanly to ApiError
    DosLaw::Constants::LAW_ERROR_CODES.each do |code|
      e = r.assert_raises(DosLaw::ApiError) { client.get_wiki_topic_by_slug(code) }
      r.assert_equal code, e.error_code
      r.assert_equal true, e.known_error_code?
      r.assert_equal "req_#{code}", e.request_id
    end
  ensure
    server.close
  end
end

# -----------------------------------------------------------------------------
# 7. Streamable HTTP MCP 2025-03-26 Client (JSON + SSE) over Loopback TCPServer
# -----------------------------------------------------------------------------
r.test("MCP Client handles JSON + SSE responses, sticky Mcp-Session-Id, and all 22 tools") do
  api_key = "dos_sk_mcp_secret_1234567890"
  called_tools = []
  saw_initialized_notif = false

  server = LoopbackHttpServer.new do |req|
    msg = JSON.parse(req[:body].force_encoding("UTF-8"))
    if msg["id"].nil? && msg["method"] == "notifications/initialized"
      saw_initialized_notif = true
      next [202, { "Mcp-Session-Id" => "sess-ruby-2026" }, ""]
    end

    if msg["method"] == "initialize"
      next [
        200,
        { "Content-Type" => "application/json", "Mcp-Session-Id" => "sess-ruby-2026" },
        JSON.generate({
          "jsonrpc" => "2.0",
          "id" => msg["id"],
          "result" => {
            "protocolVersion" => "2025-03-26",
            "capabilities" => { "tools" => { "listChanged" => false } },
          },
        }),
      ]
    end

    if msg["method"] == "ping"
      next [200, { "Content-Type" => "application/json" }, JSON.generate({ "jsonrpc" => "2.0", "id" => msg["id"], "result" => {} })]
    end

    if msg["method"] == "tools/list"
      tools = DosLaw::Constants::MCP_TOOL_NAMES.map { |n| { "name" => n } }
      next [200, { "Content-Type" => "application/json" }, JSON.generate({ "jsonrpc" => "2.0", "id" => msg["id"], "result" => { "tools" => tools } })]
    end

    if msg["method"] == "tools/call"
      tool_name = msg.dig("params", "name")
      called_tools << tool_name
      out = { "ok" => true, "tool" => tool_name, "session" => req[:headers]["mcp-session-id"] }
      envelope = {
        "jsonrpc" => "2.0",
        "id" => msg["id"],
        "result" => {
          "content" => [{ "type" => "text", "text" => JSON.generate(out) }],
          "structuredContent" => out,
          "isError" => false,
        },
      }
      # Return text/event-stream (SSE) for even-numbered tool calls to exercise SSE parser!
      if called_tools.length.even?
        sse = "event: progress\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\"}\n\n" \
              "event: message\ndata: #{JSON.generate(envelope)}\n\n"
        next [200, { "Content-Type" => "text/event-stream; charset=utf-8" }, sse]
      else
        next [200, { "Content-Type" => "application/json" }, JSON.generate(envelope)]
      end
    end

    [404, { "Content-Type" => "application/json" }, JSON.generate({ "jsonrpc" => "2.0", "id" => msg["id"], "error" => { "code" => -32_601, "message" => "Not found" } })]
  end

  begin
    mcp = DosLaw::McpClient.new(api_key: api_key, endpoint: server.url("/mcp/law"), max_retries: 0)
    init = mcp.initialize_session
    r.assert_equal "2025-03-26", init["protocolVersion"]
    r.assert_equal "sess-ruby-2026", mcp.session_id
    r.assert_equal true, saw_initialized_notif

    mcp.ping
    listed = mcp.list_tools
    r.assert_equal 22, listed["tools"].length

    # Exercise all 22 typed MCP tool methods (half JSON, half SSE)
    [
      mcp.search_laws(query: "hóa đơn điện tử"),
      mcp.get_article(node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2"),
      mcp.get_law_as_of(doc_uri: "vn/nd/2020/123-nd-cp", as_of_date: "2025-12-31"),
      mcp.check_effectiveness(doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp", as_of_date: "2025-12-31"),
      mcp.compare_versions(node_uri: "vn/nd/2020/123-nd-cp/art-10", date_a: "2025-01-01", date_b: "2026-07-01"),
      mcp.get_related_laws(doc_uri: "vn/nd/2020/123-nd-cp", depth: 2),
      mcp.get_recent_changes(since_date: "2026-01-01"),
      mcp.get_wiki_topic(slug_or_query: "hoa-don-dien-tu"),
      mcp.verify_citation(claim_text: "claim", cited_doc_number: "123/2020/ND-CP"),
      mcp.check_obligations(entity_profile: { entity_type: "sme" }, period_ym: "2026-07"),
      mcp.subscribe_changes(domains: ["tax"], webhook_url: "https://example.com/hook"),
      mcp.assess_regulatory_impact(node_uri: "vn/nd/2020/123-nd-cp/art-10", date_a: "2025-01-01", date_b: "2026-07-01", entity_profile: { entity_type: "sme" }),
      mcp.search_precedents(domain: "dan-su", status: "active"),
      mcp.get_precedent(slug: "an-le-so-01-2016-al"),
      mcp.search_templates(source_type: "procedure", status: "valid"),
      mcp.get_template(id: "proc:1.000123-mau-01"),
      mcp.check_business_risk(tax_code: "0101234567"),
      mcp.check_invoice_vendor_risk(tax_code: "0101234567", invoice_date: "2026-01-15"),
      mcp.search_hs_codes(query: "laptop", chapter: "84", level: 8, regime: "EVFTA", limit: 10),
      mcp.get_hs_tariff(hs_code: "8471.30.20", regime: "EVFTA", as_of: "2026-12-21"),
      mcp.search_procedures(q: "hóa đơn", level: "ministry"),
      mcp.get_procedure(code_or_slug: "1.002044"),
    ].each do |res|
      sc = DosLaw::McpClient.extract_structured_content(res)
      r.assert_equal true, sc["ok"]
      r.assert_equal "sess-ruby-2026", sc["session"]
    end

    r.assert_equal DosLaw::Constants::MCP_TOOL_NAMES, called_tools
  ensure
    server.close
  end
end

# -----------------------------------------------------------------------------
# 8. Regression Tests (Module Aliases, Invalid UTF-8 Bodies, BigDecimal/Rational,
#    Non-Array Filters, and MCP Session Re-Initialization)
# -----------------------------------------------------------------------------
r.test("module_function aliases on Uri and TaxCode are callable as module methods") do
  r.assert_equal true, DosLaw::Uri.is_valid_canonical_uri("vn/nd/2020/123-nd-cp/art-10")
  r.assert_equal true, DosLaw::Uri.is_valid_document_uri("vn/nd/2020/123-nd-cp")
  r.assert_equal true, DosLaw::Uri.is_valid_node_uri("vn/nd/2020/123-nd-cp/art-10")
  r.assert_equal true, DosLaw::Uri.consolidated_legal_doc_ref?("vn/vbhn/2025/01-vbhn-vpqh")
  r.assert_equal true, DosLaw::TaxCode.is_valid("0101234567")
end

r.test("invalid UTF-8 error bodies raise DosLaw::ApiError (never Encoding/ArgumentError) in REST and MCP") do
  invalid_bytes = "502 Bad Gateway \xFF\xFE dos_sk_secret_12345".b
  fake_transport = lambda do |_method, _url, _headers, _body, _timeout|
    {
      status: 502,
      headers: { "content-type" => "text/html", "x-request-id" => "req_502_bin" },
      body: invalid_bytes,
    }
  end

  rest_client = DosLaw::Client.new(api_key: "dos_sk_secret_12345", base_url: "http://127.0.0.1:9/v1/law", max_retries: 0, transport: fake_transport)
  rest_err = r.assert_raises(DosLaw::ApiError) { rest_client.get_entitlements }
  r.assert_equal 502, rest_err.http_status
  r.assert_equal "req_502_bin", rest_err.request_id
  r.assert !rest_err.details["rawBody"].include?("dos_sk_secret_12345")
  r.assert rest_err.details["rawBody"].valid_encoding?

  mcp_client = DosLaw::McpClient.new(api_key: "dos_sk_secret_12345", endpoint: "http://127.0.0.1:9/mcp/law", max_retries: 0, transport: fake_transport)
  mcp_err = r.assert_raises(DosLaw::ApiError) { mcp_client.ping }
  r.assert_equal 502, mcp_err.http_status
  r.assert_equal "req_502_bin", mcp_err.request_id
  r.assert !mcp_err.message.include?("dos_sk_secret_12345")
  r.assert mcp_err.message.valid_encoding?
end

r.test("BigDecimal/Rational numeric values serialize as JSON numbers (not strings) and non-Array filters raise ArgumentError") do
  sent_bodies = []
  fake_transport = lambda do |_method, _url, _headers, body, _timeout|
    sent_bodies << body
    parsed_req = body ? (JSON.parse(body) rescue nil) : nil
    resp_body =
      if parsed_req.is_a?(Hash) && parsed_req["jsonrpc"] == "2.0"
        JSON.generate({ "jsonrpc" => "2.0", "id" => parsed_req["id"], "result" => { "ok" => true } })
      else
        '{"ok":true}'
      end
    { status: 200, headers: { "content-type" => "application/json" }, body: resp_body }
  end

  client = DosLaw::Client.new(api_key: "dos_sk_num_test_1234", base_url: "http://127.0.0.1:9/v1/law", max_retries: 0, transport: fake_transport)

  # Test Rational (integer and fractional) and BigDecimal if bundled
  client.check_invoice_vendor_risk(
    tax_code: "0101234567",
    invoice_date: "2026-01-15",
    invoice_amount_vnd: Rational(25_000_000, 1),
    same_day_total_vnd: Rational(25, 2)
  )
  parsed_inv = JSON.parse(sent_bodies.last)
  r.assert_equal 25_000_000, parsed_inv["invoice_amount_vnd"]
  r.assert_equal 12.5, parsed_inv["same_day_total_vnd"]

  begin
    require "bigdecimal"
    client.calculate_hs_tariff(
      hs_code: "8471.30.20",
      cif_value: BigDecimal("10000"),
      currency: "USD",
      exchange_rate_vnd: BigDecimal("25400.5"),
      regime: "EVFTA"
    )
    parsed_hs = JSON.parse(sent_bodies.last)
    r.assert_equal 10_000, parsed_hs["cif_value"]
    r.assert_equal 25_400.5, parsed_hs["exchange_rate_vnd"]
  rescue LoadError
    # BigDecimal gem not installed in minimal Ruby environments; Rational already verified Numeric conversion.
  end

  # Complex rejected
  r.assert_raises(ArgumentError) do
    client.check_invoice_vendor_risk(tax_code: "0101234567", invoice_date: "2026-01-15", invoice_amount_vnd: Complex(1, 2))
  end

  # Non-Array domains / relation_types rejected instead of silently dropped
  r.assert_raises(ArgumentError) { client.search_laws(query: "test", domains: "tax") }
  r.assert_raises(ArgumentError) { client.get_recent_changes(since_date: "2026-01-01", domains: "tax") }
  r.assert_raises(ArgumentError) { client.get_related_laws(doc_uri: "vn/nd/2020/123-nd-cp", relation_types: "amends") }

  # check_obligations normalizes Rational/BigDecimal annual_revenue_vnd to JSON number
  client.check_obligations(entity_profile: { entity_type: "sme", annual_revenue_vnd: Rational(5_000_000_000, 1) }, period_ym: "2026-07")
  parsed_obl = JSON.parse(sent_bodies.last)
  r.assert_equal 5_000_000_000, parsed_obl.dig("entity_profile", "annual_revenue_vnd")

  # Non-Hash second positional argument rejected instead of silently ignored
  r.assert_raises(ArgumentError) { client.get_procedure("1.002044", "2025-07-01") }
  r.assert_raises(ArgumentError) { client.get_template_by_id("proc:1.000123-mau-01", "2026-12-20") }
  r.assert_raises(ArgumentError) { client.get_hs_code_detail("84713020", "EVFTA") }

  # Malformed entity_profile rejected even when entity_profile_id is supplied
  r.assert_raises(ArgumentError) do
    client.check_obligations(entity_profile: "bad", entity_profile_id: "01950000-0000-7000-8000-000000000010", period_ym: "2026-07")
  end

  # UUID validation on delete_watch_subscription, delete_annotation, check_obligations entity_profile_id, and wiki slug traversal
  r.assert_raises(ArgumentError) { client.delete_watch_subscription("..") }
  r.assert_raises(ArgumentError) { client.delete_annotation("..") }
  r.assert_raises(ArgumentError) { client.get_wiki_topic_by_slug("..") }
  r.assert_raises(ArgumentError) { client.get_wiki_topic_by_slug(".") }
  r.assert_raises(ArgumentError) { client.check_obligations(entity_profile_id: "not-a-uuid", period_ym: "2026-07") }

  # Obfuscated & IPv4-mapped loopback/private/unspecified IP spellings rejected in webhook_url
  [
    "https://127.1/hook",
    "https://2130706433/hook",
    "https://localhost./hook",
    "https://0x7f000001/hook",
    "https://[::ffff:0.0.0.0]/hook",
    "https://[::ffff:127.0.0.1]/hook",
    "https://[::ffff:169.254.169.254]/hook",
  ].each do |bad_hook|
    r.assert_raises(ArgumentError, "Expected webhook_url rejection for #{bad_hook}") do
      client.subscribe_changes(domains: ["tax"], webhook_url: bad_hook)
    end
  end

  mcp = DosLaw::McpClient.new(api_key: "dos_sk_num_test_1234", endpoint: "http://127.0.0.1:9/mcp/law", max_retries: 0, transport: fake_transport)
  r.assert_raises(ArgumentError) { mcp.get_recent_changes(since_date: "2026-01-01", domains: "tax") }
  r.assert_raises(ArgumentError) { mcp.get_related_laws(doc_uri: "vn/nd/2020/123-nd-cp", relation_types: "amends") }
  r.assert_raises(ArgumentError) { mcp.check_obligations(entity_profile_id: "01950000-0000-7000-8000-000000000010", period_ym: "2026-07") }
  r.assert_raises(ArgumentError) { mcp.search_hs_codes(q: "laptop") }
  r.assert_raises(ArgumentError) { mcp.get_hs_tariff(hs_code: "84713020", cif_value: 1000) }
  mcp.check_obligations(entity_profile: { entity_type: "sme", annual_revenue_vnd: Rational(5_000_000_000, 1) }, period_ym: "2026-07")
  parsed_mcp_obl = JSON.parse(sent_bodies.last)
  r.assert_equal 5_000_000_000, parsed_mcp_obl.dig("params", "arguments", "entity_profile", "annual_revenue_vnd")
end

r.test("McpClient#initialize_session clears stale Mcp-Session-Id before sending initialize") do
  seen_init_headers = []
  sess_counter = 0
  fake_transport = lambda do |_method, _url, headers, body, _timeout|
    msg = JSON.parse(body)
    if msg["method"] == "initialize"
      seen_init_headers << headers.dup
      sess_counter += 1
      {
        status: 200,
        headers: { "content-type" => "application/json", "mcp-session-id" => "sess-#{sess_counter}" },
        body: JSON.generate({ "jsonrpc" => "2.0", "id" => msg["id"], "result" => { "protocolVersion" => "2025-03-26" } }),
      }
    else
      { status: 202, headers: {}, body: "" }
    end
  end

  mcp = DosLaw::McpClient.new(api_key: "dos_sk_reinit_123456", endpoint: "http://127.0.0.1:9/mcp/law", max_retries: 0, transport: fake_transport)
  mcp.initialize_session
  r.assert_equal "sess-1", mcp.session_id
  mcp.initialize_session
  r.assert_equal "sess-2", mcp.session_id
  r.assert_equal nil, seen_init_headers[0]["Mcp-Session-Id"]
  r.assert_equal nil, seen_init_headers[1]["Mcp-Session-Id"]
end

if r.failed.empty?
  puts "OK: Ruby SDK test suite passed (#{r.passed}/#{r.passed} tests, Ruby #{RUBY_VERSION})."
  exit(0)
else
  warn "FAILED (#{r.failed.length} of #{r.passed + r.failed.length} tests):"
  r.failed.each { |f| warn "  - #{f}" }
  exit(1)
end
