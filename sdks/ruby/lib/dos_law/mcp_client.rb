# frozen_string_literal: true

require "json"

module DosLaw
  # Zero-dependency Streamable HTTP MCP 2025-03-26 JSON-RPC 2.0 client
  # targeting https://api.dos.ai/mcp/law.
  #
  # Supports initialize + notifications/initialized handshake, Mcp-Session-Id
  # sticky session tracking, MCP-Protocol-Version header, application/json and
  # text/event-stream (SSE) responses, bounded 429/503 retries on safe calls,
  # list_tools, call_tool, and typed helpers for all 22 canonical MCP tools.
  class McpClient
    attr_reader :endpoint, :protocol_version, :session_id, :user_agent

    def initialize(
      api_key:,
      endpoint: DEFAULT_MCP_URL,
      protocol_version: MCP_PROTOCOL_VERSION,
      client_name: "dos-law-ruby",
      client_version: VERSION,
      timeout_seconds: HttpTransport::DEFAULT_TIMEOUT_SECONDS,
      max_retries: HttpTransport::DEFAULT_MAX_RETRIES,
      retry_base_delay_seconds: HttpTransport::DEFAULT_RETRY_BASE_DELAY_SECONDS,
      retry_max_delay_seconds: HttpTransport::DEFAULT_RETRY_MAX_DELAY_SECONDS,
      transport: nil,
      sleep_fn: nil,
      user_agent: DEFAULT_USER_AGENT
    )
      if !api_key.is_a?(String) || api_key.strip.empty?
        raise ArgumentError, "DosLaw::McpClient requires a non-empty api_key (dos_sk_...)"
      end
      HttpTransport.assert_no_header_control_chars!(api_key, "api_key")
      HttpTransport.assert_no_header_control_chars!(protocol_version.to_s, "protocol_version")
      HttpTransport.assert_no_header_control_chars!(user_agent.to_s, "user_agent")

      if !timeout_seconds.is_a?(Numeric) || !timeout_seconds.to_f.finite? || timeout_seconds.to_f <= 0.0
        raise ArgumentError, "DosLaw::McpClient timeout_seconds must be positive, got #{timeout_seconds}"
      end

      HttpTransport.validate_retry_config!(max_retries, retry_base_delay_seconds, retry_max_delay_seconds)

      @api_key = api_key
      @endpoint = HttpTransport.validate_endpoint_url(endpoint, "endpoint")
      clean_proto = protocol_version.to_s.strip
      @protocol_version = clean_proto.empty? ? MCP_PROTOCOL_VERSION : clean_proto
      clean_name = client_name.to_s.strip
      @client_name = clean_name.empty? ? "dos-law-ruby" : clean_name
      clean_ver = client_version.to_s.strip
      @client_version = clean_ver.empty? ? VERSION : clean_ver
      @timeout_seconds = timeout_seconds.to_f
      @max_retries = max_retries
      @retry_base_delay_seconds = retry_base_delay_seconds.to_f
      @retry_max_delay_seconds = retry_max_delay_seconds.to_f
      clean_ua = user_agent.to_s.strip
      @user_agent = clean_ua.empty? ? DEFAULT_USER_AGENT : clean_ua
      @next_id = 1
      @session_id = nil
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

    def inspect
      "#<#{self.class.name} endpoint=#{@endpoint.inspect} api_key=\"[REDACTED]\" protocol_version=#{@protocol_version.inspect} session_id=#{@session_id.inspect}>"
    end

    alias to_s inspect

    # Perform the full MCP 2025-03-26 initialization handshake:
    # clears any stale session ID, sends `initialize`, then `notifications/initialized`.
    def initialize_session
      @session_id = nil
      result = rpc(
        "initialize",
        {
          "protocolVersion" => @protocol_version,
          "capabilities" => {},
          "clientInfo" => {
            "name" => @client_name,
            "version" => @client_version,
          },
        },
        retryable: true
      )

      negotiated = result["protocolVersion"]
      if negotiated.is_a?(String) && !negotiated.strip.empty?
        clean_negotiated = negotiated.strip
        HttpTransport.assert_no_header_control_chars!(clean_negotiated, "protocol_version")
        @protocol_version = clean_negotiated
      end

      notify("notifications/initialized")
      result
    end

    alias handshake initialize_session

    # Send an MCP JSON-RPC `ping` health check.
    def ping
      rpc("ping", nil, retryable: true)
    end

    # Call `tools/list` to discover available MCP tools.
    def list_tools
      rpc("tools/list", nil, retryable: true)
    end

    # Invoke a named MCP tool via `tools/call`.
    # Rejects caller-supplied `tenant_org_id` and never auto-retries mutating `subscribe_changes`.
    def call_tool(name, arguments = {})
      clean_name = name.to_s.strip
      if clean_name.empty?
        raise ArgumentError, "DosLaw::McpClient#call_tool requires a non-empty tool name"
      end

      args = arguments.nil? ? {} : Client.stringify_hash(arguments, "MCP call_tool(#{clean_name})")
      Client.reject_tenant_org_id!(args, "MCP #{clean_name}")
      if args["entity_profile"].is_a?(Hash)
        prof = Client.stringify_hash(args["entity_profile"], "MCP #{clean_name}.entity_profile")
        Client.reject_tenant_org_id!(prof, "MCP #{clean_name} entity_profile")
      end

      retryable = clean_name != "subscribe_changes"
      rpc(
        "tools/call",
        {
          "name" => clean_name,
          "arguments" => args,
        },
        retryable: retryable
      )
    end

    # =========================================================================
    # 22 Typed Canonical MCP Tool Helpers (17 Free + 5 Paid)
    # =========================================================================

    def search_laws(params)
      call_tool("search_laws", Client.build_search_laws_payload(params))
    end

    def get_article(params)
      p = Client.stringify_hash(params, "MCP get_article")
      node_uri = Client.require_non_empty_string(p, "node_uri", "MCP get_article")
      args = { "node_uri" => node_uri }
      as_of = Client.optional_trimmed_string(p["as_of_date"])
      args["as_of_date"] = as_of if as_of
      call_tool("get_article", args)
    end

    def get_law_as_of(params)
      p = Client.stringify_hash(params, "MCP get_law_as_of")
      doc_uri = Client.require_non_empty_string(p, "doc_uri", "MCP get_law_as_of")
      as_of = Client.require_non_empty_string(p, "as_of_date", "MCP get_law_as_of")
      args = { "doc_uri" => doc_uri, "as_of_date" => as_of }
      locale = Client.validate_locale(p["locale"])
      args["locale"] = locale if locale
      call_tool("get_law_as_of", args)
    end

    def check_effectiveness(params)
      p = Client.stringify_hash(params, "MCP check_effectiveness")
      uri = Client.require_non_empty_string(p, "doc_uri_or_node_uri", "MCP check_effectiveness")
      as_of = Client.require_non_empty_string(p, "as_of_date", "MCP check_effectiveness")
      call_tool("check_effectiveness", { "doc_uri_or_node_uri" => uri, "as_of_date" => as_of })
    end

    def compare_versions(params)
      p = Client.stringify_hash(params, "MCP compare_versions")
      node_uri = Client.require_non_empty_string(p, "node_uri", "MCP compare_versions")
      date_a = Client.require_non_empty_string(p, "date_a", "MCP compare_versions")
      date_b = Client.require_non_empty_string(p, "date_b", "MCP compare_versions")
      call_tool("compare_versions", { "node_uri" => node_uri, "date_a" => date_a, "date_b" => date_b })
    end

    def get_related_laws(params)
      p = Client.stringify_hash(params, "MCP get_related_laws")
      doc_uri = Client.require_non_empty_string(p, "doc_uri", "MCP get_related_laws")
      args = { "doc_uri" => doc_uri }
      if p.key?("relation_types") && !p["relation_types"].nil?
        args["relation_types"] = Client.require_string_array(p["relation_types"], "relation_types", "MCP get_related_laws")
      end
      if p.key?("depth") && !p["depth"].nil?
        unless p["depth"].is_a?(Integer) && p["depth"] >= 1
          raise ArgumentError, "doslaw: MCP depth must be a positive integer"
        end
        args["depth"] = p["depth"]
      end
      call_tool("get_related_laws", args)
    end

    def get_recent_changes(params)
      p = Client.stringify_hash(params, "MCP get_recent_changes")
      since_date = Client.require_non_empty_string(p, "since_date", "MCP get_recent_changes")
      args = { "since_date" => since_date }
      if p.key?("domains") && !p["domains"].nil?
        args["domains"] = Client.require_string_array(p["domains"], "domains", "MCP get_recent_changes")
      end
      impact_level = Client.optional_trimmed_string(p["impact_level"])
      args["impact_level"] = impact_level if impact_level
      call_tool("get_recent_changes", args)
    end

    def get_wiki_topic(params)
      p = Client.stringify_hash(params, "MCP get_wiki_topic")
      slug_or_query = Client.require_non_empty_string(p, "slug_or_query", "MCP get_wiki_topic")
      args = { "slug_or_query" => slug_or_query }
      if p.key?("include_stale") && (p["include_stale"] == true || p["include_stale"] == false)
        args["include_stale"] = p["include_stale"]
      end
      call_tool("get_wiki_topic", args)
    end

    def verify_citation(params)
      p = Client.stringify_hash(params, "MCP verify_citation")
      claim_text = Client.require_non_empty_string(p, "claim_text", "MCP verify_citation")
      cited_doc_number = Client.require_non_empty_string(p, "cited_doc_number", "MCP verify_citation")
      args = { "claim_text" => claim_text, "cited_doc_number" => cited_doc_number }
      cited_article = Client.optional_trimmed_string(p["cited_article"])
      args["cited_article"] = cited_article if cited_article
      as_of = Client.optional_trimmed_string(p["as_of_date"])
      args["as_of_date"] = as_of if as_of
      call_tool("verify_citation", args)
    end

    def check_obligations(params)
      p = Client.stringify_hash(params, "MCP check_obligations")
      Client.reject_tenant_org_id!(p, "MCP check_obligations")
      if p.key?("entity_profile_id")
        raise ArgumentError, "DosLaw::McpClient#check_obligations does not accept entity_profile_id; pass entity_profile or use REST Client#check_obligations"
      end
      unless p.key?("entity_profile") && !p["entity_profile"].nil?
        raise ArgumentError, "DosLaw::McpClient#check_obligations requires entity_profile"
      end
      period_ym = Client.require_non_empty_string(p, "period_ym", "MCP check_obligations")

      args = {
        "entity_profile" => Client.validate_entity_profile(p["entity_profile"], "MCP check_obligations"),
        "period_ym" => period_ym,
      }
      call_tool("check_obligations", args)
    end

    def subscribe_changes(params)
      call_tool("subscribe_changes", Client.build_subscribe_changes_payload(params))
    end

    def assess_regulatory_impact(params)
      call_tool("assess_regulatory_impact", Client.build_assess_regulatory_impact_payload(params))
    end

    def search_precedents(input = {})
      call_tool("search_precedents", Client.build_case_law_search_payload(input))
    end

    def get_precedent(input)
      p = Client.stringify_hash(input, "MCP get_precedent")
      clean_slug = Client.validate_case_law_slug(p["slug"], "MCP get_precedent")
      call_tool("get_precedent", { "slug" => clean_slug })
    end

    def search_templates(input = {})
      call_tool("search_templates", Client.build_templates_search_payload(input))
    end

    def get_template(input)
      call_tool("get_template", Client.build_get_template_payload(input))
    end

    def check_business_risk(args)
      call_tool("check_business_risk", Client.build_check_business_risk_payload(args))
    end

    def check_invoice_vendor_risk(args)
      call_tool("check_invoice_vendor_risk", Client.build_check_invoice_vendor_risk_payload(args))
    end

    def search_hs_codes(input)
      call_tool("search_hs_codes", Client.build_mcp_hs_code_search_payload(input))
    end

    def get_hs_tariff(input)
      call_tool("get_hs_tariff", Client.build_get_hs_tariff_payload(input))
    end

    def search_procedures(input = {})
      call_tool("search_procedures", Client.build_procedure_search_payload(input))
    end

    def get_procedure(input)
      call_tool("get_procedure", Client.build_get_procedure_payload(input))
    end

    def screen_decree_141(arguments)
      call_tool("screen_decree_141", arguments)
    end

    def screen_decree_441(arguments)
      call_tool("screen_decree_441", arguments)
    end

    def check_vat_2027(arguments)
      call_tool("check_vat_2027", arguments)
    end

    def check_pit_bhxh_2026(arguments)
      call_tool("check_pit_bhxh_2026", arguments)
    end

    # Extract `structuredContent` from a `tools/call` response.
    def self.extract_structured_content(tool_call_result)
      sc = tool_call_result.is_a?(Hash) ? tool_call_result["structuredContent"] : nil
      unless sc.is_a?(Hash)
        raise ArgumentError, "doslaw: MCP tool result has no structuredContent"
      end
      sc
    end

    # Parse a Streamable HTTP `text/event-stream` (SSE) body containing JSON-RPC 2.0 events.
    def self.parse_sse_json_rpc(raw_sse, expected_id: nil)
      lines = raw_sse.to_s.dup.force_encoding("UTF-8").split(/\r\n|\n|\r/, -1)
      data_lines = []
      last_parsed = nil
      matched_parsed = nil

      flush = lambda do
        return if data_lines.empty?

        payload = data_lines.join("\n").strip
        data_lines.clear
        return if payload.empty? || payload == "[DONE]"

        decoded = begin
          JSON.parse(payload)
        rescue JSON::ParserError => e
          raise ApiError.new(
            "doslaw: decode MCP SSE payload failed: #{e.message}",
            http_status: 200,
            error_code: Constants::ERR_CODE_INTERNAL_ERROR
          )
        end

        unless decoded.is_a?(Hash)
          raise ApiError.new(
            "doslaw: MCP SSE event payload must be a JSON object",
            http_status: 200,
            error_code: Constants::ERR_CODE_INTERNAL_ERROR
          )
        end

        last_parsed = decoded
        matched_parsed = decoded if !expected_id.nil? && decoded["id"] == expected_id
      end

      lines.each do |line|
        if line.start_with?("data:")
          data_lines << line[5..].sub(/\A[ \t]+/, "")
        elsif line.strip.empty?
          flush.call
        end
      end
      flush.call

      unless expected_id.nil?
        return matched_parsed unless matched_parsed.nil?
        if last_parsed && last_parsed["error"].is_a?(Hash) && last_parsed["id"].nil?
          return last_parsed
        end
        raise ApiError.new(
          "doslaw: MCP SSE stream ended without a matching JSON-RPC response for id #{expected_id}",
          http_status: 200,
          error_code: Constants::ERR_CODE_INTERNAL_ERROR
        )
      end

      if last_parsed.nil?
        raise ApiError.new(
          "doslaw: MCP SSE stream ended without a JSON-RPC payload",
          http_status: 200,
          error_code: Constants::ERR_CODE_INTERNAL_ERROR
        )
      end

      last_parsed
    end

    private

    def build_headers
      headers = {
        "Authorization" => "Bearer #{@api_key}",
        "Content-Type" => "application/json",
        "Accept" => "application/json, text/event-stream",
        "MCP-Protocol-Version" => @protocol_version,
        "User-Agent" => @user_agent,
      }
      headers["Mcp-Session-Id"] = @session_id if @session_id && !@session_id.empty?
      headers
    end

    def notify(method, params = nil)
      envelope = { "jsonrpc" => "2.0", "method" => method }
      envelope["params"] = params unless params.nil?
      payload = JSON.generate(envelope)

      resp = @transport.call("POST", @endpoint, build_headers, payload, @timeout_seconds)
      status = (resp[:status] || resp["status"]).to_i
      resp_headers = HttpTransport.normalize_headers(resp[:headers] || resp["headers"] || {})
      raw_body = (resp[:body] || resp["body"] || "").to_s.dup.force_encoding("UTF-8").scrub("\uFFFD")

      if resp_headers["mcp-session-id"] && !resp_headers["mcp-session-id"].empty?
        @session_id = resp_headers["mcp-session-id"]
      end

      return if status >= 200 && status < 300

      raise ApiError.new(
        "doslaw: MCP notification HTTP #{status}: #{raw_body}",
        http_status: status,
        error_code: Constants::ERR_CODE_INTERNAL_ERROR,
        request_id: resp_headers["x-request-id"],
        details: { "rawBody" => raw_body },
        redact_secrets: [@api_key]
      )
    end

    def rpc(method, params, retryable:)
      id = @next_id
      @next_id += 1

      envelope = { "jsonrpc" => "2.0", "id" => id, "method" => method }
      envelope["params"] = params unless params.nil?
      payload = JSON.generate(envelope)

      attempt = 0
      loop do
        resp = @transport.call("POST", @endpoint, build_headers, payload, @timeout_seconds)
        status = (resp[:status] || resp["status"]).to_i
        resp_headers = HttpTransport.normalize_headers(resp[:headers] || resp["headers"] || {})
        raw_body = (resp[:body] || resp["body"] || "").to_s.dup.force_encoding("UTF-8").scrub("\uFFFD")

        if resp_headers["mcp-session-id"] && !resp_headers["mcp-session-id"].empty?
          @session_id = resp_headers["mcp-session-id"]
        end

        content_type = resp_headers["content-type"].to_s.downcase
        request_id = resp_headers["x-request-id"]

        if status < 200 || status >= 300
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

          if !raw_body.strip.empty? && content_type.include?("application/json")
            decoded_err = begin
              JSON.parse(raw_body)
            rescue JSON::ParserError
              nil
            end
            if decoded_err.is_a?(Hash) && decoded_err["error"].is_a?(Hash)
              raise build_json_rpc_error(decoded_err["error"], status, request_id, retry_after_seconds, decoded_err)
            end
          end

          raise ApiError.new(
            "MCP HTTP #{status}: #{raw_body}",
            http_status: status,
            error_code: Constants::ERR_CODE_INTERNAL_ERROR,
            request_id: request_id,
            retry_after_seconds: retry_after_seconds,
            details: { "rawBody" => raw_body },
            redact_secrets: [@api_key]
          )
        end

        parsed =
          if content_type.include?("text/event-stream")
            self.class.parse_sse_json_rpc(raw_body, expected_id: id)
          else
            decoded = begin
              JSON.parse(raw_body)
            rescue JSON::ParserError
              nil
            end
            unless decoded.is_a?(Hash)
              raise ApiError.new(
                "doslaw: decode MCP JSON-RPC response failed",
                http_status: status,
                error_code: Constants::ERR_CODE_INTERNAL_ERROR,
                request_id: request_id,
                details: { "rawBody" => raw_body },
                redact_secrets: [@api_key]
              )
            end
            decoded
          end

        if parsed["error"].is_a?(Hash)
          raise build_json_rpc_error(parsed["error"], status, request_id, nil, parsed)
        end

        if parsed["id"] != id
          raise ApiError.new(
            "doslaw: MCP JSON-RPC response id mismatch (expected #{id})",
            http_status: status,
            error_code: Constants::ERR_CODE_INTERNAL_ERROR,
            request_id: request_id,
            details: { "body" => parsed },
            redact_secrets: [@api_key]
          )
        end

        result = parsed["result"]
        return result.is_a?(Hash) ? result : {}
      end
    end

    def build_json_rpc_error(err, http_status, request_id, retry_after_seconds, envelope)
      raw_code = err["code"]
      err_message = err["message"].is_a?(String) && !err["message"].empty? ? err["message"] : "Unknown MCP error"
      body_request_id =
        if err["request_id"].is_a?(String) && !err["request_id"].strip.empty?
          err["request_id"].strip
        else
          request_id
        end

      if raw_code.is_a?(Integer)
        return ApiError.new(
          "MCP JSON-RPC error #{raw_code}: #{err_message}",
          http_status: http_status,
          error_code: raw_code.to_s,
          request_id: body_request_id,
          retry_after_seconds: retry_after_seconds,
          details: {
            "jsonRpcCode" => raw_code,
            "data" => err["data"],
            "body" => envelope,
          },
          redact_secrets: [@api_key]
        )
      end

      gateway_code =
        if raw_code.is_a?(String) && !raw_code.strip.empty?
          raw_code.strip
        else
          Constants::ERR_CODE_INTERNAL_ERROR
        end

      details = { "body" => envelope }
      details["type"] = err["type"] if err["type"].is_a?(String) && !err["type"].empty?
      details["data"] = err["data"] if err.key?("data")

      ApiError.new(
        err_message,
        http_status: http_status,
        error_code: gateway_code,
        request_id: body_request_id,
        retry_after_seconds: retry_after_seconds,
        details: details,
        redact_secrets: [@api_key]
      )
    end
  end
end
