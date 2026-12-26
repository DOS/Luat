#!/usr/bin/env ruby
# frozen_string_literal: true

# Stdin/stdout JSON conformance runner for the DOS Legal Ruby SDK (dos-law gem),
# matching the sdks/go/cmd/conformance/main.go and sdks/php/bin/conformance.php
# protocol across modes: constants, uri, hmac, rest, mcp, or all.

$LOAD_PATH.unshift(File.expand_path("../lib", __dir__))

require "json"
require "uri"
require "dos_law"

def parse_cli_args(argv)
  mode = "all"
  input = ""
  i = 0
  while i < argv.length
    arg = argv[i]
    if arg.start_with?("--mode=")
      mode = arg[7..]
    elsif arg.start_with?("-mode=")
      mode = arg[6..]
    elsif arg == "--mode" || arg == "-mode"
      raise ArgumentError, "Missing value for #{arg}" if i + 1 >= argv.length
      i += 1
      mode = argv[i]
    elsif arg.start_with?("--input=")
      input = arg[8..]
    elsif arg.start_with?("-input=")
      input = arg[7..]
    elsif arg == "--input" || arg == "-input"
      raise ArgumentError, "Missing value for #{arg}" if i + 1 >= argv.length
      i += 1
      input = argv[i]
    else
      raise ArgumentError, "Unknown argument: #{arg}"
    end
    i += 1
  end
  { mode: mode, input: input }
end

def parse_modes(raw)
  valid = %w[all constants uri hmac rest mcp]
  out = {}
  raw.to_s.split(",").each do |part|
    clean = part.strip.downcase
    next if clean.empty?
    raise ArgumentError, "Unknown conformance mode \"#{clean}\"" unless valid.include?(clean)
    out[clean] = true
  end
  raise ArgumentError, "conformance --mode must not be empty" if out.empty?
  out
end

def read_conformance_input(input_path)
  raw =
    if !input_path.to_s.strip.empty?
      raise RuntimeError, "Input file not found: #{input_path}" unless File.file?(input_path)
      File.read(input_path, encoding: "UTF-8")
    else
      $stdin.read
    end
  raise RuntimeError, "Empty conformance input JSON" if raw.nil? || raw.strip.empty?

  decoded = JSON.parse(raw)
  raise RuntimeError, "Conformance input JSON must be an object" unless decoded.is_a?(Hash)
  decoded
end

def require_loopback_endpoint!(raw_url, label)
  parsed = URI.parse(raw_url.to_s.strip)
  scheme = parsed.scheme.to_s.downcase
  unless scheme == "http" || scheme == "https"
    raise ArgumentError, "#{label} URL must use http/https (got \"#{scheme}\")"
  end
  host = parsed.host.to_s
  unless DosLaw::HttpTransport.loopback_host?(host)
    raise ArgumentError, "#{label} URL must target a loopback host (got \"#{host}\")"
  end
rescue URI::InvalidURIError
  raise ArgumentError, "Invalid #{label} URL"
end

def check_cond(errors, cond, message)
  errors << message unless cond
end

def parse_query_params(qs)
  out = {}
  qs.to_s.split("&").each do |pair|
    next if pair.empty?
    k, v = pair.split("=", 2)
    key = URI.decode_www_form_component(k.to_s)
    val = URI.decode_www_form_component(v.to_s)
    out[key] = val
  end
  out
end

def verify_constants(errors, want)
  c = DosLaw::Constants
  if want.key?("defaultBaseUrl")
    check_cond(errors, DosLaw::DEFAULT_BASE_URL == want["defaultBaseUrl"],
               "DEFAULT_BASE_URL = #{DosLaw::DEFAULT_BASE_URL}, want #{want["defaultBaseUrl"]}")
  end
  if want.key?("defaultMcpUrl")
    check_cond(errors, DosLaw::DEFAULT_MCP_URL == want["defaultMcpUrl"],
               "DEFAULT_MCP_URL = #{DosLaw::DEFAULT_MCP_URL}, want #{want["defaultMcpUrl"]}")
  end
  if want.key?("mcpProtocolVersion")
    check_cond(errors, DosLaw::MCP_PROTOCOL_VERSION == want["mcpProtocolVersion"],
               "MCP_PROTOCOL_VERSION = #{DosLaw::MCP_PROTOCOL_VERSION}, want #{want["mcpProtocolVersion"]}")
  end
  if want["vietnamProvinceCodes"].is_a?(Array)
    check_cond(errors, c::VIETNAM_PROVINCE_CODES == want["vietnamProvinceCodes"],
               "VIETNAM_PROVINCE_CODES diverged (got #{c::VIETNAM_PROVINCE_CODES.length}, want #{want["vietnamProvinceCodes"].length})")
  end
  if want["searchInScopes"].is_a?(Array)
    check_cond(errors, c::SEARCH_IN_SCOPES == want["searchInScopes"], "SEARCH_IN_SCOPES diverged")
  end
  if want["lawErrorCodes"].is_a?(Array) && !want["lawErrorCodes"].empty?
    check_cond(errors, c::LAW_ERROR_CODES.length == want["lawErrorCodes"].length,
               "LAW_ERROR_CODES len = #{c::LAW_ERROR_CODES.length}, want #{want["lawErrorCodes"].length}")
    want["lawErrorCodes"].each do |code|
      check_cond(errors, c::LAW_ERROR_CODES.include?(code.to_s), "LAW_ERROR_CODES missing \"#{code}\"")
    end
  end

  array_checks = {
    "regulatoryImpactBases" => c::REGULATORY_IMPACT_BASES,
    "caseLawStatuses" => c::CASE_LAW_STATUSES,
    "caseLawDomains" => c::CASE_LAW_DOMAINS,
    "templateSourceTypes" => c::TEMPLATE_SOURCE_TYPES,
    "templateSourceFilters" => c::TEMPLATE_SOURCE_FILTERS,
    "templateEffectivenessStatuses" => c::TEMPLATE_EFFECTIVENESS_STATUSES,
    "templateStatusFilters" => c::TEMPLATE_STATUS_FILTERS,
    "templateFileTypes" => c::TEMPLATE_FILE_TYPES,
    "templateLanguages" => c::TEMPLATE_LANGUAGES,
    "curatedContractCategories" => c::CURATED_CONTRACT_CATEGORIES,
    "hsTariffRegimes" => c::HS_TARIFF_REGIMES,
    "hsFtaRegimes" => c::HS_FTA_REGIMES,
    "hsTariffCurrencies" => c::HS_TARIFF_CURRENCIES,
    "hsMcpToolNames" => c::HS_MCP_TOOL_NAMES,
    "procedureLevels" => c::PROCEDURE_LEVELS,
    "procedureDriftSeverities" => c::PROCEDURE_DRIFT_SEVERITIES,
    "procedureMcpToolNames" => c::PROCEDURE_MCP_TOOL_NAMES,
  }
  array_checks.each do |key, actual|
    if want[key].is_a?(Array)
      check_cond(errors, actual == want[key], "#{key} diverged from expected list")
    end
  end

  if want["hsCodeLevels"].is_a?(Array)
    check_cond(errors, c::HS_CODE_LEVELS == want["hsCodeLevels"].map(&:to_i), "HS_CODE_LEVELS diverged")
  end
  if want["anleSourceUrlPrefix"].is_a?(String) && !want["anleSourceUrlPrefix"].empty?
    check_cond(errors, c::ANLE_SOURCE_URL_PREFIX == want["anleSourceUrlPrefix"], "ANLE_SOURCE_URL_PREFIX diverged")
  end
  if want["dvcqgSourceUrlPrefix"].is_a?(String) && !want["dvcqgSourceUrlPrefix"].empty?
    check_cond(errors, c::DVCQG_SOURCE_URL_PREFIX == want["dvcqgSourceUrlPrefix"], "DVCQG_SOURCE_URL_PREFIX diverged")
  end
  if want.key?("catalogQueryMaxLength")
    check_cond(errors, c::CATALOG_QUERY_MAX_LENGTH == want["catalogQueryMaxLength"].to_i,
               "CATALOG_QUERY_MAX_LENGTH = #{c::CATALOG_QUERY_MAX_LENGTH}, want #{want["catalogQueryMaxLength"]}")
  end
end

def verify_tax_code(errors)
  check_cond(errors, DosLaw::TaxCode.valid?("0101234567") == true, "TaxCode.valid? enterprise failed")
  check_cond(errors, DosLaw::TaxCode.classify_kind("0101234567") == "enterprise", "TaxCode.classify_kind enterprise failed")
  check_cond(errors, DosLaw::TaxCode.valid?("0101234567-001") == true, "TaxCode.valid? branch failed")
  check_cond(errors, DosLaw::TaxCode.classify_kind("0101234567-001") == "branch", "TaxCode.classify_kind branch failed")
  check_cond(errors, DosLaw::TaxCode.valid?("012345678901") == true, "TaxCode.valid? household failed")
  check_cond(errors, DosLaw::TaxCode.classify_kind("012345678901") == "household", "TaxCode.classify_kind household failed")

  ["", "123456789", "0101234567-01", "0101234567\n", " 0101234567", "0101234567 ", "٠١٠١٢٣٤٥٦٧", "０１０１２３４５６７"].each do |bad|
    check_cond(errors, DosLaw::TaxCode.valid?(bad) == false, "TaxCode.valid? expected false for #{bad.inspect}")
  end
end

def verify_consolidated_doc_refs(errors)
  vectors = [
    ["vn/vbhn/2025/01-vbhn-vpqh", nil, true],
    ["VN/VBHN/2025/01-vbhn-vpqh", nil, true],
    ["vn/vbhn/2025/01-vbhn-vpqh/art-10/cl-2", "", true],
    [nil, "01/VBHN-VPQH", true],
    ["", "12/vbhn-btc", true],
    [nil, "VBHN 05/2025", true],
    [nil, "01/2025/VBHN", true],
    ["vn/nd/2020/123-nd-cp", "01/VBHN-BTC", true],
    [nil, nil, false],
    ["", "", false],
    ["vn/nd/2020/123-nd-cp", "123/2020/NĐ-CP", false],
    ["vn/luat/2019/38-2019-qh14", "38/2019/QH14", false],
    ["vn/nd/2020/123-nd-cp", "01/VBHNA-VPQH", false],
    ["vn/nd/2020/123-nd-cp", "01/XVBHN-VPQH", false],
    ["vn/nd/2020/123-nd-cp", "01/VBHN_VPQH", false],
  ]
  vectors.each do |doc_uri, doc_number, want|
    got = DosLaw::Uri.is_consolidated_legal_doc_ref(doc_uri, doc_number)
    check_cond(errors, got == want, "is_consolidated_legal_doc_ref(#{doc_uri.inspect}, #{doc_number.inspect}) = #{got}, want #{want}")
  end
end

def verify_uris(errors, vectors)
  checked = 0
  vectors.each do |vec|
    checked += 1
    uri = vec["uri"].to_s
    want_canonical = !!vec["validCanonical"]
    want_document = !!vec["validDocument"]

    check_cond(errors, DosLaw::Uri.valid_canonical_uri?(uri) == want_canonical,
               "valid_canonical_uri?(#{uri.inspect}) mismatch")
    check_cond(errors, DosLaw::Uri.valid_document_uri?(uri) == want_document,
               "valid_document_uri?(#{uri.inspect}) mismatch")

    parsed = DosLaw::Uri.parse_canonical_uri(uri)
    unless want_canonical
      check_cond(errors, parsed.nil?, "parse_canonical_uri(#{uri.inspect}) expected nil")
      next
    end

    check_cond(errors, !parsed.nil?, "parse_canonical_uri(#{uri.inspect}) returned nil")
    next if parsed.nil?

    check_cond(errors, parsed[:is_document_uri] == want_document, "is_document_uri mismatch for #{uri}")
    check_cond(errors, parsed[:country] == vec["expectedCountry"], "expectedCountry mismatch for #{uri}") if vec["expectedCountry"]
    check_cond(errors, parsed[:doc_type] == vec["expectedDocType"], "expectedDocType mismatch for #{uri}") if vec["expectedDocType"]
    check_cond(errors, parsed[:year] == vec["expectedYear"].to_i, "expectedYear mismatch for #{uri}") if vec["expectedYear"]
    check_cond(errors, parsed[:normalized_number] == vec["expectedNormalizedNumber"], "expectedNormalizedNumber mismatch for #{uri}") if vec["expectedNormalizedNumber"]
    check_cond(errors, parsed[:doc_uri] == vec["expectedDocURI"], "expectedDocURI mismatch for #{uri}") if vec["expectedDocURI"]
    check_cond(errors, parsed[:node_type] == vec["expectedNodeType"], "expectedNodeType mismatch for #{uri}") if vec["expectedNodeType"]

    if vec["expectedSegments"].is_a?(Array)
      got_segs = parsed[:segments].map { |s| { "prefix" => s[:prefix], "id" => s[:id] } }
      check_cond(errors, got_segs == vec["expectedSegments"], "expectedSegments mismatch for #{uri}")
    end

    extracted = DosLaw::Uri.extract_document_uri(parsed[:raw])
    check_cond(errors, extracted == parsed[:doc_uri], "extract_document_uri mismatch for #{uri}")
  end

  verify_consolidated_doc_refs(errors)
  checked
end

def verify_hmac(errors, vectors, webhook_events)
  results = []
  vectors.each do |vec|
    name = (vec["name"] || "unnamed").to_s
    secret = vec["secret"].to_s
    timestamp_sec = vec["timestampSec"].to_i
    delivery_id = vec["deliveryId"].to_s
    raw_body = vec["rawBody"].to_s
    expected_signature = vec["expectedSignature"].to_s

    begin
      signed = DosLaw::Webhooks.sign_webhook_payload(
        secret,
        raw_body,
        timestamp_sec: timestamp_sec,
        delivery_id: delivery_id
      )
    rescue StandardError => e
      errors << "sign_webhook_payload(#{name}) failed: #{e.message}"
      next
    end

    check_cond(errors, signed[:signature] == expected_signature,
               "sign_webhook_payload(#{name}) = #{signed[:signature]}, want #{expected_signature}")

    self_res = DosLaw::Webhooks.verify_webhook_signature(
      secret, raw_body, signed[:headers],
      tolerance_seconds: DosLaw::Webhooks::DEFAULT_TOLERANCE_SECONDS,
      now_seconds: timestamp_sec + 5
    )
    check_cond(errors,
               self_res[:valid] == true && self_res[:delivery_id] == delivery_id && self_res[:timestamp] == timestamp_sec,
               "Ruby self-verify(#{name}) failed")

    { "tsHeaders" => "TS", "pyHeaders" => "Python", "goHeaders" => "Go" }.each do |key, label|
      next unless vec[key].is_a?(Hash) && !vec[key].empty?

      cross = DosLaw::Webhooks.verify_webhook_signature(
        secret, raw_body, vec[key],
        tolerance_seconds: DosLaw::Webhooks::DEFAULT_TOLERANCE_SECONDS,
        now_seconds: timestamp_sec + 5
      )
      check_cond(errors, cross[:valid] == true && cross[:delivery_id] == delivery_id,
                 "#{label}->Ruby cross-verify(#{name}) failed")
    end

    past = DosLaw::Webhooks.verify_webhook_signature(
      secret, raw_body, signed[:headers],
      tolerance_seconds: DosLaw::Webhooks::DEFAULT_TOLERANCE_SECONDS,
      now_seconds: timestamp_sec + 301
    )
    check_cond(errors, past[:valid] == false && past[:code] == DosLaw::Constants::ERR_CODE_WEBHOOK_REPLAY_EXPIRED,
               "replay past expired (#{name}) failed")

    future = DosLaw::Webhooks.verify_webhook_signature(
      secret, raw_body, signed[:headers],
      tolerance_seconds: DosLaw::Webhooks::DEFAULT_TOLERANCE_SECONDS,
      now_seconds: timestamp_sec - 301
    )
    check_cond(errors, future[:valid] == false && future[:code] == DosLaw::Constants::ERR_CODE_WEBHOOK_REPLAY_EXPIRED,
               "replay future expired (#{name}) failed")

    wrong_secret = DosLaw::Webhooks.verify_webhook_signature(
      "#{secret}_wrong", raw_body, signed[:headers],
      tolerance_seconds: DosLaw::Webhooks::DEFAULT_TOLERANCE_SECONDS,
      now_seconds: timestamp_sec
    )
    check_cond(errors, wrong_secret[:valid] == false && wrong_secret[:code] == DosLaw::Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
               "wrong secret (#{name}) failed")

    tampered = DosLaw::Webhooks.verify_webhook_signature(
      secret, "#{raw_body} ", signed[:headers],
      tolerance_seconds: DosLaw::Webhooks::DEFAULT_TOLERANCE_SECONDS,
      now_seconds: timestamp_sec
    )
    check_cond(errors, tampered[:valid] == false && tampered[:code] == DosLaw::Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
               "tampered body (#{name}) failed")

    dup_headers = signed[:headers].dup
    dup_headers[DosLaw::Webhooks::HEADER_TIMESTAMP] = [timestamp_sec.to_s, timestamp_sec.to_s]
    dup = DosLaw::Webhooks.verify_webhook_signature(
      secret, raw_body, dup_headers,
      tolerance_seconds: DosLaw::Webhooks::DEFAULT_TOLERANCE_SECONDS,
      now_seconds: timestamp_sec
    )
    check_cond(errors, dup[:valid] == false && dup[:code] == DosLaw::Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
               "duplicate header (#{name}) failed")

    results << {
      "name" => name,
      "signature" => signed[:signature],
      "headers" => signed[:headers],
    }
  end

  webhook_events.each_with_index do |ev, idx|
    begin
      raw_ev = ev.is_a?(String) ? ev : JSON.generate(ev)
      parsed_ev = DosLaw::Webhooks.parse_webhook_event(raw_ev)
      check_cond(errors, !parsed_ev["event_type"].to_s.empty? && !parsed_ev["delivery_id"].to_s.empty?,
                 "parse_webhook_event[#{idx}] missing required fields")
    rescue StandardError => e
      errors << "parse_webhook_event[#{idx}] failed: #{e.message}"
    end
  end

  results
end

def verify_rest(
  errors,
  base_url,
  api_key,
  enable_business_risk: false,
  enable_regulatory_impact: false,
  enable_case_law: false,
  enable_templates: false,
  enable_curated_docx: false,
  enable_catalog_query: false,
  enable_hs_tariff: false,
  enable_procedures: false
)
  begin
    require_loopback_endpoint!(base_url, "REST")
  rescue StandardError => e
    errors << e.message
    return []
  end

  captured = []
  recording_transport = lambda do |method, url, headers, body, timeout|
    parts = URI.parse(url)
    captured << {
      method: method,
      path: parts.path.to_s.empty? ? "/" : parts.path,
      query: parts.query.to_s,
      headers: DosLaw::HttpTransport.normalize_headers(headers),
    }
    DosLaw::HttpTransport.send_http_request(
      method: method,
      url: url,
      headers: headers,
      body: body,
      timeout_seconds: timeout,
      redact_secrets: [api_key]
    )
  end

  begin
    client = DosLaw::Client.new(
      api_key: api_key,
      base_url: base_url,
      timeout_seconds: 15.0,
      max_retries: 0,
      transport: recording_transport
    )

    # 1. browse_catalog
    cat = client.browse_catalog(
      domain: "tax",
      doc_type: "nghi_dinh",
      as_of_date: "2026-12-12",
      status: "effective",
      issuer: "Chính phủ",
      year: 2020,
      sort: "effective_desc",
      page: 1,
      limit: 20,
      scope: "all",
      province: "ho-chi-minh"
    )
    check_cond(errors,
               (cat["items"] || []).length == 3 &&
                 cat.dig("facets", "total_documents") == 3 &&
                 (cat.dig("facets", "counts_by_scope") || []).length == 2,
               "browse_catalog assertion failed")

    # 2. search_laws
    pack = client.search_laws(
      query: "hóa đơn điện tử",
      domains: %w[tax einvoice],
      as_of_date: "2025-12-31",
      min_tier: "gold",
      limit: 10,
      scope: "all",
      province: "ha-noi",
      doc_type: "nd",
      status: "effective",
      issuer: "Chính phủ",
      year: 2020,
      search_in: "content"
    )
    check_cond(errors,
               pack["confidence"] == "high" &&
                 (pack["evidence"] || []).length == 3 &&
                 (pack.dig("evidence", 0, "highlights") || []).length == 2,
               "search_laws assertion failed")

    # 3. get_article
    art = client.get_article(node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2", as_of_date: "2025-12-31")
    check_cond(errors,
               (art["breadcrumbs"] || []).length == 1 && (art.dig("evidence_pack", "evidence") || []).length == 1,
               "get_article assertion failed")

    # 4. get_law_as_of
    as_of = client.get_law_as_of(doc_uri: "vn/nd/2020/123-nd-cp", as_of_date: "2025-12-31", locale: "en")
    check_cond(errors,
               as_of["doc_uri"] == "vn/nd/2020/123-nd-cp" &&
                 as_of["consolidation_type"] == "synthesized" &&
                 (as_of.dig("evidence_pack", "evidence") || []).length == 1,
               "get_law_as_of assertion failed")

    # 5. check_effectiveness
    eff = client.check_effectiveness(doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2", as_of_date: "2025-12-31")
    check_cond(errors,
               eff["effectiveness_status"] == "effective" && (eff["modifying_edges"] || []).length == 1,
               "check_effectiveness assertion failed")

    # 6. compare_versions
    cmp = client.compare_versions(node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2", date_a: "2025-01-01", date_b: "2026-07-01")
    check_cond(errors,
               cmp["changed"] == true &&
                 (cmp["diff_hunks"] || []).length == 1 &&
                 cmp.dig("diff_hunks", 0, "op") == "replace",
               "compare_versions assertion failed")

    # 7. get_related_laws
    rel = client.get_related_laws(doc_uri: "vn/nd/2020/123-nd-cp", relation_types: %w[guides amends], depth: 2)
    check_cond(errors,
               rel["root_doc_uri"] == "vn/nd/2020/123-nd-cp" && rel["depth"] == 2 && (rel["edges"] || []).length == 1,
               "get_related_laws assertion failed")

    # 8. get_recent_changes
    chg = client.get_recent_changes(since_date: "2026-01-01", domains: ["tax"], impact_level: "high")
    check_cond(errors,
               chg["since_date"] == "2026-01-01" &&
                 (chg["changes"] || []).length == 1 &&
                 chg.dig("changes", 0, "change_type") == "amended",
               "get_recent_changes assertion failed")

    # 9. get_wiki_topic
    wiki_post = client.get_wiki_topic(slug_or_query: "hoa-don-dien-tu")
    check_cond(errors,
               wiki_post["slug"] == "hoa-don-dien-tu" && wiki_post["verification_status"] == "verified",
               "get_wiki_topic assertion failed")

    # 10. get_wiki_topic_by_slug
    wiki_get = client.get_wiki_topic_by_slug("hoa-don-dien-tu", include_stale: true)
    check_cond(errors,
               wiki_get["slug"] == "hoa-don-dien-tu" && !wiki_get["page_id"].to_s.empty?,
               "get_wiki_topic_by_slug assertion failed")

    # 11. verify_citation
    ver = client.verify_citation(
      claim_text: "Hóa đơn điện tử từ máy tính tiền",
      cited_doc_number: "123/2020/ND-CP",
      cited_article: "Điều 10",
      as_of_date: "2025-12-31"
    )
    check_cond(errors,
               ver["verdict"] == "supported" && ver["citation_exists"] == true && ver["effective_on_date"] == true,
               "verify_citation assertion failed")

    # 12. check_obligations
    obl = client.check_obligations(
      entity_profile: { entity_type: "sme", tax_method: "deduction" },
      period_ym: "2026-07"
    )
    check_cond(errors,
               obl["period_ym"] == "2026-07" &&
                 (obl["obligations"] || []).length == 1 &&
                 obl.dig("obligations", 0, "status") == "human_approved",
               "check_obligations assertion failed")

    # 13. subscribe_changes
    sub = client.subscribe_changes(
      domains: ["tax"],
      doc_uris: ["vn/nd/2020/123-nd-cp"],
      webhook_url: "https://example.com/hook"
    )
    check_cond(errors,
               !sub["subscription_id"].to_s.empty? &&
                 sub["webhook_url_host"] == "example.com" &&
                 !sub["signing_secret_once"].to_s.empty?,
               "subscribe_changes assertion failed")

    # 14. list_watch_subscriptions
    subs = client.list_watch_subscriptions
    check_cond(errors,
               (subs["subscriptions"] || []).length == 1 &&
                 subs.dig("subscriptions", 0, "webhook_url_host") == "example.com",
               "list_watch_subscriptions assertion failed")

    # 15. delete_watch_subscription
    del_sub = client.delete_watch_subscription("01950000-0000-7000-8000-000000000010")
    check_cond(errors, del_sub["deleted"] == true, "delete_watch_subscription assertion failed")

    # 16. submit_feedback
    fb = client.submit_feedback(
      category: "text_error",
      summary: "Clause 2 wording differs from official gazette PDF.",
      node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      practitioner_role: "accountant"
    )
    check_cond(errors,
               !fb["ticketId"].to_s.empty? && fb["status"] == "queued_for_review" && fb["previewMode"] == false,
               "submit_feedback assertion failed")

    # 17. list_annotations
    anns = client.list_annotations
    check_cond(errors,
               anns.is_a?(Array) && anns.length == 1 &&
                 anns[0]["kind"] == "bookmark" &&
                 anns[0]["nodeUri"] == "vn/nd/2020/123-nd-cp/art-10",
               "list_annotations assertion failed")

    # 18. create_annotation
    ann = client.create_annotation(
      kind: "bookmark",
      node_uri: "vn/nd/2020/123-nd-cp/art-10",
      title: "E-invoice",
      note_body: "Key provision"
    )
    check_cond(errors,
               !ann["id"].to_s.empty? && ann["title"] == "E-invoice" && ann["noteBody"] == "Key provision",
               "create_annotation assertion failed")

    # 19. delete_annotation
    del_ann = client.delete_annotation("01950000-0000-7000-8000-000000000020")
    check_cond(errors, del_ann["deleted"] == true, "delete_annotation assertion failed")

    if enable_business_risk
      verify_tax_code(errors)

      ent = client.get_entitlements
      check_cond(errors, !ent["tier"].to_s.empty? && !ent["watchlist_plan"].to_s.empty?, "get_entitlements assertion failed")

      risk = client.check_business_risk(tax_code: "0101234567", include_industries: true)
      check_cond(errors, risk["tax_code"] == "0101234567" && !risk["overall_status"].to_s.empty?, "check_business_risk assertion failed")

      inv = client.check_invoice_vendor_risk(
        tax_code: "0101234567",
        invoice_date: "2026-01-15",
        invoice_amount_vnd: 25_000_000,
        invoice_type: "vat_einvoice"
      )
      check_cond(errors, inv["tax_code"] == "0101234567" && !inv["temporal_verdict"].to_s.empty?, "check_invoice_vendor_risk assertion failed")

      wl = client.list_mst_watchlist(limit: 20, offset: 0)
      check_cond(errors, wl["items"].is_a?(Array), "list_mst_watchlist assertion failed")

      wl_add = client.add_mst_watchlist(items: [{ tax_code: "0101234567", label: "Vendor A" }])
      check_cond(errors, !wl_add["subscription_id"].to_s.empty? && wl_add.key?("added"), "add_mst_watchlist assertion failed")

      wl_del = client.delete_mst_watchlist_item("01950000-0000-7000-8000-000000000040")
      check_cond(errors, wl_del["deleted"] == true, "delete_mst_watchlist_item assertion failed")

      corr = client.create_business_risk_correction(
        tax_code: "0101234567",
        evidence_note: "Reinstated per official tax authority notice."
      )
      check_cond(errors, !corr["request_id"].to_s.empty? && !corr["status"].to_s.empty?, "create_business_risk_correction assertion failed")
    end

    if enable_regulatory_impact
      impact = client.assess_regulatory_impact(
        node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
        date_a: "2025-01-01",
        date_b: "2026-07-01",
        entity_profile: { entity_type: "sme", tax_method: "deduction" },
        domains: %w[tax einvoice]
      )
      check_cond(errors,
                 impact["target_uri"] == "vn/nd/2020/123-nd-cp/art-10/cl-2" &&
                   impact["human_review_required"] == true &&
                   DosLaw::Constants::REGULATORY_IMPACT_LEVELS.include?(impact["impact_level"]),
                 "assess_regulatory_impact assertion failed")
      if !impact["impact_basis"].nil?
        check_cond(errors, DosLaw::Constants::REGULATORY_IMPACT_BASES.include?(impact["impact_basis"]),
                   "assess_regulatory_impact invalid impact_basis")
      end
      diff_summary = impact["diff_summary"].is_a?(Hash) ? impact["diff_summary"] : {}
      if diff_summary["operative_amending_acts"].is_a?(Array)
        diff_summary["operative_amending_acts"].each_with_index do |act, idx|
          check_cond(errors,
                     act.is_a?(Hash) && !act["doc_uri"].to_s.empty? && !act["relation_type"].to_s.empty? && act["affected_node_uris"].is_a?(Array),
                     "assess_regulatory_impact operative_amending_acts[#{idx}] missing required fields")
        end
      end
      if diff_summary["consolidated_source_doc_uri"].is_a?(String) && !diff_summary["consolidated_source_doc_uri"].empty?
        check_cond(errors, DosLaw::Uri.valid_canonical_uri?(diff_summary["consolidated_source_doc_uri"]),
                   "assess_regulatory_impact invalid consolidated_source_doc_uri")
      end
    end

    if enable_case_law
      check_cond(errors, DosLaw::Uri.valid_case_law_slug?("an-le-so-01-2016-al") == true, "valid_case_law_slug? valid failed")
      check_cond(errors, DosLaw::Uri.valid_case_law_slug?("Invalid_Slug") == false, "valid_case_law_slug? invalid should fail")

      cl_search = client.search_case_law_precedents(domain: "dan-su", status: "active", year: 2016, page: 1, limit: 10)
      check_cond(errors,
                 cl_search["items"].is_a?(Array) && cl_search["total"].is_a?(Integer) && cl_search["total"] >= 0,
                 "search_case_law_precedents response shape mismatch")
      (cl_search["items"] || []).each_with_index do |item, idx|
        next unless item.is_a?(Hash)
        check_cond(errors, DosLaw::Uri.valid_case_law_slug?(item["slug"]), "search_case_law_precedents items[#{idx}] invalid slug")
        check_cond(errors, item["source_url"].to_s.start_with?(DosLaw::Constants::ANLE_SOURCE_URL_PREFIX),
                   "search_case_law_precedents items[#{idx}] invalid source_url prefix")
      end

      cl_detail = client.get_case_law_precedent("an-le-so-01-2016-al")
      check_cond(errors,
                 DosLaw::Uri.valid_case_law_slug?(cl_detail["slug"]) &&
                   cl_detail["source_url"].to_s.start_with?(DosLaw::Constants::ANLE_SOURCE_URL_PREFIX),
                 "get_case_law_precedent response shape mismatch")
    end

    if enable_templates
      check_cond(errors, DosLaw::Uri.valid_template_id?("proc:1.000123-mau-01") == true, "valid_template_id? valid failed")
      check_cond(errors, DosLaw::Uri.valid_template_id?("bad:123") == false, "valid_template_id? invalid should fail")
      check_cond(errors, !DosLaw::Uri.sanitize_official_gov_download_url("https://dichvucong.gov.vn/files/mau-01.docx").nil?,
                 "sanitize_official_gov_download_url valid gov.vn failed")
      check_cond(errors, DosLaw::Uri.sanitize_official_gov_download_url("https://evil.com/files/mau-01.docx").nil?,
                 "sanitize_official_gov_download_url non-gov should fail")

      tpl_list = client.list_templates(source_type: "procedure", status: "valid", page: 1, limit: 10)
      check_cond(errors, tpl_list["items"].is_a?(Array) && tpl_list["pagination"].is_a?(Hash), "list_templates response shape mismatch")
      (tpl_list["items"] || []).each_with_index do |item, idx|
        next unless item.is_a?(Hash)
        check_cond(errors, DosLaw::Uri.valid_template_id?(item["id"]), "list_templates items[#{idx}] invalid id")
        if item["download_url"].is_a?(String) && !item["download_url"].empty?
          check_cond(errors, !DosLaw::Uri.sanitize_official_gov_download_url(item["download_url"]).nil?,
                     "list_templates items[#{idx}] invalid download_url")
        end
      end

      tpl_detail = client.get_template_by_id("proc:1.000123-mau-01", as_of_date: "2026-12-20")
      check_cond(errors, DosLaw::Uri.valid_template_id?(tpl_detail["id"]), "get_template_by_id response shape mismatch")
    end

    if enable_curated_docx
      check_cond(errors, DosLaw::Uri.valid_curated_template_id?("curated:hdld-khong-xac-dinh-thoi-han") == true, "valid_curated_template_id? valid failed")
      check_cond(errors, DosLaw::Uri.valid_curated_template_id?("proc:1.000123-mau-01") == false, "valid_curated_template_id? proc should fail")
      check_cond(errors, DosLaw::Uri.valid_template_id?("curated:hdld-khong-xac-dinh-thoi-han") == true, "valid_template_id? curated failed")
      check_cond(errors, DosLaw::Uri.valid_docx_download_path?("/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx") == true,
                 "valid_docx_download_path? valid failed")
      check_cond(errors, DosLaw::Uri.valid_docx_download_path?("/v1/law/templates/proc:1.000123-mau-01/docx") == false,
                 "valid_docx_download_path? proc should fail")

      docx = client.download_template_docx("curated:hdld-khong-xac-dinh-thoi-han")
      check_cond(errors,
                 docx["data"].is_a?(String) &&
                   docx["data"].bytesize >= 4 &&
                   docx["data"].b.start_with?("PK\x03\x04".b) &&
                   docx["content_type"].to_s.downcase.include?("wordprocessingml.document"),
                 "download_template_docx response shape or PKZIP signature mismatch")
    end

    if enable_catalog_query
      check_cond(errors, DosLaw::Constants::CATALOG_QUERY_MAX_LENGTH == 160, "CATALOG_QUERY_MAX_LENGTH must be 160")

      rejected_over = false
      begin
        client.browse_catalog(q: "đ" * (DosLaw::Constants::CATALOG_QUERY_MAX_LENGTH + 1))
      rescue ArgumentError
        rejected_over = true
      end
      check_cond(errors, rejected_over, "browse_catalog expected ArgumentError for q > 160 chars")

      rejected_non_str = false
      begin
        client.browse_catalog(q: 123)
      rescue ArgumentError
        rejected_non_str = true
      end
      check_cond(errors, rejected_non_str, "browse_catalog expected ArgumentError for non-string q")

      cat_q = client.browse_catalog(q: "  hóa đơn điện tử  ", domain: "tax", page: 1, limit: 20)
      check_cond(errors,
                 cat_q["items"].is_a?(Array) &&
                   (!cat_q.key?("degraded") || cat_q["degraded"] == true || cat_q["degraded"] == false),
                 "browse_catalog(q) response shape mismatch")
    end

    if enable_hs_tariff
      check_cond(errors, DosLaw::Uri.normalize_hs_code_input(" 8471.30.20 ") == "84713020", "normalize_hs_code_input valid failed")
      check_cond(errors, DosLaw::Uri.normalize_hs_code_input("../8471").nil?, "normalize_hs_code_input traversal should fail")
      check_cond(errors, DosLaw::Uri.valid_hs_code?("84713020") == true, "valid_hs_code? valid failed")
      check_cond(errors, DosLaw::Uri.valid_hs_chapter?("84") == true, "valid_hs_chapter? valid failed")
      check_cond(errors, DosLaw::Uri.hs_fta_regime?("EVFTA") == true, "hs_fta_regime?(EVFTA) should be true")
      check_cond(errors, DosLaw::Uri.hs_fta_regime?("MFN") == false, "hs_fta_regime?(MFN) should be false")
      check_cond(errors, DosLaw::Uri.safe_hs_source_url?("https://customs.gov.vn/bieu-thue/2026") == true, "safe_hs_source_url? https failed")
      check_cond(errors, DosLaw::Uri.safe_hs_source_url?("http://customs.gov.vn/bieu-thue/2026") == false, "safe_hs_source_url? http should fail")
      check_cond(errors, DosLaw::Uri.safe_hs_source_url?("javascript:alert(1)") == false, "safe_hs_source_url? js should fail")
      check_cond(errors, DosLaw::Uri.safe_hs_source_url?("https://user:pass@customs.gov.vn/") == false, "safe_hs_source_url? creds should fail")

      hs_search = client.search_hs_codes(q: "máy vi tính", chapter: "84", level: 8, regime: "EVFTA", as_of: "2026-12-21", page: 1, limit: 10)
      check_cond(errors, hs_search["items"].is_a?(Array) && hs_search.key?("page") && hs_search.key?("limit"),
                 "search_hs_codes response shape mismatch")

      hs_detail = client.get_hs_code_detail("8471.30.20", regime: "EVFTA", as_of: "2026-12-21")
      check_cond(errors, DosLaw::Uri.valid_hs_code?(hs_detail["code"]), "get_hs_code_detail response shape mismatch")

      hs_calc = client.calculate_hs_tariff(
        hs_code: "8471.30.20",
        cif_value: 10_000,
        currency: "USD",
        exchange_rate_vnd: 25_400,
        regime: "EVFTA",
        as_of: "2026-12-21"
      )
      check_cond(errors, DosLaw::Uri.valid_hs_code?(hs_calc["hs_code"]) && hs_calc.key?("landed_cost_vnd"),
                 "calculate_hs_tariff response shape mismatch")
    end

    if enable_procedures
      check_cond(errors, DosLaw::Uri.valid_procedure_code_or_slug?("1.002044") == true, "valid_procedure_code_or_slug? valid code failed")
      check_cond(errors, DosLaw::Uri.valid_procedure_code_or_slug?("1-002044-dang-ky-su-dung-hoa-don-dien-tu") == true, "valid_procedure_code_or_slug? valid slug failed")
      check_cond(errors, DosLaw::Uri.valid_procedure_code_or_slug?("") == false, "valid_procedure_code_or_slug? empty should fail")
      check_cond(errors, DosLaw::Uri.valid_procedure_code_or_slug?("../admin") == false, "valid_procedure_code_or_slug? traversal should fail")
      check_cond(errors, DosLaw::Uri.valid_procedure_code_or_slug?("1..2") == false, "valid_procedure_code_or_slug? double dot should fail")
      check_cond(errors, DosLaw::Uri.valid_procedure_code_or_slug?(".leading") == false, "valid_procedure_code_or_slug? leading dot should fail")
      check_cond(errors, DosLaw::Uri.valid_dvcqg_source_url?("https://dichvucong.gov.vn/danh-sach-thu-tuc/123") == true, "valid_dvcqg_source_url? valid failed")
      check_cond(errors, DosLaw::Uri.valid_dvcqg_source_url?("http://dichvucong.gov.vn/danh-sach-thu-tuc/123") == false, "valid_dvcqg_source_url? http should fail")
      check_cond(errors, DosLaw::Uri.valid_dvcqg_source_url?("https://dichvucong.gov.vn.evil.com/123") == false, "valid_dvcqg_source_url? spoofed host should fail")

      proc_search = client.search_procedures(
        q: "hóa đơn điện tử",
        level: "ministry",
        agency_code: "G12",
        full_process: true,
        page: 1,
        page_size: 10
      )
      check_cond(errors,
                 proc_search["items"].is_a?(Array) &&
                   proc_search["items"].length >= 1 &&
                   DosLaw::Uri.valid_procedure_code_or_slug?(proc_search["items"][0]["procedure_code"]) &&
                   DosLaw::Uri.valid_dvcqg_source_url?(proc_search["items"][0]["source_url"]),
                 "search_procedures response shape mismatch")

      proc_detail = client.get_procedure("1.002044", as_of_date: "2025-07-01")
      check_cond(errors,
                 proc_detail["procedure_code"] == "1.002044" &&
                   DosLaw::Uri.valid_dvcqg_source_url?(proc_detail["source_url"]),
                 "get_procedure response shape mismatch")
    end
  rescue StandardError => e
    errors << "REST conformance exception: #{DosLaw::ApiError.sanitize_string(e.message, [api_key])}"
    return []
  end

  expected_routes = [
    ["GET", "/v1/law/catalog", false],
    ["POST", "/v1/law/search", true],
    ["GET", "/v1/law/article", false],
    ["GET", "/v1/law/as-of", false],
    ["POST", "/v1/law/effectiveness", true],
    ["POST", "/v1/law/compare", true],
    ["POST", "/v1/law/related", true],
    ["POST", "/v1/law/recent-changes", true],
    ["POST", "/v1/law/wiki/topics", true],
    ["GET", "/v1/law/wiki/topics/hoa-don-dien-tu", false],
    ["POST", "/v1/law/citations/verify", true],
    ["POST", "/v1/law/compliance/obligations", true],
    ["POST", "/v1/law/watch/subscriptions", true],
    ["GET", "/v1/law/watch/subscriptions", false],
    ["DELETE", "/v1/law/watch/subscriptions/01950000-0000-7000-8000-000000000010", false],
    ["POST", "/v1/law/feedback", true],
    ["GET", "/v1/law/annotations", false],
    ["POST", "/v1/law/annotations", true],
    ["DELETE", "/v1/law/annotations/01950000-0000-7000-8000-000000000020", false],
  ]
  if enable_business_risk
    expected_routes.concat([
      ["GET", "/v1/law/entitlements", false],
      ["POST", "/v1/law/risk/lookup", true],
      ["POST", "/v1/law/risk/invoice-check", true],
      ["GET", "/v1/law/risk/watchlist", false],
      ["POST", "/v1/law/risk/watchlist", true],
      ["DELETE", "/v1/law/risk/watchlist/01950000-0000-7000-8000-000000000040", false],
      ["POST", "/v1/law/risk/corrections", true],
    ])
  end
  expected_routes << ["POST", "/v1/law/compliance/impact", true] if enable_regulatory_impact
  if enable_case_law
    expected_routes << ["GET", "/v1/law/case-law", false]
    expected_routes << ["GET", "/v1/law/case-law/an-le-so-01-2016-al", false]
  end
  if enable_templates
    expected_routes << ["GET", "/v1/law/templates", false]
    expected_routes << ["GET", "/v1/law/templates/proc%3A1.000123-mau-01", false]
  end
  expected_routes << ["GET", "/v1/law/templates/curated%3Ahdld-khong-xac-dinh-thoi-han/docx", false] if enable_curated_docx

  catalog_query_idx = -1
  if enable_catalog_query
    catalog_query_idx = expected_routes.length
    expected_routes << ["GET", "/v1/law/catalog", false]
  end
  if enable_hs_tariff
    expected_routes << ["GET", "/v1/law/hs-codes", false]
    expected_routes << ["GET", "/v1/law/hs-codes/84713020", false]
    expected_routes << ["POST", "/v1/law/hs-codes/calculate", true]
  end
  if enable_procedures
    expected_routes << ["GET", "/v1/law/procedures", false]
    expected_routes << ["GET", "/v1/law/procedures/1.002044", false]
  end

  check_cond(errors, captured.length == expected_routes.length,
             "Expected #{expected_routes.length} REST requests, captured #{captured.length}")

  routes = []
  want_auth = "Bearer #{api_key}"
  want_ua = DosLaw::DEFAULT_USER_AGENT

  captured.each_with_index do |req, i|
    route = "#{req[:method]} #{req[:path]}"
    routes << route
    if expected_routes[i]
      exp_method, exp_path, has_body = expected_routes[i]
      check_cond(errors, req[:method] == exp_method && req[:path] == exp_path,
                 "REST route[#{i}] = \"#{route}\", want \"#{exp_method} #{exp_path}\"")
      if has_body
        check_cond(errors, req[:headers]["content-type"] == "application/json",
                   "REST route[#{i}] (#{route}) Content-Type mismatch")
      end
    end
    check_cond(errors, req[:headers]["authorization"] == want_auth, "REST route[#{i}] Authorization mismatch")
    if req[:path].end_with?("/docx")
      check_cond(errors, req[:headers]["accept"].to_s.include?("application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
                 "REST route[#{i}] Accept mismatch for docx")
    else
      check_cond(errors, req[:headers]["accept"] == "application/json", "REST route[#{i}] Accept mismatch")
    end
    check_cond(errors, req[:headers]["user-agent"] == want_ua, "REST route[#{i}] User-Agent mismatch")
  end

  if captured.length >= 10
    q_cat = parse_query_params(captured[0][:query])
    check_cond(errors, q_cat["domain"] == "tax" && q_cat["doc_type"] == "nghi_dinh" && q_cat["province"] == "ho-chi-minh",
               "browse_catalog query mismatch")
    q_art = parse_query_params(captured[2][:query])
    check_cond(errors, q_art["node_uri"] == "vn/nd/2020/123-nd-cp/art-10/cl-2" && q_art["as_of_date"] == "2025-12-31",
               "get_article query mismatch")
    q_asof = parse_query_params(captured[3][:query])
    check_cond(errors, q_asof["doc_uri"] == "vn/nd/2020/123-nd-cp" && q_asof["as_of_date"] == "2025-12-31" && q_asof["locale"] == "en",
               "get_law_as_of query mismatch")
    q_wiki = parse_query_params(captured[9][:query])
    check_cond(errors, q_wiki["include_stale"] == "true", "get_wiki_topic_by_slug query mismatch")
  end

  if enable_business_risk && captured.length >= 26
    check_cond(errors, captured[20][:query].empty?, "check_business_risk must never send tax_code in query string")
    q_wl = parse_query_params(captured[22][:query])
    check_cond(errors, q_wl["limit"] == "20" && q_wl["offset"] == "0", "list_mst_watchlist query mismatch")
  end

  if enable_catalog_query && catalog_query_idx >= 0 && captured[catalog_query_idx]
    q_search = parse_query_params(captured[catalog_query_idx][:query])
    check_cond(errors, q_search["q"] == "hóa đơn điện tử", "browse_catalog(q) query mismatch")
  end

  routes
end

def verify_mcp(
  errors,
  endpoint,
  api_key,
  expected_tools,
  enable_business_risk: false,
  enable_regulatory_impact: false,
  enable_case_law: false,
  enable_templates: false,
  enable_hs_tariff: false,
  enable_procedures: false
)
  begin
    require_loopback_endpoint!(endpoint, "MCP")
  rescue StandardError => e
    errors << e.message
    return []
  end

  captured = []
  recording_transport = lambda do |method, url, headers, body, timeout|
    captured << {
      method: method,
      headers: DosLaw::HttpTransport.normalize_headers(headers),
    }
    DosLaw::HttpTransport.send_http_request(
      method: method,
      url: url,
      headers: headers,
      body: body,
      timeout_seconds: timeout,
      redact_secrets: [api_key]
    )
  end

  called = []
  tool_calls = []

  begin
    mcp = DosLaw::McpClient.new(
      api_key: api_key,
      endpoint: endpoint,
      timeout_seconds: 15.0,
      max_retries: 0,
      transport: recording_transport
    )

    init_res = mcp.initialize_session
    check_cond(errors, init_res["protocolVersion"] == DosLaw::MCP_PROTOCOL_VERSION, "MCP initialize protocolVersion mismatch")
    check_cond(errors, mcp.session_id == "mock-sess-2026", "MCP session_id = #{mcp.session_id.inspect}, want \"mock-sess-2026\"")

    mcp.ping

    tools_res = mcp.list_tools
    tools = tools_res["tools"] || []
    check_cond(errors, tools.is_a?(Array) && [11, 13, 14, 16, 18, 20, 22, 25, 26].include?(tools.length),
               "MCP tools/list expected 11..26 tools, got #{tools.length}")
    got_names = tools.map { |t| t["name"].to_s }
    if !expected_tools.empty?
      check_cond(errors, got_names == expected_tools, "MCP tools/list names diverged")
    end

    has_business_risk = enable_business_risk || got_names.include?("check_business_risk")
    has_regulatory_impact = enable_regulatory_impact || got_names.include?("assess_regulatory_impact")
    has_case_law = enable_case_law || got_names.include?("search_precedents")
    has_templates = enable_templates || got_names.include?("search_templates")
    has_hs_tariff = enable_hs_tariff || got_names.include?("search_hs_codes")
    has_procedures = enable_procedures || got_names.include?("search_procedures")

    assert_tool_res = lambda do |label, expected_tool, res|
      sc = res["structuredContent"]
      unless sc.is_a?(Hash)
        errors << "MCP tool #{label} missing structuredContent"
        return false
      end
      ok = !res["isError"] && sc["ok"] == true && sc["tool"] == expected_tool && sc["session"] == "seen"
      check_cond(errors, ok, "MCP tool #{label} unexpected structuredContent")
      ok
    end

    raw_res = mcp.call_tool("search_laws", query: "hóa đơn điện tử")
    assert_tool_res.call("call_tool(search_laws)", "search_laws", raw_res)

    tool_calls = [
      ["search_laws", -> { mcp.search_laws(query: "hóa đơn điện tử") }],
      ["get_article", -> { mcp.get_article(node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2") }],
      ["get_law_as_of", -> { mcp.get_law_as_of(doc_uri: "vn/nd/2020/123-nd-cp", as_of_date: "2025-12-31") }],
      ["check_effectiveness", -> { mcp.check_effectiveness(doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp", as_of_date: "2025-12-31") }],
      ["compare_versions", -> { mcp.compare_versions(node_uri: "vn/nd/2020/123-nd-cp/art-10", date_a: "2025-01-01", date_b: "2026-07-01") }],
      ["get_related_laws", -> { mcp.get_related_laws(doc_uri: "vn/nd/2020/123-nd-cp", depth: 2) }],
      ["get_recent_changes", -> { mcp.get_recent_changes(since_date: "2026-01-01") }],
      ["get_wiki_topic", -> { mcp.get_wiki_topic(slug_or_query: "hoa-don-dien-tu") }],
      ["verify_citation", -> { mcp.verify_citation(claim_text: "claim", cited_doc_number: "123/2020/ND-CP") }],
      ["check_obligations", -> { mcp.check_obligations(entity_profile: { entity_type: "sme" }, period_ym: "2026-07") }],
      ["subscribe_changes", -> { mcp.subscribe_changes(domains: ["tax"], webhook_url: "https://example.com/hook") }],
    ]

    if has_business_risk
      verify_tax_code(errors)
      tool_calls << ["check_business_risk", -> { mcp.check_business_risk(tax_code: "0101234567") }]
      tool_calls << ["check_invoice_vendor_risk", -> { mcp.check_invoice_vendor_risk(tax_code: "0101234567", invoice_date: "2026-01-15") }]
    end
    if has_regulatory_impact
      tool_calls << [
        "assess_regulatory_impact",
        -> {
          mcp.assess_regulatory_impact(
            node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
            date_a: "2025-01-01",
            date_b: "2026-07-01",
            entity_profile: { entity_type: "sme", tax_method: "deduction" },
            domains: ["tax"]
          )
        },
      ]
    end
    if has_case_law
      tool_calls << ["search_precedents", -> { mcp.search_precedents(domain: "dan-su", status: "active", year: 2016, page: 1, limit: 10) }]
      tool_calls << ["get_precedent", -> { mcp.get_precedent(slug: "an-le-so-01-2016-al") }]
    end
    if has_templates
      tool_calls << ["search_templates", -> { mcp.search_templates(source_type: "procedure", status: "valid", page: 1, limit: 10) }]
      tool_calls << ["get_template", -> { mcp.get_template(id: "proc:1.000123-mau-01", as_of_date: "2026-12-20") }]
    end
    if has_hs_tariff
      tool_calls << ["search_hs_codes", -> { mcp.search_hs_codes(query: "máy vi tính", chapter: "84", level: 8, regime: "EVFTA", as_of: "2026-12-21", limit: 10) }]
      tool_calls << ["get_hs_tariff", -> { mcp.get_hs_tariff(hs_code: "8471.30.20", regime: "EVFTA", as_of: "2026-12-21") }]
    end
    if has_procedures
      tool_calls << ["search_procedures", -> { mcp.search_procedures(q: "hóa đơn điện tử", level: "ministry", agency_code: "G12", full_process: true, page: 1, page_size: 10) }]
      tool_calls << ["get_procedure", -> { mcp.get_procedure(code_or_slug: "1.002044", as_of_date: "2025-07-01") }]
    end

    tool_calls.each do |tool_name, fn|
      res = fn.call
      called << tool_name if assert_tool_res.call(tool_name, tool_name, res)
    end
  rescue StandardError => e
    errors << "MCP conformance exception: #{DosLaw::ApiError.sanitize_string(e.message, [api_key])}"
    return []
  end

  expected_req_count = 5 + tool_calls.length
  check_cond(errors, captured.length == expected_req_count,
             "Expected #{expected_req_count} MCP HTTP requests, captured #{captured.length}")

  want_auth = "Bearer #{api_key}"
  want_ua = DosLaw::DEFAULT_USER_AGENT

  captured.each_with_index do |req, i|
    check_cond(errors, req[:method] == "POST", "MCP request[#{i}] method mismatch")
    check_cond(errors, req[:headers]["authorization"] == want_auth, "MCP request[#{i}] Authorization mismatch")
    check_cond(errors, req[:headers]["accept"] == "application/json, text/event-stream", "MCP request[#{i}] Accept mismatch")
    check_cond(errors, req[:headers]["content-type"] == "application/json", "MCP request[#{i}] Content-Type mismatch")
    check_cond(errors, req[:headers]["user-agent"] == want_ua, "MCP request[#{i}] User-Agent mismatch")
    check_cond(errors, req[:headers]["mcp-protocol-version"] == DosLaw::MCP_PROTOCOL_VERSION,
               "MCP request[#{i}] MCP-Protocol-Version mismatch")
    if i > 0
      check_cond(errors, req[:headers]["mcp-session-id"] == "mock-sess-2026",
                 "MCP request[#{i}] missing Mcp-Session-Id=mock-sess-2026")
    end
  end

  called
end

# Main execution
begin
  cli = parse_cli_args(ARGV)
  modes = parse_modes(cli[:mode])
  cfg = read_conformance_input(cli[:input])
rescue StandardError => e
  $stdout.puts(JSON.generate({ "ok" => false, "uriChecked" => 0, "errors" => [DosLaw::ApiError.sanitize_string(e.message)] }))
  exit(1)
end

errors = []
out = { "ok" => true, "uriChecked" => 0 }
executed = 0

enable_business_risk = !!cfg["enableBusinessRisk"]
enable_regulatory_impact = !!cfg["enableRegulatoryImpact"]
enable_case_law = !!cfg["enableCaseLaw"]
enable_templates = !!cfg["enableTemplates"]
enable_curated_docx = !!cfg["enableCuratedDocx"]
enable_catalog_query = !!cfg["enableCatalogQuery"]
enable_hs_tariff = !!cfg["enableHsTariff"]
enable_procedures = !!cfg["enableProcedures"]

if modes["all"] || modes["constants"]
  if cfg["constants"].is_a?(Hash)
    executed += 1
    verify_constants(errors, cfg["constants"])
    verify_tax_code(errors) if enable_business_risk
  elsif !modes["all"]
    errors << "constants mode requested without constants input"
  end
end

if modes["all"] || modes["uri"]
  if cfg["uriVectors"].is_a?(Array) && !cfg["uriVectors"].empty?
    executed += 1
    out["uriChecked"] = verify_uris(errors, cfg["uriVectors"])
  elsif !modes["all"]
    errors << "uri mode requested without uriVectors input"
  end
end

if modes["all"] || modes["hmac"]
  if cfg["hmacVectors"].is_a?(Array) && !cfg["hmacVectors"].empty?
    executed += 1
    webhook_events = cfg["webhookEvents"].is_a?(Array) ? cfg["webhookEvents"] : []
    out["hmacResults"] = verify_hmac(errors, cfg["hmacVectors"], webhook_events)
  elsif !modes["all"]
    errors << "hmac mode requested without hmacVectors input"
  end
end

if modes["all"] || modes["rest"]
  if cfg["restBaseUrl"].is_a?(String) && !cfg["restBaseUrl"].empty?
    executed += 1
    out["restRoutes"] = verify_rest(
      errors,
      cfg["restBaseUrl"],
      cfg["restApiKey"].to_s,
      enable_business_risk: enable_business_risk,
      enable_regulatory_impact: enable_regulatory_impact,
      enable_case_law: enable_case_law,
      enable_templates: enable_templates,
      enable_curated_docx: enable_curated_docx,
      enable_catalog_query: enable_catalog_query,
      enable_hs_tariff: enable_hs_tariff,
      enable_procedures: enable_procedures
    )
  elsif !modes["all"]
    errors << "rest mode requested without restBaseUrl input"
  end
end

if modes["all"] || modes["mcp"]
  if cfg["mcpEndpoint"].is_a?(String) && !cfg["mcpEndpoint"].empty?
    executed += 1
    expected_mcp_tools = cfg["expectedMcpTools"].is_a?(Array) ? cfg["expectedMcpTools"] : []
    out["mcpTools"] = verify_mcp(
      errors,
      cfg["mcpEndpoint"],
      cfg["mcpApiKey"].to_s,
      expected_mcp_tools,
      enable_business_risk: enable_business_risk,
      enable_regulatory_impact: enable_regulatory_impact,
      enable_case_law: enable_case_law,
      enable_templates: enable_templates,
      enable_hs_tariff: enable_hs_tariff,
      enable_procedures: enable_procedures
    )
  elsif !modes["all"]
    errors << "mcp mode requested without mcpEndpoint input"
  end
end

errors << "no conformance suites executed (check --mode and JSON input)" if executed == 0

out["ok"] = errors.empty?
out["errors"] = errors unless errors.empty?

$stdout.puts(JSON.generate(out))
exit(out["ok"] ? 0 : 1)
