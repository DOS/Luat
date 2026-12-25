# frozen_string_literal: true

require "date"
require "json"

module DosLaw
  # Zero-dependency REST v1 client for the DOS Legal Core API (https://api.dos.ai/v1/law).
  #
  # Covers all 37 verified REST v1 operations across 34 OpenAPI paths plus GET /openapi.json,
  # bounded 429/503 retries honoring Retry-After, X-Request-Id capture, strict server-bound
  # tenant_org_id rejection, HTTPS/SSRF enforcement, and injectable HTTP transport.
  class Client
    MAX_ISSUER_CHARS = 120
    MIN_LEGAL_YEAR = 1945
    MAX_LEGAL_YEAR = 2100
    MAX_WATCHLIST_LABEL_CHARS = 120
    MAX_WATCHLIST_BATCH_ITEMS = 500
    MAX_WATCHLIST_LIMIT = 500
    MAX_WATCHLIST_OFFSET = 10_000
    MAX_REINSTATEMENT_NOTICE_CHARS = 128
    MAX_EVIDENCE_NOTE_CHARS = 4000
    MAX_IMPACT_DOMAINS = 20

    UUID_PATTERN = /\A[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z/i
    ISO_DATE_PATTERN = /\A([0-9]{4})-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])\z/
    DOCX_ACCEPT_HEADER = "application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/json"

    attr_reader :base_url, :timeout_seconds, :max_retries, :user_agent

    def initialize(
      api_key:,
      base_url: DEFAULT_BASE_URL,
      timeout_seconds: HttpTransport::DEFAULT_TIMEOUT_SECONDS,
      max_retries: HttpTransport::DEFAULT_MAX_RETRIES,
      retry_base_delay_seconds: HttpTransport::DEFAULT_RETRY_BASE_DELAY_SECONDS,
      retry_max_delay_seconds: HttpTransport::DEFAULT_RETRY_MAX_DELAY_SECONDS,
      transport: nil,
      sleep_fn: nil,
      user_agent: DEFAULT_USER_AGENT
    )
      if !api_key.is_a?(String) || api_key.strip.empty?
        raise ArgumentError, "DosLaw::Client requires a non-empty api_key (dos_sk_...)"
      end
      HttpTransport.assert_no_header_control_chars!(api_key, "api_key")
      HttpTransport.assert_no_header_control_chars!(user_agent.to_s, "user_agent")

      if !timeout_seconds.is_a?(Numeric) || !timeout_seconds.to_f.finite? || timeout_seconds.to_f <= 0.0
        raise ArgumentError, "DosLaw::Client timeout_seconds must be positive, got #{timeout_seconds}"
      end

      HttpTransport.validate_retry_config!(max_retries, retry_base_delay_seconds, retry_max_delay_seconds)

      @api_key = api_key
      @base_url = HttpTransport.validate_endpoint_url(base_url, "base_url")
      @timeout_seconds = timeout_seconds.to_f
      @max_retries = max_retries
      @retry_base_delay_seconds = retry_base_delay_seconds.to_f
      @retry_max_delay_seconds = retry_max_delay_seconds.to_f
      trimmed_ua = user_agent.to_s.strip
      @user_agent = trimmed_ua.empty? ? DEFAULT_USER_AGENT : trimmed_ua
      @transport = transport || lambda do |method, url, headers, body, timeout|
        HttpTransport.send_http_request(
          method: method,
          url: url,
          headers: headers,
          body: body,
          timeout_seconds: timeout,
          redact_secrets: [@api_key]
        )
      end
      @sleep_fn = sleep_fn || ->(seconds) { sleep(seconds) if seconds > 0.0 }
    end

    # Prevent accidental API key disclosure in inspect/logs/IRB.
    def inspect
      "#<#{self.class.name} base_url=#{@base_url.inspect} api_key=\"[REDACTED]\" max_retries=#{@max_retries}>"
    end

    alias to_s inspect

    # =========================================================================
    # 37 OpenAPI REST v1 Operations (+ GET /openapi.json)
    # =========================================================================

    # 1. GET /catalog — Browse and filter Vietnamese legal documents with facets.
    # Supports `q` (max 160 Unicode chars) and preserves `degraded` boolean in response.
    def browse_catalog(params = {})
      query = self.class.build_browse_catalog_query(params)
      request("GET", "/catalog", query: query, body: nil, retryable: true)
    end

    # 2. POST /search — Hybrid bitemporal Vietnamese legal search.
    def search_laws(params)
      payload = self.class.build_search_laws_payload(params)
      request("POST", "/search", query: {}, body: payload, retryable: true)
    end

    # 3. GET /article — Fetch exact clause/article by Canonical URI.
    def get_article(params)
      p = self.class.stringify_hash(params, "get_article")
      node_uri = self.class.require_non_empty_string(p, "node_uri", "get_article")
      query = { "node_uri" => node_uri }
      as_of_date = self.class.optional_trimmed_string(p["as_of_date"])
      query["as_of_date"] = as_of_date if as_of_date
      request("GET", "/article", query: query, body: nil, retryable: true)
    end

    # 4. GET /as-of — Reconstruct point-in-time consolidated document view.
    def get_law_as_of(params)
      p = self.class.stringify_hash(params, "get_law_as_of")
      doc_uri = self.class.require_non_empty_string(p, "doc_uri", "get_law_as_of")
      as_of_date = self.class.require_non_empty_string(p, "as_of_date", "get_law_as_of")
      query = {
        "doc_uri" => doc_uri,
        "as_of_date" => as_of_date,
      }
      locale = self.class.validate_locale(p["locale"])
      query["locale"] = locale if locale
      request("GET", "/as-of", query: query, body: nil, retryable: true)
    end

    # 5. POST /effectiveness — Deterministic point-in-time legal effectiveness check.
    def check_effectiveness(params)
      p = self.class.stringify_hash(params, "check_effectiveness")
      uri = self.class.require_non_empty_string(p, "doc_uri_or_node_uri", "check_effectiveness")
      as_of_date = self.class.require_non_empty_string(p, "as_of_date", "check_effectiveness")
      request(
        "POST",
        "/effectiveness",
        query: {},
        body: { "doc_uri_or_node_uri" => uri, "as_of_date" => as_of_date },
        retryable: true
      )
    end

    # 6. POST /compare — Structured clause-level diff between two legal dates.
    def compare_versions(params)
      p = self.class.stringify_hash(params, "compare_versions")
      node_uri = self.class.require_non_empty_string(p, "node_uri", "compare_versions")
      date_a = self.class.require_non_empty_string(p, "date_a", "compare_versions")
      date_b = self.class.require_non_empty_string(p, "date_b", "compare_versions")
      request(
        "POST",
        "/compare",
        query: {},
        body: { "node_uri" => node_uri, "date_a" => date_a, "date_b" => date_b },
        retryable: true
      )
    end

    # 7. POST /related — Recursive temporal knowledge graph traversal.
    def get_related_laws(params)
      p = self.class.stringify_hash(params, "get_related_laws")
      doc_uri = self.class.require_non_empty_string(p, "doc_uri", "get_related_laws")
      payload = { "doc_uri" => doc_uri }
      if p.key?("relation_types") && !p["relation_types"].nil?
        payload["relation_types"] = self.class.require_string_array(p["relation_types"], "relation_types", "get_related_laws")
      end
      if p.key?("depth") && !p["depth"].nil?
        depth = p["depth"]
        unless depth.is_a?(Integer) && depth >= 1
          raise ArgumentError, "doslaw: depth must be a positive integer"
        end
        payload["depth"] = depth
      end
      request("POST", "/related", query: {}, body: payload, retryable: true)
    end

    # 8. POST /recent-changes — List newly published, amended, repealed, or upcoming changes.
    def get_recent_changes(params)
      p = self.class.stringify_hash(params, "get_recent_changes")
      since_date = self.class.require_non_empty_string(p, "since_date", "get_recent_changes")
      payload = { "since_date" => since_date }
      if p.key?("domains") && !p["domains"].nil?
        payload["domains"] = self.class.require_string_array(p["domains"], "domains", "get_recent_changes")
      end
      impact_level = self.class.optional_trimmed_string(p["impact_level"])
      payload["impact_level"] = impact_level if impact_level
      request("POST", "/recent-changes", query: {}, body: payload, retryable: true)
    end

    # 9. POST /wiki/topics — Fetch derived Legal Wiki synthesis by slug or query.
    def get_wiki_topic(params)
      p = self.class.stringify_hash(params, "get_wiki_topic")
      slug_or_query = self.class.require_non_empty_string(p, "slug_or_query", "get_wiki_topic")
      payload = { "slug_or_query" => slug_or_query }
      if p.key?("include_stale") && (p["include_stale"] == true || p["include_stale"] == false)
        payload["include_stale"] = p["include_stale"]
      end
      request("POST", "/wiki/topics", query: {}, body: payload, retryable: true)
    end

    # 10. GET /wiki/topics/{slug} — Fetch derived Legal Wiki synthesis by exact slug.
    def get_wiki_topic_by_slug(slug, options = nil, include_stale: nil)
      clean_slug = slug.to_s.strip
      if clean_slug.empty? || clean_slug == "." || clean_slug == ".."
        raise ArgumentError, "DosLaw::Client#get_wiki_topic_by_slug requires a valid non-empty slug"
      end

      flag = include_stale
      if flag.nil? && !options.nil?
        if options == true || options == false
          flag = options
        elsif options.is_a?(Hash)
          opt = self.class.stringify_hash(options, "get_wiki_topic_by_slug")
          flag = opt["include_stale"] if opt["include_stale"] == true || opt["include_stale"] == false
        end
      end

      query = {}
      query["include_stale"] = flag ? "true" : "false" unless flag.nil?
      request("GET", "/wiki/topics/#{HttpTransport.percent_encode(clean_slug)}", query: query, body: nil, retryable: true)
    end

    # 11. POST /citations/verify — Anti-hallucination citation verification.
    def verify_citation(params)
      p = self.class.stringify_hash(params, "verify_citation")
      claim_text = self.class.require_non_empty_string(p, "claim_text", "verify_citation")
      cited_doc_number = self.class.require_non_empty_string(p, "cited_doc_number", "verify_citation")
      payload = {
        "claim_text" => claim_text,
        "cited_doc_number" => cited_doc_number,
      }
      cited_article = self.class.optional_trimmed_string(p["cited_article"])
      payload["cited_article"] = cited_article if cited_article
      as_of_date = self.class.optional_trimmed_string(p["as_of_date"])
      payload["as_of_date"] = as_of_date if as_of_date
      request("POST", "/citations/verify", query: {}, body: payload, retryable: true)
    end

    # 12. POST /compliance/obligations — Query human-approved statutory compliance rules.
    def check_obligations(params)
      p = self.class.stringify_hash(params, "check_obligations")
      self.class.reject_tenant_org_id!(p, "check_obligations")
      has_profile = p.key?("entity_profile") && !p["entity_profile"].nil?
      profile_id =
        if p.key?("entity_profile_id") && !p["entity_profile_id"].nil?
          self.class.require_uuid(p["entity_profile_id"], "entity_profile_id", "check_obligations")
        end
      if !has_profile && profile_id.nil?
        raise ArgumentError, "DosLaw::Client#check_obligations requires either entity_profile or entity_profile_id"
      end
      period_ym = self.class.require_non_empty_string(p, "period_ym", "check_obligations")

      payload = { "period_ym" => period_ym }
      if has_profile
        payload["entity_profile"] = self.class.validate_entity_profile(p["entity_profile"], "check_obligations")
      end
      payload["entity_profile_id"] = profile_id if profile_id
      request("POST", "/compliance/obligations", query: {}, body: payload, retryable: true)
    end

    # 13. POST /compliance/impact — Deterministic before-vs-after regulatory impact assessment.
    def assess_regulatory_impact(params)
      payload = self.class.build_assess_regulatory_impact_payload(params)
      request("POST", "/compliance/impact", query: {}, body: payload, retryable: true)
    end

    # 14. POST /watch/subscriptions — Create a Legal Watch subscription (non-retryable).
    def subscribe_changes(params)
      payload = self.class.build_subscribe_changes_payload(params)
      request("POST", "/watch/subscriptions", query: {}, body: payload, retryable: false)
    end

    # 15. GET /watch/subscriptions — List active Legal Watch subscriptions.
    def list_watch_subscriptions
      request("GET", "/watch/subscriptions", query: {}, body: nil, retryable: true)
    end

    # 16. DELETE /watch/subscriptions/{id} — Delete a Legal Watch subscription by UUID.
    def delete_watch_subscription(subscription_id)
      clean_id = self.class.require_uuid(subscription_id, "subscription_id", "delete_watch_subscription")
      request("DELETE", "/watch/subscriptions/#{HttpTransport.percent_encode(clean_id)}", query: {}, body: nil, retryable: true)
    end

    # 17. POST /feedback — Submit practitioner legal feedback (non-retryable).
    def submit_feedback(params)
      p = self.class.stringify_hash(params, "submit_feedback")
      self.class.reject_tenant_org_id!(p, "submit_feedback")
      category = self.class.require_non_empty_string(p, "category", "submit_feedback")
      summary = self.class.require_non_empty_string(p, "summary", "submit_feedback")
      payload = { "category" => category, "summary" => summary }
      %w[node_uri doc_number as_of_date official_reference_url practitioner_role].each do |opt_key|
        val = self.class.optional_trimmed_string(p[opt_key])
        payload[opt_key] = val if val
      end
      request("POST", "/feedback", query: {}, body: payload, retryable: false)
    end

    # 18. GET /annotations — List tenant-isolated legal bookmarks, notes, and watchlists.
    def list_annotations
      request("GET", "/annotations", query: {}, body: nil, retryable: true)
    end

    # 19. POST /annotations — Create a tenant-isolated annotation (non-retryable).
    def create_annotation(params)
      p = self.class.stringify_hash(params, "create_annotation")
      self.class.reject_tenant_org_id!(p, "create_annotation")
      kind = self.class.require_non_empty_string(p, "kind", "create_annotation")
      node_uri = self.class.require_non_empty_string(p, "node_uri", "create_annotation")
      title = self.class.require_non_empty_string(p, "title", "create_annotation")
      payload = { "kind" => kind, "node_uri" => node_uri, "title" => title }
      note_body = self.class.optional_trimmed_string(p["note_body"])
      payload["note_body"] = note_body if note_body
      request("POST", "/annotations", query: {}, body: payload, retryable: false)
    end

    # 20. DELETE /annotations/{id} — Delete a tenant-isolated annotation by UUID.
    def delete_annotation(annotation_id)
      clean_id = self.class.require_uuid(annotation_id, "annotation_id", "delete_annotation")
      request("DELETE", "/annotations/#{HttpTransport.percent_encode(clean_id)}", query: {}, body: nil, retryable: true)
    end

    # 21. GET /entitlements — Fetch authenticated caller's commercial tier & watchlist cap.
    def get_entitlements
      request("GET", "/entitlements", query: {}, body: nil, retryable: true)
    end

    # 22. POST /risk/lookup — Look up Vietnamese taxpayer status (MST/HKD) and public risk bulletins.
    # Strictly transmits `tax_code` in the JSON POST body (never in a GET query string).
    def check_business_risk(params)
      payload = self.class.build_check_business_risk_payload(params)
      request("POST", "/risk/lookup", query: {}, body: payload, retryable: true)
    end

    # 23. POST /risk/invoice-check — Evaluate point-in-time Vietnamese e-invoice vendor legal risk.
    def check_invoice_vendor_risk(params)
      payload = self.class.build_check_invoice_vendor_risk_payload(params)
      request("POST", "/risk/invoice-check", query: {}, body: payload, retryable: true)
    end

    # 24. GET /risk/watchlist — List watched Vietnamese taxpayer codes (MSTs) with pagination.
    def list_mst_watchlist(params = {})
      p = self.class.stringify_hash(params, "list_mst_watchlist")
      query = {}
      if p.key?("limit") && !p["limit"].nil?
        limit = p["limit"]
        unless limit.is_a?(Integer) && limit >= 1 && limit <= MAX_WATCHLIST_LIMIT
          raise ArgumentError, "doslaw: list_mst_watchlist limit must be an integer between 1 and #{MAX_WATCHLIST_LIMIT}"
        end
        query["limit"] = limit.to_s
      end
      if p.key?("offset") && !p["offset"].nil?
        offset = p["offset"]
        unless offset.is_a?(Integer) && offset >= 0 && offset <= MAX_WATCHLIST_OFFSET
          raise ArgumentError, "doslaw: list_mst_watchlist offset must be an integer between 0 and #{MAX_WATCHLIST_OFFSET}"
        end
        query["offset"] = offset.to_s
      end
      request("GET", "/risk/watchlist", query: query, body: nil, retryable: true)
    end

    # 25. POST /risk/watchlist — Add one or more Vietnamese tax codes to MST Watchlist (non-retryable).
    def add_mst_watchlist(params)
      p = self.class.stringify_hash(params, "add_mst_watchlist")
      self.class.reject_tenant_org_id!(p, "add_mst_watchlist")
      raw_items = p["items"]
      if !raw_items.is_a?(Array) || raw_items.empty? || raw_items.length > MAX_WATCHLIST_BATCH_ITEMS
        raise ArgumentError, "doslaw: add_mst_watchlist requires 1 to #{MAX_WATCHLIST_BATCH_ITEMS} items"
      end

      items = raw_items.each_with_index.map do |raw_item, idx|
        unless raw_item.is_a?(Hash)
          raise ArgumentError, "doslaw: add_mst_watchlist items[#{idx}] must be a Hash"
        end
        item = self.class.stringify_hash(raw_item, "add_mst_watchlist.items[#{idx}]")
        tax_code = self.class.require_tax_code(item, "tax_code", "add_mst_watchlist")
        entry = { "tax_code" => tax_code }
        if item.key?("label")
          if item["label"].nil?
            entry["label"] = nil
          elsif item["label"].is_a?(String)
            clean_label = item["label"].strip
            if clean_label.empty? || clean_label.length > MAX_WATCHLIST_LABEL_CHARS
              raise ArgumentError, "doslaw: add_mst_watchlist label must be 1 to #{MAX_WATCHLIST_LABEL_CHARS} characters"
            end
            entry["label"] = clean_label
          else
            raise ArgumentError, "doslaw: add_mst_watchlist label must be a string or nil"
          end
        end
        entry
      end

      payload = { "items" => items }
      if p.key?("subscription_id") && !p["subscription_id"].nil?
        payload["subscription_id"] = self.class.require_uuid(p["subscription_id"], "subscription_id", "add_mst_watchlist")
      end

      request("POST", "/risk/watchlist", query: {}, body: payload, retryable: false)
    end

    alias add_mst_watchlist_items add_mst_watchlist

    # 26. DELETE /risk/watchlist/{id} — Remove a single MST Watchlist item by UUID.
    def delete_mst_watchlist_item(item_id)
      clean_id = self.class.require_uuid(item_id, "item_id", "delete_mst_watchlist_item")
      request("DELETE", "/risk/watchlist/#{HttpTransport.percent_encode(clean_id)}", query: {}, body: nil, retryable: true)
    end

    # 27. POST /risk/corrections — Submit a right-of-correction request (non-retryable).
    def create_business_risk_correction(params)
      p = self.class.stringify_hash(params, "create_business_risk_correction")
      self.class.reject_tenant_org_id!(p, "create_business_risk_correction")
      tax_code = self.class.require_tax_code(p, "tax_code", "create_business_risk_correction")
      evidence_note = self.class.require_non_empty_string(p, "evidence_note", "create_business_risk_correction")
      if evidence_note.length > MAX_EVIDENCE_NOTE_CHARS
        raise ArgumentError, "doslaw: create_business_risk_correction evidence_note must be at most #{MAX_EVIDENCE_NOTE_CHARS} characters"
      end

      payload = {
        "tax_code" => tax_code,
        "evidence_note" => evidence_note,
      }

      if p.key?("target_record_id")
        payload["target_record_id"] =
          p["target_record_id"].nil? ? nil : self.class.require_uuid(p["target_record_id"], "target_record_id", "create_business_risk_correction")
      end

      if p.key?("reinstatement_notice_number")
        raw_notice = p["reinstatement_notice_number"]
        if raw_notice.nil?
          payload["reinstatement_notice_number"] = nil
        elsif raw_notice.is_a?(String)
          clean_notice = raw_notice.strip
          if clean_notice.empty? || clean_notice.length > MAX_REINSTATEMENT_NOTICE_CHARS
            raise ArgumentError, "doslaw: create_business_risk_correction reinstatement_notice_number must be 1 to #{MAX_REINSTATEMENT_NOTICE_CHARS} characters"
          end
          payload["reinstatement_notice_number"] = clean_notice
        else
          raise ArgumentError, "doslaw: create_business_risk_correction reinstatement_notice_number must be a string or nil"
        end
      end

      request("POST", "/risk/corrections", query: {}, body: payload, retryable: false)
    end

    # 28. GET /case-law — Search official Vietnam Supreme People's Court precedents (Án lệ TANDTC).
    def search_case_law_precedents(params = {})
      query = self.class.build_case_law_search_query(params)
      request("GET", "/case-law", query: query, body: nil, retryable: true)
    end

    # 29. GET /case-law/{slug} — Fetch full details of an official Supreme Court precedent.
    def get_case_law_precedent(slug)
      clean_slug = self.class.validate_case_law_slug(slug, "get_case_law_precedent")
      request("GET", "/case-law/#{HttpTransport.percent_encode(clean_slug)}", query: {}, body: nil, retryable: true)
    end

    # 30. GET /templates — Search official Vietnamese legal templates and administrative forms.
    def list_templates(params = {})
      query = self.class.build_templates_search_query(params)
      request("GET", "/templates", query: query, body: nil, retryable: true)
    end

    # 31. GET /templates/{id} — Fetch full details of an official or curated legal template.
    def get_template_by_id(id, options = nil, as_of_date: nil)
      clean_id = self.class.validate_template_id(id, "get_template_by_id")
      opt = options.nil? ? {} : self.class.stringify_hash(options, "get_template_by_id")
      date_val = as_of_date.nil? ? opt["as_of_date"] : as_of_date
      query = {}
      unless date_val.nil?
        query["as_of_date"] = self.class.require_iso_date({ "as_of_date" => date_val }, "as_of_date", "get_template_by_id")
      end
      request("GET", "/templates/#{HttpTransport.percent_encode(clean_id)}", query: query, body: nil, retryable: true)
    end

    alias get_template get_template_by_id

    # 32. GET /templates/{id}/docx — Download a curated contract template as a raw OOXML `.docx` binary.
    def download_template_docx(id)
      clean_id = self.class.validate_curated_template_id(id, "download_template_docx")
      resp = request_binary(
        "GET",
        "/templates/#{HttpTransport.percent_encode(clean_id)}/docx",
        query: {},
        accept: DOCX_ACCEPT_HEADER,
        retryable: true
      )
      resp_headers = resp[:headers]
      content_disposition = resp_headers["content-disposition"].to_s
      request_id = resp_headers["x-request-id"]
      request_id = nil if request_id.nil? || request_id.empty?

      {
        "data" => resp[:body],
        "content_type" => resp_headers["content-type"].to_s,
        "content_disposition" => content_disposition,
        "filename" => self.class.parse_content_disposition_filename(content_disposition),
        "request_id" => request_id,
      }
    end

    # 33. GET /hs-codes — Search Vietnam HS nomenclature codes (2/4/6/8-digit).
    def search_hs_codes(params = {})
      query = self.class.build_hs_code_search_query(params)
      request("GET", "/hs-codes", query: query, body: nil, retryable: true)
    end

    # 34. GET /hs-codes/{code} — Fetch full HS code hierarchy and point-in-time tariff rates.
    def get_hs_code_detail(code, options = nil, regime: nil, as_of: nil)
      clean_code = self.class.require_normalized_hs_code(code, "get_hs_code_detail")
      opt = options.nil? ? {} : self.class.stringify_hash(options, "get_hs_code_detail")
      reg_val = regime.nil? ? opt["regime"] : regime
      as_of_val = as_of.nil? ? opt["as_of"] : as_of

      query = {}
      query["regime"] = self.class.validate_hs_tariff_regime(reg_val, "get_hs_code_detail") unless reg_val.nil?
      unless as_of_val.nil?
        query["as_of"] = self.class.require_iso_date({ "as_of" => as_of_val }, "as_of", "get_hs_code_detail")
      end
      request("GET", "/hs-codes/#{clean_code}", query: query, body: nil, retryable: true)
    end

    # 35. POST /hs-codes/calculate — Deterministic Vietnam import duty, SCT, VAT, and landed cost estimator.
    def calculate_hs_tariff(params)
      payload = self.class.build_hs_tariff_calculate_payload(params)
      request("POST", "/hs-codes/calculate", query: {}, body: payload, retryable: true)
    end

    # 36. GET /procedures — Search official Vietnam DVCQG administrative procedures (TTHC).
    def search_procedures(params = {})
      query = self.class.build_procedure_search_query(params)
      request("GET", "/procedures", query: query, body: nil, retryable: true)
    end

    # 37. GET /procedures/{codeOrSlug} — Fetch full details of an official DVCQG administrative procedure.
    def get_procedure(code_or_slug, options = nil, as_of_date: nil)
      clean_code = self.class.validate_procedure_code_or_slug(code_or_slug, "get_procedure")
      opt = options.nil? ? {} : self.class.stringify_hash(options, "get_procedure")
      date_val = as_of_date.nil? ? opt["as_of_date"] : as_of_date

      query = {}
      unless date_val.nil?
        query["as_of_date"] = self.class.require_iso_date({ "as_of_date" => date_val }, "as_of_date", "get_procedure")
      end
      request("GET", "/procedures/#{clean_code}", query: query, body: nil, retryable: true)
    end

    # 38. GET /openapi.json — Fetch the live OpenAPI 3.1 specification document.
    def get_openapi_spec
      request("GET", "/openapi.json", query: {}, body: nil, retryable: true)
    end

    # =========================================================================
    # Shared Payload Builders & Validators (reused by McpClient)
    # =========================================================================

    class << self
      def stringify_hash(raw, method_name)
        raise ArgumentError, "doslaw: #{method_name} expects a Hash" unless raw.is_a?(Hash)

        raw.each_with_object({}) { |(k, v), out| out[k.to_s] = v }
      end

      def reject_tenant_org_id!(params, method_name)
        return unless params.is_a?(Hash) && params.key?("tenant_org_id")

        raise ArgumentError, "doslaw: #{method_name} rejects tenant_org_id (tenant is strictly server-bound)"
      end

      def validate_locale(locale)
        cleaned = optional_trimmed_string(locale)
        return nil if cleaned.nil?

        unless Constants::LEGAL_LOCALES.include?(cleaned)
          raise ArgumentError, "doslaw: invalid locale #{cleaned} (must be vi or en)"
        end
        cleaned
      end

      def build_search_laws_payload(params)
        p = stringify_hash(params, "search_laws")
        reject_tenant_org_id!(p, "search_laws")
        query = p["query"]
        if !query.is_a?(String) || query.strip.empty?
          raise ArgumentError, "doslaw: search_laws requires a non-empty query"
        end

        scope, province = validate_jurisdiction_filter(p["scope"], p["province"])
        doc_type, status, issuer, year, search_in = validate_advanced_filters(
          p["doc_type"], p["status"], p["issuer"], p["year"], p["search_in"]
        )

        limit = p["limit"]
        unless limit.nil?
          unless limit.is_a?(Integer) && limit >= 1
            raise ArgumentError, "doslaw: limit must be a positive integer"
          end
        end

        payload = { "query" => query }
        if p.key?("domains") && !p["domains"].nil?
          payload["domains"] = require_string_array(p["domains"], "domains", "search_laws")
        end
        as_of_date = optional_trimmed_string(p["as_of_date"])
        payload["as_of_date"] = as_of_date if as_of_date

        min_tier = optional_trimmed_string(p["min_tier"])
        if min_tier
          unless Constants::QUALITY_TIERS.include?(min_tier)
            raise ArgumentError, "doslaw: invalid min_tier #{min_tier}"
          end
          payload["min_tier"] = min_tier
        end

        payload["limit"] = limit unless limit.nil?
        payload["scope"] = scope if scope
        payload["province"] = province if province
        payload["doc_type"] = doc_type if doc_type
        payload["status"] = status if status
        payload["issuer"] = issuer if issuer
        payload["year"] = year unless year.nil?
        payload["search_in"] = search_in if search_in

        payload
      end

      def build_browse_catalog_query(params = {})
        p = stringify_hash(params, "browse_catalog")
        scope, province = validate_jurisdiction_filter(p["scope"], p["province"])
        doc_type, status, issuer, year, = validate_advanced_filters(
          p["doc_type"], p["status"], p["issuer"], p["year"], nil
        )

        sort = optional_trimmed_string(p["sort"])
        if sort && !Constants::BROWSE_CATALOG_SORTS.include?(sort)
          raise ArgumentError, "doslaw: invalid sort #{sort}"
        end

        page = p["page"]
        if !page.nil? && (!page.is_a?(Integer) || page < 1)
          raise ArgumentError, "doslaw: page must be a positive integer"
        end
        limit = p["limit"]
        if !limit.nil? && (!limit.is_a?(Integer) || limit < 1)
          raise ArgumentError, "doslaw: limit must be a positive integer"
        end

        search_q = nil
        if p.key?("q") && !p["q"].nil?
          unless p["q"].is_a?(String)
            raise ArgumentError, "doslaw: catalog query q must be a string or nil"
          end
          trimmed_q = p["q"].strip
          unless trimmed_q.empty?
            if trimmed_q.length > Constants::CATALOG_QUERY_MAX_LENGTH
              raise ArgumentError, "doslaw: catalog query q must be at most #{Constants::CATALOG_QUERY_MAX_LENGTH} characters"
            end
            search_q = trimmed_q
          end
        end

        q = {}
        q["q"] = search_q if search_q
        domain = optional_trimmed_string(p["domain"])
        q["domain"] = domain if domain
        q["doc_type"] = doc_type if doc_type
        as_of_date = optional_trimmed_string(p["as_of_date"])
        q["as_of_date"] = as_of_date if as_of_date
        q["status"] = status if status
        q["issuer"] = issuer if issuer
        q["year"] = year.to_s unless year.nil?
        q["sort"] = sort if sort
        q["page"] = page.to_s unless page.nil?
        q["limit"] = limit.to_s unless limit.nil?
        q["scope"] = scope if scope
        q["province"] = province if province
        q
      end

      def validate_case_law_slug(slug, method_name = "get_case_law_precedent")
        unless slug.is_a?(String) && Uri.valid_case_law_slug?(slug)
          raise ArgumentError, "doslaw: #{method_name} requires a valid lowercase kebab-case slug (1..160 ASCII chars)"
        end
        slug.strip
      end

      def build_case_law_search_payload(input = {})
        p = stringify_hash(input, "search_case_law_precedents")
        payload = {}

        if p.key?("q") && !p["q"].nil?
          raise ArgumentError, "doslaw: case-law search q must be a string" unless p["q"].is_a?(String)
          q = p["q"].strip
          if q.empty? || q.length > 300
            raise ArgumentError, "doslaw: case-law search q must be between 1 and 300 characters"
          end
          payload["q"] = q
        end

        if p.key?("domain") && !p["domain"].nil?
          raise ArgumentError, "doslaw: case-law search domain must be a string" unless p["domain"].is_a?(String)
          domain = p["domain"].strip
          unless Constants::CASE_LAW_DOMAINS.include?(domain)
            raise ArgumentError, "doslaw: invalid case-law domain #{domain}"
          end
          payload["domain"] = domain
        end

        if p.key?("status") && !p["status"].nil?
          raise ArgumentError, "doslaw: case-law search status must be a string" unless p["status"].is_a?(String)
          status = p["status"].strip
          unless Constants::CASE_LAW_STATUSES.include?(status)
            raise ArgumentError, "doslaw: invalid case-law status #{status}"
          end
          payload["status"] = status
        end

        if p.key?("year") && !p["year"].nil?
          unless p["year"].is_a?(Integer) && p["year"] >= 2000 && p["year"] <= 2100
            raise ArgumentError, "doslaw: case-law search year must be an integer between 2000 and 2100"
          end
          payload["year"] = p["year"]
        end

        if p.key?("doc_uri") && !p["doc_uri"].nil?
          raise ArgumentError, "doslaw: case-law search doc_uri must be a string" unless p["doc_uri"].is_a?(String)
          doc_uri = p["doc_uri"].strip
          unless Uri.valid_document_uri?(doc_uri)
            raise ArgumentError, "doslaw: case-law search doc_uri must be a valid canonical document URI"
          end
          payload["doc_uri"] = doc_uri
        end

        if p.key?("page") && !p["page"].nil?
          unless p["page"].is_a?(Integer) && p["page"] >= 1 && p["page"] <= 200
            raise ArgumentError, "doslaw: case-law search page must be an integer between 1 and 200"
          end
          payload["page"] = p["page"]
        end

        if p.key?("limit") && !p["limit"].nil?
          unless p["limit"].is_a?(Integer) && p["limit"] >= 1 && p["limit"] <= 50
            raise ArgumentError, "doslaw: case-law search limit must be an integer between 1 and 50"
          end
          payload["limit"] = p["limit"]
        end

        payload
      end

      def build_case_law_search_query(input = {})
        build_case_law_search_payload(input).transform_values(&:to_s)
      end

      def validate_template_id(id, method_name = "get_template_by_id")
        unless id.is_a?(String) && Uri.valid_template_id?(id)
          raise ArgumentError, "doslaw: #{method_name} requires a valid template id (proc:..., app:..., or curated:...)"
        end
        id.strip
      end

      def validate_curated_template_id(id, method_name = "download_template_docx")
        unless id.is_a?(String) && Uri.valid_curated_template_id?(id)
          raise ArgumentError, "doslaw: #{method_name} requires a valid curated template id (curated:<slug>, 9..128 chars)"
        end
        id.strip
      end

      def build_templates_search_payload(input = {})
        p = stringify_hash(input, "list_templates")
        payload = {}

        if p.key?("q") && !p["q"].nil?
          raise ArgumentError, "doslaw: templates search q must be a string" unless p["q"].is_a?(String)
          q = p["q"].strip
          if q.empty? || q.length > 200
            raise ArgumentError, "doslaw: templates search q must be between 1 and 200 characters"
          end
          payload["q"] = q
        end

        if p.key?("domain") && !p["domain"].nil?
          raise ArgumentError, "doslaw: templates search domain must be a string" unless p["domain"].is_a?(String)
          domain = p["domain"].strip
          if domain.empty? || domain.length > 160
            raise ArgumentError, "doslaw: templates search domain must be between 1 and 160 characters"
          end
          payload["domain"] = domain
        end

        if p.key?("source_type") && !p["source_type"].nil?
          raise ArgumentError, "doslaw: templates search source_type must be a string" unless p["source_type"].is_a?(String)
          source_type = p["source_type"].strip
          unless Constants::TEMPLATE_SOURCE_FILTERS.include?(source_type)
            raise ArgumentError, "doslaw: invalid template source_type #{source_type}"
          end
          payload["source_type"] = source_type
        end

        if p.key?("status") && !p["status"].nil?
          raise ArgumentError, "doslaw: templates search status must be a string" unless p["status"].is_a?(String)
          status = p["status"].strip
          unless Constants::TEMPLATE_STATUS_FILTERS.include?(status)
            raise ArgumentError, "doslaw: invalid template status #{status}"
          end
          payload["status"] = status
        end

        if p.key?("as_of_date") && !p["as_of_date"].nil?
          payload["as_of_date"] = require_iso_date(p, "as_of_date", "list_templates")
        end

        if p.key?("page") && !p["page"].nil?
          unless p["page"].is_a?(Integer) && p["page"] >= 1 && p["page"] <= 1000
            raise ArgumentError, "doslaw: templates search page must be an integer between 1 and 1000"
          end
          payload["page"] = p["page"]
        end

        if p.key?("limit") && !p["limit"].nil?
          unless p["limit"].is_a?(Integer) && p["limit"] >= 1 && p["limit"] <= 100
            raise ArgumentError, "doslaw: templates search limit must be an integer between 1 and 100"
          end
          payload["limit"] = p["limit"]
        end

        payload
      end

      def build_templates_search_query(input = {})
        build_templates_search_payload(input).transform_values(&:to_s)
      end

      def build_get_template_payload(input)
        p = stringify_hash(input, "get_template")
        clean_id = validate_template_id(p["id"], "MCP get_template")
        payload = { "id" => clean_id }
        if p.key?("as_of_date") && !p["as_of_date"].nil?
          payload["as_of_date"] = require_iso_date(p, "as_of_date", "MCP get_template")
        end
        payload
      end

      def require_normalized_hs_code(raw, method_name)
        raise ArgumentError, "doslaw: #{method_name} requires a string HS code" unless raw.is_a?(String)
        normalized = Uri.normalize_hs_code_input(raw)
        if normalized.nil?
          raise ArgumentError, "doslaw: #{method_name} invalid HS code (must normalize to 2, 4, 6, or 8 ASCII digits)"
        end
        normalized
      end

      def validate_hs_tariff_regime(raw, method_name)
        raise ArgumentError, "doslaw: #{method_name} regime must be a string" unless raw.is_a?(String)
        clean = raw.strip
        unless Constants::HS_TARIFF_REGIMES.include?(clean)
          raise ArgumentError, "doslaw: #{method_name} invalid HS tariff regime #{clean}"
        end
        clean
      end

      def validate_hs_tariff_currency(raw, method_name)
        raise ArgumentError, "doslaw: #{method_name} currency must be a string" unless raw.is_a?(String)
        clean = raw.strip
        unless Constants::HS_TARIFF_CURRENCIES.include?(clean)
          raise ArgumentError, "doslaw: #{method_name} invalid HS tariff currency #{clean} (must be VND or USD)"
        end
        clean
      end

      def build_hs_code_search_payload(input = {})
        p = stringify_hash(input, "search_hs_codes")
        payload = {}

        if p.key?("q") && !p["q"].nil?
          raise ArgumentError, "doslaw: HS code search q must be a string" unless p["q"].is_a?(String)
          q = p["q"].strip
          if q.empty? || q.length > 200
            raise ArgumentError, "doslaw: HS code search q must be between 1 and 200 characters"
          end
          payload["q"] = q
        end

        if p.key?("chapter") && !p["chapter"].nil?
          raise ArgumentError, "doslaw: HS code search chapter must be a string" unless p["chapter"].is_a?(String)
          chapter = p["chapter"].strip
          unless Uri.valid_hs_chapter?(chapter)
            raise ArgumentError, "doslaw: HS code search chapter must be a 2-digit ASCII string"
          end
          payload["chapter"] = chapter
        end

        if p.key?("level") && !p["level"].nil?
          unless p["level"].is_a?(Integer) && Constants::HS_CODE_LEVELS.include?(p["level"])
            raise ArgumentError, "doslaw: HS code search level must be 2, 4, 6, or 8"
          end
          payload["level"] = p["level"]
        end

        if p.key?("regime") && !p["regime"].nil?
          payload["regime"] = validate_hs_tariff_regime(p["regime"], "search_hs_codes")
        end

        if p.key?("as_of") && !p["as_of"].nil?
          payload["as_of"] = require_iso_date(p, "as_of", "search_hs_codes")
        end

        if p.key?("page") && !p["page"].nil?
          unless p["page"].is_a?(Integer) && p["page"] >= 1 && p["page"] <= 200
            raise ArgumentError, "doslaw: HS code search page must be an integer between 1 and 200"
          end
          payload["page"] = p["page"]
        end

        if p.key?("limit") && !p["limit"].nil?
          unless p["limit"].is_a?(Integer) && p["limit"] >= 1 && p["limit"] <= 50
            raise ArgumentError, "doslaw: HS code search limit must be an integer between 1 and 50"
          end
          payload["limit"] = p["limit"]
        end

        payload
      end

      def build_hs_code_search_query(input = {})
        build_hs_code_search_payload(input).transform_values(&:to_s)
      end

      def build_hs_tariff_calculate_payload(params)
        p = stringify_hash(params, "calculate_hs_tariff")
        clean_code = require_normalized_hs_code(p["hs_code"], "calculate_hs_tariff")

        cif = normalize_json_number(p["cif_value"], "calculate_hs_tariff cif_value", min: 0, max: 1e15, strict_positive: true)

        currency = "VND"
        if p.key?("currency") && !p["currency"].nil?
          currency = validate_hs_tariff_currency(p["currency"], "calculate_hs_tariff")
        end

        exchange_rate = nil
        if p.key?("exchange_rate_vnd") && !p["exchange_rate_vnd"].nil?
          exchange_rate = normalize_json_number(p["exchange_rate_vnd"], "calculate_hs_tariff exchange_rate_vnd", min: 0, max: 1e9, strict_positive: true)
        end
        if currency == "USD" && exchange_rate.nil?
          raise ArgumentError, "doslaw: calculate_hs_tariff exchange_rate_vnd is required when currency is USD"
        end

        regime = "MFN"
        if p.key?("regime") && !p["regime"].nil?
          regime = validate_hs_tariff_regime(p["regime"], "calculate_hs_tariff")
        end

        payload = {
          "hs_code" => clean_code,
          "cif_value" => cif,
          "currency" => currency,
          "regime" => regime,
        }
        payload["exchange_rate_vnd"] = exchange_rate unless exchange_rate.nil?

        if p.key?("vat_rate_pct") && !p["vat_rate_pct"].nil?
          payload["vat_rate_pct"] = normalize_json_number(p["vat_rate_pct"], "calculate_hs_tariff vat_rate_pct", min: 0, max: 100)
        end

        if p.key?("sct_rate_pct") && !p["sct_rate_pct"].nil?
          payload["sct_rate_pct"] = normalize_json_number(p["sct_rate_pct"], "calculate_hs_tariff sct_rate_pct", min: 0, max: 500)
        end

        if p.key?("as_of") && !p["as_of"].nil?
          payload["as_of"] = require_iso_date(p, "as_of", "calculate_hs_tariff")
        end

        payload
      end

      def build_mcp_hs_code_search_payload(input)
        p = stringify_hash(input, "MCP search_hs_codes")
        reject_tenant_org_id!(p, "MCP search_hs_codes")

        raw_query = p["query"]
        unless raw_query.is_a?(String)
          raise ArgumentError, "doslaw: MCP search_hs_codes requires a non-empty string query"
        end
        query = raw_query.strip
        if query.empty? || query.length > 200
          raise ArgumentError, "doslaw: MCP search_hs_codes query must be between 1 and 200 characters"
        end

        allowed_keys = %w[query chapter level regime as_of limit]
        unknown = p.keys - allowed_keys
        unless unknown.empty?
          raise ArgumentError, "doslaw: MCP search_hs_codes unexpected parameter(s): #{unknown.join(", ")}"
        end

        payload = { "query" => query }

        if p.key?("chapter") && !p["chapter"].nil?
          raise ArgumentError, "doslaw: MCP search_hs_codes chapter must be a string" unless p["chapter"].is_a?(String)
          chapter = p["chapter"].strip
          unless Uri.valid_hs_chapter?(chapter)
            raise ArgumentError, "doslaw: MCP search_hs_codes chapter must be a 2-digit ASCII string"
          end
          payload["chapter"] = chapter
        end

        if p.key?("level") && !p["level"].nil?
          unless p["level"].is_a?(Integer) && Constants::HS_CODE_LEVELS.include?(p["level"])
            raise ArgumentError, "doslaw: MCP search_hs_codes level must be 2, 4, 6, or 8"
          end
          payload["level"] = p["level"]
        end

        if p.key?("regime") && !p["regime"].nil?
          payload["regime"] = validate_hs_tariff_regime(p["regime"], "MCP search_hs_codes")
        end

        if p.key?("as_of") && !p["as_of"].nil?
          payload["as_of"] = require_iso_date(p, "as_of", "MCP search_hs_codes")
        end

        if p.key?("limit") && !p["limit"].nil?
          unless p["limit"].is_a?(Integer) && p["limit"] >= 1 && p["limit"] <= 50
            raise ArgumentError, "doslaw: MCP search_hs_codes limit must be an integer between 1 and 50"
          end
          payload["limit"] = p["limit"]
        end

        payload
      end

      def build_get_hs_tariff_payload(input)
        p = stringify_hash(input, "MCP get_hs_tariff")
        reject_tenant_org_id!(p, "MCP get_hs_tariff")

        calc_keys = %w[cif_value currency exchange_rate_vnd vat_rate_pct sct_rate_pct] & p.keys
        unless calc_keys.empty?
          raise ArgumentError,
                "doslaw: MCP get_hs_tariff does not accept calculation field(s) #{calc_keys.join(", ")}; use REST Client#calculate_hs_tariff instead"
        end

        allowed_keys = %w[hs_code regime as_of]
        unknown = p.keys - allowed_keys
        unless unknown.empty?
          raise ArgumentError, "doslaw: MCP get_hs_tariff unexpected parameter(s): #{unknown.join(", ")}"
        end

        clean_code = require_normalized_hs_code(p["hs_code"], "MCP get_hs_tariff")
        payload = { "hs_code" => clean_code }

        payload["regime"] = validate_hs_tariff_regime(p["regime"], "MCP get_hs_tariff") if p.key?("regime") && !p["regime"].nil?
        payload["as_of"] = require_iso_date(p, "as_of", "MCP get_hs_tariff") if p.key?("as_of") && !p["as_of"].nil?

        payload
      end

      def validate_procedure_code_or_slug(raw, method_name = "get_procedure")
        unless raw.is_a?(String) && Uri.valid_procedure_code_or_slug?(raw)
          raise ArgumentError,
                "doslaw: #{method_name} requires a valid procedure_code or slug (1..200 ASCII chars, no \"..\")"
        end
        raw.strip
      end

      def build_procedure_search_payload(input = {})
        p = stringify_hash(input, "search_procedures")
        payload = {}

        if p.key?("q") && !p["q"].nil?
          raise ArgumentError, "doslaw: procedures search q must be a string" unless p["q"].is_a?(String)
          q = p["q"].strip
          if q.empty? || q.length > 200
            raise ArgumentError, "doslaw: procedures search q must be between 1 and 200 characters"
          end
          payload["q"] = q
        end

        if p.key?("level") && !p["level"].nil?
          raise ArgumentError, "doslaw: procedures search level must be a string" unless p["level"].is_a?(String)
          level = p["level"].strip
          unless Constants::PROCEDURE_LEVELS.include?(level)
            raise ArgumentError, "doslaw: invalid procedure level #{level} (must be ministry, province, or ward)"
          end
          payload["level"] = level
        end

        if p.key?("agency_code") && !p["agency_code"].nil?
          raise ArgumentError, "doslaw: procedures search agency_code must be a string" unless p["agency_code"].is_a?(String)
          agency_code = p["agency_code"].strip
          if agency_code.empty? || agency_code.length > 64
            raise ArgumentError, "doslaw: procedures search agency_code must be between 1 and 64 characters"
          end
          payload["agency_code"] = agency_code
        end

        if p.key?("category") && !p["category"].nil?
          raise ArgumentError, "doslaw: procedures search category must be a string" unless p["category"].is_a?(String)
          category = p["category"].strip
          if category.empty? || category.length > 200
            raise ArgumentError, "doslaw: procedures search category must be between 1 and 200 characters"
          end
          payload["category"] = category
        end

        if p.key?("full_process") && !p["full_process"].nil?
          unless p["full_process"] == true || p["full_process"] == false
            raise ArgumentError, "doslaw: procedures search full_process must be a boolean"
          end
          payload["full_process"] = p["full_process"]
        end

        if p.key?("page") && !p["page"].nil?
          unless p["page"].is_a?(Integer) && p["page"] >= 1 && p["page"] <= 1000
            raise ArgumentError, "doslaw: procedures search page must be an integer between 1 and 1000"
          end
          payload["page"] = p["page"]
        end

        if p.key?("page_size") && !p["page_size"].nil?
          unless p["page_size"].is_a?(Integer) && p["page_size"] >= 1 && p["page_size"] <= 50
            raise ArgumentError, "doslaw: procedures search page_size must be an integer between 1 and 50"
          end
          payload["page_size"] = p["page_size"]
        end

        payload
      end

      def build_procedure_search_query(input = {})
        build_procedure_search_payload(input).transform_values do |v|
          (v == true || v == false) ? (v ? "true" : "false") : v.to_s
        end
      end

      def build_get_procedure_payload(input)
        p = stringify_hash(input, "MCP get_procedure")
        clean_code = validate_procedure_code_or_slug(p["code_or_slug"], "MCP get_procedure")
        payload = { "code_or_slug" => clean_code }
        if p.key?("as_of_date") && !p["as_of_date"].nil?
          payload["as_of_date"] = require_iso_date(p, "as_of_date", "MCP get_procedure")
        end
        payload
      end

      def build_subscribe_changes_payload(params)
        p = stringify_hash(params, "subscribe_changes")
        reject_tenant_org_id!(p, "subscribe_changes")

        subscription_scope = optional_trimmed_string(p["subscription_scope"])
        if subscription_scope && !Constants::WATCH_SUBSCRIPTION_SCOPES.include?(subscription_scope)
          raise ArgumentError,
                "doslaw: invalid subscription_scope #{subscription_scope} (must be legal, business_risk_mst, or both)"
        end

        delivery_mode = optional_trimmed_string(p["delivery_mode"])
        if delivery_mode && !Constants::WATCH_DELIVERY_MODES.include?(delivery_mode)
          raise ArgumentError, "doslaw: invalid delivery_mode #{delivery_mode} (must be in_app_only or webhook)"
        end

        has_domains_key = p.key?("domains") && !p["domains"].nil?
        domains = []
        if has_domains_key
          raise ArgumentError, "doslaw: subscribe_changes domains must be an Array" unless p["domains"].is_a?(Array)
          p["domains"].each do |d|
            if !d.is_a?(String) || d.strip.empty?
              raise ArgumentError, "doslaw: subscribe_changes domains must contain only non-empty strings"
            end
            domains << d.strip
          end
        end

        has_doc_uris_key = p.key?("doc_uris") && !p["doc_uris"].nil?
        doc_uris = []
        if has_doc_uris_key
          raise ArgumentError, "doslaw: subscribe_changes doc_uris must be an Array" unless p["doc_uris"].is_a?(Array)
          p["doc_uris"].each do |u|
            if !u.is_a?(String) || u.strip.empty?
              raise ArgumentError, "doslaw: subscribe_changes doc_uris must contain only non-empty strings"
            end
            doc_uris << u.strip
          end
        end

        if subscription_scope != "business_risk_mst" && domains.empty? && doc_uris.empty?
          raise ArgumentError,
                "doslaw: subscribe_changes requires at least one domain or doc_uri (unless subscription_scope is business_risk_mst)"
        end

        payload = {}
        payload["domains"] = domains if has_domains_key
        payload["doc_uris"] = doc_uris if has_doc_uris_key

        if p.key?("webhook_url")
          raw_url = p["webhook_url"]
          if raw_url.nil?
            if delivery_mode == "webhook"
              raise ArgumentError, "doslaw: subscribe_changes requires an https:// webhook_url when delivery_mode is webhook"
            end
            payload["webhook_url"] = nil
          elsif raw_url.is_a?(String)
            if delivery_mode == "in_app_only"
              raise ArgumentError, "doslaw: subscribe_changes webhook_url must be omitted or nil when delivery_mode is in_app_only"
            end
            payload["webhook_url"] = HttpTransport.validate_webhook_url(raw_url)
          else
            raise ArgumentError, "doslaw: subscribe_changes webhook_url must be an https:// string or nil"
          end
        elsif delivery_mode == "webhook"
          raise ArgumentError, "doslaw: subscribe_changes requires an https:// webhook_url when delivery_mode is webhook"
        end

        if p.key?("entity_profile_id") && !p["entity_profile_id"].nil?
          payload["entity_profile_id"] = require_uuid(p["entity_profile_id"], "entity_profile_id", "subscribe_changes")
        end
        payload["subscription_scope"] = subscription_scope if subscription_scope
        payload["delivery_mode"] = delivery_mode if delivery_mode

        payload
      end

      def build_check_business_risk_payload(params)
        p = stringify_hash(params, "check_business_risk")
        reject_tenant_org_id!(p, "check_business_risk")
        tax_code = require_tax_code(p, "tax_code", "check_business_risk")
        payload = { "tax_code" => tax_code }

        %w[include_industries include_fuzzy_matches force_refresh].each do |bool_key|
          next unless p.key?(bool_key) && !p[bool_key].nil?

          unless p[bool_key] == true || p[bool_key] == false
            raise ArgumentError, "doslaw: check_business_risk #{bool_key} must be a boolean"
          end
          payload[bool_key] = p[bool_key]
        end

        payload
      end

      def build_check_invoice_vendor_risk_payload(params)
        p = stringify_hash(params, "check_invoice_vendor_risk")
        reject_tenant_org_id!(p, "check_invoice_vendor_risk")
        tax_code = require_tax_code(p, "tax_code", "check_invoice_vendor_risk")
        invoice_date = require_iso_date(p, "invoice_date", "check_invoice_vendor_risk")

        payload = {
          "tax_code" => tax_code,
          "invoice_date" => invoice_date,
        }

        %w[invoice_amount_vnd same_day_total_vnd].each do |num_key|
          next unless p.key?(num_key) && !p[num_key].nil?

          payload[num_key] = normalize_json_number(p[num_key], "check_invoice_vendor_risk #{num_key}", min: 0)
        end

        invoice_type = optional_trimmed_string(p["invoice_type"])
        if invoice_type
          unless Constants::INVOICE_TYPES.include?(invoice_type)
            raise ArgumentError,
                  "doslaw: invalid invoice_type #{invoice_type} (must be vat_einvoice, sales_einvoice, or pos_cash_register)"
          end
          payload["invoice_type"] = invoice_type
        end

        payload
      end

      def build_assess_regulatory_impact_payload(params)
        p = stringify_hash(params, "assess_regulatory_impact")
        reject_tenant_org_id!(p, "assess_regulatory_impact")

        node_uri = optional_trimmed_string(p["node_uri"])
        doc_uri = optional_trimmed_string(p["doc_uri"])
        if node_uri.nil? && doc_uri.nil?
          raise ArgumentError, "doslaw: assess_regulatory_impact requires either node_uri or doc_uri"
        end
        if node_uri && !Uri.valid_canonical_uri?(node_uri)
          raise ArgumentError, "doslaw: assess_regulatory_impact requires node_uri to be a valid canonical legal URI"
        end
        if doc_uri && !Uri.valid_document_uri?(doc_uri)
          raise ArgumentError, "doslaw: assess_regulatory_impact requires doc_uri to be a valid canonical document URI"
        end

        date_a = require_iso_date(p, "date_a", "assess_regulatory_impact")
        date_b = require_iso_date(p, "date_b", "assess_regulatory_impact")
        if date_a > date_b
          raise ArgumentError, "doslaw: assess_regulatory_impact requires date_a <= date_b"
        end

        entity_profile =
          if p.key?("entity_profile") && !p["entity_profile"].nil?
            validate_entity_profile(p["entity_profile"], "assess_regulatory_impact")
          end
        entity_profile_id =
          if p.key?("entity_profile_id") && !p["entity_profile_id"].nil?
            require_uuid(p["entity_profile_id"], "entity_profile_id", "assess_regulatory_impact")
          end
        project_id =
          if p.key?("project_id") && !p["project_id"].nil?
            require_uuid(p["project_id"], "project_id", "assess_regulatory_impact")
          end

        if entity_profile.nil? && entity_profile_id.nil? && project_id.nil?
          raise ArgumentError, "doslaw: assess_regulatory_impact requires entity_profile, entity_profile_id, or project_id"
        end

        payload = { "date_a" => date_a, "date_b" => date_b }
        payload["node_uri"] = node_uri if node_uri
        payload["doc_uri"] = doc_uri if doc_uri
        payload["entity_profile"] = entity_profile if entity_profile
        payload["entity_profile_id"] = entity_profile_id if entity_profile_id
        payload["project_id"] = project_id if project_id

        if p.key?("domains") && !p["domains"].nil?
          unless p["domains"].is_a?(Array)
            raise ArgumentError, "doslaw: assess_regulatory_impact domains must be an Array of non-empty strings"
          end
          if p["domains"].length > MAX_IMPACT_DOMAINS
            raise ArgumentError, "doslaw: assess_regulatory_impact domains must contain at most #{MAX_IMPACT_DOMAINS} items"
          end
          payload["domains"] = p["domains"].map do |d|
            if !d.is_a?(String) || d.strip.empty?
              raise ArgumentError, "doslaw: assess_regulatory_impact domains must contain only non-empty strings"
            end
            d.strip
          end
        end

        payload
      end

      def validate_entity_profile(raw_profile, method_name)
        unless raw_profile.is_a?(Hash) && !raw_profile.empty?
          raise ArgumentError, "doslaw: #{method_name} entity_profile must be a non-empty Hash"
        end
        p = stringify_hash(raw_profile, "#{method_name}.entity_profile")
        reject_tenant_org_id!(p, "#{method_name} entity_profile")

        entity_type = optional_trimmed_string(p["entity_type"])
        unless entity_type && Constants::ENTITY_TYPES.include?(entity_type)
          raise ArgumentError, "doslaw: #{method_name} entity_profile requires a valid entity_type"
        end

        normalized = { "entity_type" => entity_type }

        if p.key?("tax_method") && !p["tax_method"].nil?
          tax_method = optional_trimmed_string(p["tax_method"])
          unless tax_method && Constants::TAX_METHODS.include?(tax_method)
            raise ArgumentError, "doslaw: #{method_name} entity_profile invalid tax_method"
          end
          normalized["tax_method"] = tax_method
        end

        if p.key?("annual_revenue_vnd") && !p["annual_revenue_vnd"].nil?
          normalized["annual_revenue_vnd"] = normalize_json_number(
            p["annual_revenue_vnd"],
            "#{method_name} entity_profile annual_revenue_vnd",
            min: 0
          )
        end

        if p.key?("employee_count") && !p["employee_count"].nil?
          emp = p["employee_count"]
          unless emp.is_a?(Integer) && emp >= 0
            raise ArgumentError, "doslaw: #{method_name} entity_profile employee_count must be a non-negative integer"
          end
          normalized["employee_count"] = emp
        end

        %w[industry_code region_code].each do |str_key|
          next unless p.key?(str_key) && !p[str_key].nil?

          if !p[str_key].is_a?(String) || p[str_key].strip.empty?
            raise ArgumentError, "doslaw: #{method_name} entity_profile #{str_key} must be a non-empty string"
          end
          normalized[str_key] = p[str_key].strip
        end

        normalized
      end

      def validate_jurisdiction_filter(scope, province)
        clean_scope = optional_trimmed_string(scope)
        clean_province = optional_trimmed_string(province)

        if clean_scope && !Constants::JURISDICTION_SCOPES.include?(clean_scope)
          raise ArgumentError, "doslaw: invalid jurisdiction scope #{clean_scope} (must be central, provincial, or all)"
        end
        if clean_scope == "central" && !clean_province.nil?
          raise ArgumentError, 'doslaw: invalid jurisdiction filter: scope "central" cannot be combined with a province filter'
        end

        [clean_scope, clean_province]
      end

      def validate_advanced_filters(doc_type, status, issuer, year, search_in)
        clean_doc_type = optional_trimmed_string(doc_type)
        if clean_doc_type && !Constants::CATALOG_DOC_TYPE_INPUTS.include?(clean_doc_type)
          raise ArgumentError, "doslaw: invalid doc_type #{clean_doc_type}"
        end

        clean_status = optional_trimmed_string(status)
        if clean_status && !Constants::EFFECTIVENESS_STATUSES.include?(clean_status)
          raise ArgumentError, "doslaw: invalid status #{clean_status}"
        end

        clean_issuer = optional_trimmed_string(issuer)
        if clean_issuer && clean_issuer.length > MAX_ISSUER_CHARS
          raise ArgumentError, "doslaw: issuer must be at most #{MAX_ISSUER_CHARS} characters"
        end

        clean_year = nil
        unless year.nil?
          unless year.is_a?(Integer)
            raise ArgumentError, "doslaw: year must be an integer"
          end
          if year < MIN_LEGAL_YEAR || year > MAX_LEGAL_YEAR
            raise ArgumentError, "doslaw: year must be between #{MIN_LEGAL_YEAR} and #{MAX_LEGAL_YEAR}"
          end
          clean_year = year
        end

        clean_search_in = optional_trimmed_string(search_in)
        if clean_search_in && !Constants::SEARCH_IN_SCOPES.include?(clean_search_in)
          raise ArgumentError, "doslaw: invalid search_in #{clean_search_in} (must be all, number, title, or content)"
        end

        [clean_doc_type, clean_status, clean_issuer, clean_year, clean_search_in]
      end

      def require_non_empty_string(params, key, method_name)
        val = params[key]
        if !val.is_a?(String) || val.strip.empty?
          raise ArgumentError, "doslaw: #{method_name} requires a non-empty #{key}"
        end
        val.strip
      end

      def require_string_array(raw, field_name, method_name)
        unless raw.is_a?(Array)
          raise ArgumentError, "doslaw: #{method_name} #{field_name} must be an Array of non-empty strings"
        end
        raw.map do |item|
          if !item.is_a?(String) || item.strip.empty?
            raise ArgumentError, "doslaw: #{method_name} #{field_name} must contain only non-empty strings"
          end
          item.strip
        end
      end

      # Validate and normalize real Numeric values (including BigDecimal/Rational) into
      # JSON-serializable Integer or Float values matching OpenAPI `type: number`.
      def normalize_json_number(val, field_name, min: nil, max: nil, strict_positive: false)
        if !val.is_a?(Numeric) || val.is_a?(Complex)
          raise ArgumentError, "doslaw: #{field_name} must be a finite real number"
        end

        as_float = val.to_f
        unless as_float.finite?
          raise ArgumentError, "doslaw: #{field_name} must be a finite real number"
        end

        if strict_positive && val <= 0
          raise ArgumentError, "doslaw: #{field_name} must be > 0"
        end
        if !min.nil? && !strict_positive && val < min
          raise ArgumentError, "doslaw: #{field_name} must be >= #{min}"
        end
        if !max.nil? && val > max
          raise ArgumentError, "doslaw: #{field_name} must be <= #{max}"
        end

        return val if val.is_a?(Integer) || val.is_a?(Float)

        int_val = val.to_i
        val == int_val ? int_val : as_float
      end

      def optional_trimmed_string(val)
        return nil if val.nil?
        unless val.is_a?(String)
          raise ArgumentError, "doslaw: optional string parameter must be a string or nil"
        end
        trimmed = val.strip
        trimmed.empty? ? nil : trimmed
      end

      def require_tax_code(params, key, method_name)
        val = params[key]
        unless val.is_a?(String)
          raise ArgumentError, "doslaw: #{method_name} requires a valid #{key} string"
        end
        trimmed = val.gsub(/\A[ \t]+|[ \t]+\z/, "")
        unless TaxCode.valid?(trimmed)
          raise ArgumentError,
                "doslaw: #{method_name} invalid Vietnamese tax_code (expected 10-digit, 10-3 branch, or 12-digit CCCD)"
        end
        trimmed
      end

      def require_iso_date(params, key, method_name)
        val = require_non_empty_string(params, key, method_name)
        match = ISO_DATE_PATTERN.match(val)
        unless match
          raise ArgumentError, "doslaw: #{method_name} requires #{key} in valid YYYY-MM-DD format"
        end
        begin
          Date.new(match[1].to_i, match[2].to_i, match[3].to_i)
        rescue Date::Error
          raise ArgumentError, "doslaw: #{method_name} requires #{key} in valid YYYY-MM-DD format"
        end
        val
      end

      def require_uuid(val, field_name, method_name)
        unless val.is_a?(String)
          raise ArgumentError, "doslaw: #{method_name} requires #{field_name} to be a valid UUID string"
        end
        trimmed = val.strip
        unless UUID_PATTERN.match?(trimmed)
          raise ArgumentError, "doslaw: #{method_name} requires #{field_name} to be a valid UUID"
        end
        trimmed
      end

      # Extract and sanitize filename from Content-Disposition (RFC 5987 filename* and filename).
      def parse_content_disposition_filename(header)
        trimmed = header.to_s.strip
        return nil if trimmed.empty?

        if (m = /(?:^|[;\s])filename\*\s*=\s*utf-8'[^']*'([^;\r\n]+)/i.match(trimmed))
          raw_encoded = m[1].gsub(/\A[ \t"']+|[ \t"']+\z/, "")
          strict_decoded = raw_encoded.gsub(/%([0-9A-Fa-f]{2})/) { |h| [h[1, 2]].pack("H*") }.force_encoding("UTF-8")
          return nil unless strict_decoded.valid_encoding?

          return sanitize_content_disposition_filename(strict_decoded)
        end
        if (m = /(?:^|[;\s])filename\s*=\s*"((?:[^"\\]|\\.)*)"/i.match(trimmed))
          return sanitize_content_disposition_filename(m[1])
        end
        if (m = /(?:^|[;\s])filename\s*=\s*([^;\s]+)/i.match(trimmed))
          return sanitize_content_disposition_filename(m[1].gsub(/\A[ \t"']+|[ \t"']+\z/, ""))
        end

        nil
      end

      def sanitize_content_disposition_filename(name)
        trimmed = name.to_s.strip
        return nil if trimmed.empty? || trimmed == "." || trimmed == ".."
        return nil if /[\x00-\x1F\x7F\/\\]/.match?(trimmed)

        trimmed
      end
    end

    private

    def request(method, path, query:, body:, retryable:)
      target_url = @base_url + path
      qs = HttpTransport.encode_query(query)
      target_url = "#{target_url}?#{qs}" unless qs.empty?

      headers = {
        "Authorization" => "Bearer #{@api_key}",
        "Accept" => "application/json",
        "User-Agent" => @user_agent,
      }

      payload = nil
      unless body.nil?
        headers["Content-Type"] = "application/json"
        payload = JSON.generate(body)
      end

      attempt = 0
      loop do
        resp = @transport.call(method, target_url, headers, payload, @timeout_seconds)
        status = (resp[:status] || resp["status"]).to_i
        resp_headers = HttpTransport.normalize_headers(resp[:headers] || resp["headers"] || {})
        raw_body = (resp[:body] || resp["body"] || "").to_s

        decoded = nil
        unless raw_body.empty?
          decoded = begin
            utf8_body = raw_body.dup.force_encoding("UTF-8")
            utf8_body.valid_encoding? ? JSON.parse(utf8_body) : nil
          rescue JSON::ParserError
            nil
          end
        end

        if status >= 200 && status < 300
          return {} if raw_body.empty?

          unless decoded.is_a?(Hash) || decoded.is_a?(Array)
            raise ApiError.new(
              "doslaw: invalid JSON response from #{path}",
              http_status: status,
              error_code: Constants::ERR_CODE_INTERNAL_ERROR,
              request_id: resp_headers["x-request-id"],
              details: { "rawBody" => raw_body },
              redact_secrets: [@api_key]
            )
          end
          return decoded
        end

        retry_after_seconds = HttpTransport.parse_retry_after_header(resp_headers)
        if retryable && (status == 429 || status == 503) && attempt < @max_retries
          delay = HttpTransport.compute_retry_delay_seconds(
            attempt,
            retry_after_seconds,
            @retry_base_delay_seconds,
            @retry_max_delay_seconds
          )
          unless delay.nil?
            @sleep_fn.call(delay)
            attempt += 1
            next
          end
        end

        raise build_api_error(status, path, resp_headers, raw_body, decoded, retry_after_seconds)
      end
    end

    def request_binary(method, path, query:, accept:, retryable:)
      target_url = @base_url + path
      qs = HttpTransport.encode_query(query)
      target_url = "#{target_url}?#{qs}" unless qs.empty?

      headers = {
        "Authorization" => "Bearer #{@api_key}",
        "Accept" => accept,
        "User-Agent" => @user_agent,
      }

      attempt = 0
      loop do
        resp = @transport.call(method, target_url, headers, nil, @timeout_seconds)
        status = (resp[:status] || resp["status"]).to_i
        resp_headers = HttpTransport.normalize_headers(resp[:headers] || resp["headers"] || {})
        raw_body = (resp[:body] || resp["body"] || "".b).b

        if status >= 200 && status < 300
          return { headers: resp_headers, body: raw_body }
        end

        retry_after_seconds = HttpTransport.parse_retry_after_header(resp_headers)
        if retryable && (status == 429 || status == 503) && attempt < @max_retries
          delay = HttpTransport.compute_retry_delay_seconds(
            attempt,
            retry_after_seconds,
            @retry_base_delay_seconds,
            @retry_max_delay_seconds
          )
          unless delay.nil?
            @sleep_fn.call(delay)
            attempt += 1
            next
          end
        end

        decoded = nil
        unless raw_body.empty?
          decoded = begin
            utf8_body = raw_body.dup.force_encoding("UTF-8")
            utf8_body.valid_encoding? ? JSON.parse(utf8_body) : nil
          rescue JSON::ParserError
            nil
          end
        end

        raise build_api_error(status, path, resp_headers, raw_body, decoded, retry_after_seconds)
      end
    end

    def build_api_error(status, path, resp_headers, raw_body, decoded, retry_after_seconds)
      err_obj = decoded.is_a?(Hash) && decoded["error"].is_a?(Hash) ? decoded["error"] : nil

      message =
        if err_obj && err_obj["message"].is_a?(String) && !err_obj["message"].empty?
          err_obj["message"]
        else
          "HTTP #{status} from #{path}"
        end

      code =
        if err_obj && err_obj["code"].is_a?(String) && !err_obj["code"].empty?
          err_obj["code"]
        end

      request_id =
        if err_obj && err_obj["request_id"].is_a?(String) && !err_obj["request_id"].strip.empty?
          err_obj["request_id"].strip
        else
          resp_headers["x-request-id"]
        end

      details = {}
      details["type"] = err_obj["type"] if err_obj && err_obj["type"].is_a?(String)
      if !decoded.nil?
        details["body"] = decoded
      elsif !raw_body.empty?
        details["rawBody"] = raw_body.dup.force_encoding("UTF-8").scrub("\uFFFD")
      end

      ApiError.new(
        message,
        http_status: status,
        error_code: code,
        request_id: request_id,
        retry_after_seconds: retry_after_seconds,
        details: details,
        redact_secrets: [@api_key]
      )
    end
  end
end
