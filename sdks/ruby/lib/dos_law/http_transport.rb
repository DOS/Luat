# frozen_string_literal: true

require "ipaddr"
require "net/http"
require "openssl"
require "time"
require "uri"

module DosLaw
  # Shared pure-stdlib HTTP transport, URL/SSRF guards, header hygiene,
  # RFC 3986 encoding, and bounded retry helpers used by both Client and McpClient.
  module HttpTransport
    DEFAULT_MAX_RETRIES = 2
    MAX_ALLOWED_RETRIES = 5
    DEFAULT_TIMEOUT_SECONDS = 30.0
    DEFAULT_RETRY_BASE_DELAY_SECONDS = 0.25
    DEFAULT_RETRY_MAX_DELAY_SECONDS = 10.0

    HEADER_CTRL_PATTERN = /[\r\n\0]/
    HEADER_NAME_BAD_PATTERN = /[\r\n\0:]/
    URL_WHITESPACE_PATTERN = /[\s\0]/
    INTEGER_PATTERN = /\A[0-9]+\z/

    module_function

    # Pure Ruby RFC 3986 percent-encoding (works across Ruby 3.2 through 4.0+ without cgi).
    def percent_encode(value)
      value.to_s.b.gsub(/[^A-Za-z0-9\-_.~]/) { |byte| format("%%%02X", byte.ord) }
    end

    # Encode a query Hash into an RFC 3986 query string.
    def encode_query(params)
      return "" if params.nil? || params.empty?

      params.map { |k, v| "#{percent_encode(k)}=#{percent_encode(v)}" }.join("&")
    end

    # Reject CR, LF, or NUL bytes in outgoing header values or secrets.
    def assert_no_header_control_chars!(value, field_name)
      return unless value.is_a?(String) && HEADER_CTRL_PATTERN.match?(value)

      raise ArgumentError, "doslaw: #{field_name} must not contain CR, LF, or NUL bytes"
    end

    # Validate an API or MCP endpoint URL:
    # - Requires https:// for all non-loopback hosts.
    # - Allows http:// ONLY for loopback hosts (localhost, 127.0.0.0/8, ::1).
    # - Rejects embedded userinfo, query parameters, fragments, whitespace, and invalid ports.
    def validate_endpoint_url(raw_url, field_name = "base_url")
      raise ArgumentError, "doslaw: #{field_name} must be a non-empty string" unless raw_url.is_a?(String)

      trimmed = raw_url.strip
      raise ArgumentError, "doslaw: #{field_name} must not be empty" if trimmed.empty?
      if URL_WHITESPACE_PATTERN.match?(trimmed)
        raise ArgumentError, "doslaw: #{field_name} must not contain whitespace"
      end

      parsed = begin
        URI.parse(trimmed)
      rescue URI::InvalidURIError
        raise ArgumentError, "doslaw: invalid #{field_name}"
      end

      if parsed.userinfo
        raise ArgumentError, "doslaw: #{field_name} must not include embedded credentials"
      end
      if parsed.query || parsed.fragment
        raise ArgumentError, "doslaw: #{field_name} must not include query parameters or fragments"
      end

      host = parsed.host.to_s
      raise ArgumentError, "doslaw: #{field_name} must include a host" if host.empty?

      if parsed.port && (parsed.port < 1 || parsed.port > 65_535)
        raise ArgumentError, "doslaw: invalid port in #{field_name}"
      end

      scheme = parsed.scheme.to_s.downcase
      case scheme
      when "https"
        # Always allowed.
      when "http"
        unless loopback_host?(host)
          raise ArgumentError, "doslaw: #{field_name} must use https:// for non-loopback hosts (got #{host})"
        end
      else
        raise ArgumentError, "doslaw: #{field_name} must use https:// (got scheme #{scheme.empty? ? "none" : scheme})"
      end

      trimmed.sub(%r{/+\z}, "")
    end

    # Validate a Legal Watch webhook callback URL:
    # strictly requires https://, a host, no whitespace/control chars, no embedded credentials,
    # and rejects private/loopback/link-local IP literals.
    def validate_webhook_url(raw_url)
      raise ArgumentError, "doslaw: webhook_url must be a string" unless raw_url.is_a?(String)

      trimmed = raw_url.strip
      raise ArgumentError, "doslaw: webhook_url must not be empty" if trimmed.empty?
      if URL_WHITESPACE_PATTERN.match?(trimmed)
        raise ArgumentError, "doslaw: webhook_url must not contain whitespace or control characters"
      end

      parsed = begin
        URI.parse(trimmed)
      rescue URI::InvalidURIError
        raise ArgumentError, "doslaw: invalid webhook_url"
      end

      scheme = parsed.scheme.to_s.downcase
      unless scheme == "https"
        raise ArgumentError, "doslaw: webhook_url must use https:// (got scheme #{scheme.empty? ? "none" : scheme})"
      end

      host = parsed.host.to_s
      raise ArgumentError, "doslaw: webhook_url must include a host" if host.empty?
      if parsed.userinfo
        raise ArgumentError, "doslaw: webhook_url must not include embedded credentials"
      end
      if parsed.port && (parsed.port < 1 || parsed.port > 65_535)
        raise ArgumentError, "doslaw: invalid port in webhook_url"
      end
      if loopback_host?(host) || private_ip_literal?(host) || obfuscated_ip_literal?(host)
        raise ArgumentError, "doslaw: webhook_url must not target loopback, private, or non-canonical IP addresses"
      end

      trimmed
    end

    # Report whether `host` is a loopback address (`localhost`, `127.0.0.0/8`, `::1`, or IPv4-mapped loopback).
    def loopback_host?(host)
      return false unless host.is_a?(String)

      unwrapped = host.delete_prefix("[").delete_suffix("]").sub(/\.+\z/, "")
      return true if unwrapped.casecmp?("localhost")

      ip = IPAddr.new(unwrapped)
      ip = ip.native if ip.ipv4_mapped?
      ip.loopback?
    rescue IPAddr::InvalidAddressError
      false
    end

    # Report whether `host` is a private, link-local, or unspecified IP literal (SSRF guard).
    def private_ip_literal?(host)
      return false unless host.is_a?(String)

      unwrapped = host.delete_prefix("[").delete_suffix("]").sub(/\.+\z/, "")
      ip = IPAddr.new(unwrapped)
      ip = ip.native if ip.ipv4_mapped?
      return true if ip.loopback? || ip.private? || ip.link_local?
      return true if ip == IPAddr.new("0.0.0.0") || ip == IPAddr.new("::")

      false
    rescue IPAddr::InvalidAddressError
      false
    end

    # Reject non-canonical numeric/hex/octal/short-dotted IPv4 spellings (e.g. 127.1, 2130706433, 0x7f000001).
    def obfuscated_ip_literal?(host)
      return false unless host.is_a?(String)

      unwrapped = host.delete_prefix("[").delete_suffix("]").sub(/\.+\z/, "")
      return true if /\A(?:0x[0-9a-f]+|[0-9]+)\z/i.match?(unwrapped)

      labels = unwrapped.split(".", -1)
      if labels.length >= 2 && labels.length <= 4 && labels.all? { |l| /\A(?:0x[0-9a-f]+|[0-9]+)\z/i.match?(l) }
        return true unless labels.length == 4 && labels.all? { |l| /\A(?:0|[1-9][0-9]*)\z/.match?(l) && l.to_i <= 255 }
      end

      false
    end

    def validate_retry_config!(max_retries, base_delay_seconds, max_delay_seconds)
      if !max_retries.is_a?(Integer) || max_retries < 0 || max_retries > MAX_ALLOWED_RETRIES
        raise ArgumentError, "doslaw: max_retries must be an integer between 0 and #{MAX_ALLOWED_RETRIES}"
      end
      if !base_delay_seconds.is_a?(Numeric) || !base_delay_seconds.to_f.finite? || base_delay_seconds.to_f < 0.0
        raise ArgumentError, "doslaw: retry_base_delay_seconds must be non-negative and finite"
      end
      if !max_delay_seconds.is_a?(Numeric) || !max_delay_seconds.to_f.finite? || max_delay_seconds.to_f < 0.0
        raise ArgumentError, "doslaw: retry_max_delay_seconds must be non-negative and finite"
      end
    end

    # Compute retry sleep duration in seconds, or nil if Retry-After exceeds max_delay_seconds.
    def compute_retry_delay_seconds(attempt, retry_after_seconds, base_delay_seconds, max_delay_seconds)
      unless retry_after_seconds.nil?
        return retry_after_seconds > max_delay_seconds ? nil : retry_after_seconds.to_f
      end

      [base_delay_seconds.to_f * (2**attempt), max_delay_seconds.to_f].min
    end

    # Parse an integer or HTTP-date Retry-After header from a normalized header Hash.
    def parse_retry_after_header(headers)
      return nil unless headers.is_a?(Hash)

      raw = nil
      headers.each do |k, v|
        if k.to_s.downcase == "retry-after"
          raw = v.to_s.strip
          break
        end
      end
      return nil if raw.nil? || raw.empty?

      if INTEGER_PATTERN.match?(raw)
        val = raw.to_i
        return val >= 0 ? val : nil
      end

      begin
        target_time = Time.httpdate(raw)
        delta = (target_time - Time.now).ceil
        delta.negative? ? 0 : delta
      rescue ArgumentError
        nil
      end
    end

    # Normalize HTTP response/request header keys to lowercase stripped strings.
    def normalize_headers(headers)
      return {} unless headers.is_a?(Hash)

      out = {}
      headers.each do |k, v|
        val = v.is_a?(Array) ? v.first.to_s : v.to_s
        out[k.to_s.strip.downcase] = val.strip
      end
      out
    end

    # Execute an outbound HTTP/HTTPS request using Ruby's stdlib Net::HTTP.
    # Never follows redirects automatically and scrubs secrets from transport errors.
    def send_http_request(method:, url:, headers:, body: nil, timeout_seconds: DEFAULT_TIMEOUT_SECONDS, redact_secrets: [])
      uri = URI.parse(url)
      http = Net::HTTP.new(uri.hostname, uri.port)
      http.max_retries = 0 if http.respond_to?(:max_retries=)
      if uri.scheme == "https"
        http.use_ssl = true
        http.verify_mode = OpenSSL::SSL::VERIFY_PEER
      end

      timeout_f = timeout_seconds.to_f
      http.open_timeout = [timeout_f, 10.0].min
      http.read_timeout = timeout_f
      http.write_timeout = timeout_f if http.respond_to?(:write_timeout=)

      req_uri = uri.request_uri
      req = Net::HTTPGenericRequest.new(method.to_s.upcase, !body.nil?, true, req_uri)

      headers.each do |k, v|
        name = k.to_s
        val = v.to_s
        if name.strip.empty? || HEADER_NAME_BAD_PATTERN.match?(name)
          raise ArgumentError, "doslaw: invalid HTTP header name"
        end
        assert_no_header_control_chars!(val, "header #{name}")
        req[name] = val
      end

      req.body = body.b unless body.nil?

      resp = http.request(req)
      resp_headers = {}
      resp.each_header do |k, v|
        resp_headers[k.downcase] = v.to_s.strip
      end

      {
        status: resp.code.to_i,
        headers: resp_headers,
        body: (resp.body || "".b),
      }
    rescue ArgumentError
      raise
    rescue StandardError => e
      raise ApiError.new(
        "HTTP transport error (#{e.class}): #{e.message}",
        http_status: 0,
        error_code: Constants::ERR_CODE_INTERNAL_ERROR,
        details: { "transportError" => e.class.name },
        redact_secrets: redact_secrets
      )
    end
  end
end
