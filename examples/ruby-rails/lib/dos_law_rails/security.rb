# frozen_string_literal: true

# Apache-2.0 — Hardened Security Controls for DOS Legal Core Ruby/Rails Starter
# Pure Ruby 3.2+ stdlib only (ipaddr, json, net/http, openssl, set, uri).

require "ipaddr"
require "json"
require "net/http"
require "openssl"
require "set"
require "uri"

module DosLawRails
  class SecurityError < StandardError
    attr_reader :code, :http_status

    def initialize(message, code: "SECURITY_ERROR", http_status: 400)
      super(message)
      @code = code
      @http_status = http_status
    end
  end

  class PayloadTooLargeError < SecurityError
    attr_reader :max_bytes, :received_bytes

    def initialize(max_bytes:, received_bytes:)
      super(
        "Payload exceeds maximum allowed size of #{max_bytes} bytes.",
        code: "PAYLOAD_TOO_LARGE",
        http_status: 413
      )
      @max_bytes = max_bytes
      @received_bytes = received_bytes
    end
  end

  module Security
    DEFAULT_API_BASE_URL = "https://api.dos.ai/v1/law"
    ALLOWED_DOS_HOSTS = %w[api.dos.ai beta-api.dos.ai].freeze
    CANONICAL_DVCQG_ORIGIN = "https://dichvucong.gov.vn/"
    CANONICAL_GDT_EINVOICE_ORIGIN = "https://hoadondientu.gdt.gov.vn/"
    CANONICAL_LUAT_APP_ORIGIN = "https://luat.app/"
    ALLOWED_GOV_APEX_HOSTS = %w[vbpl.vn quochoi.vn].freeze

    DEFAULT_MAX_PAYLOAD_BYTES = 1_048_576 # 1 MiB
    DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024 # 2 MiB
    DEFAULT_TIMEOUT_SECONDS = 10
    MAX_URL_LENGTH = 2048
    MIN_SECRET_LENGTH = 16

    HS_TARIFF_REGIMES = %w[
      MFN NORMAL EXPORT VAT SCT
      ATIGA ACFTA AJCEP VJEPA AKFTA AANZFTA AIFTA VKFTA VCFTA
      VN_EAEU CPTPP EVFTA UKVFTA RCEP AHKFTA VIFTA
    ].freeze

    HS_FTA_REGIMES = %w[
      ATIGA ACFTA AJCEP VJEPA AKFTA AANZFTA AIFTA VKFTA VCFTA
      VN_EAEU CPTPP EVFTA UKVFTA RCEP AHKFTA VIFTA
    ].freeze

    PROCEDURE_LEVELS = %w[ministry province ward].freeze

    ASCII_CONTROL_RE = /[\x00-\x1F\x7F]/
    CONTROL_OR_SPACE_RE = /[\x00-\x1F\x7F\s]/
    DOS_API_KEY_DETECT_RE = /dos_sk_/i
    TAX_CODE_RE = /\A(?:\d{10}|\d{10}-\d{3}|\d{12})\z/
    ISO_DATE_RE = /\A(\d{4})-(\d{2})-(\d{2})\z/
    PROCEDURE_CODE_OR_SLUG_RE = /\A[A-Za-z0-9][A-Za-z0-9._-]{0,199}\z/
    HS_INPUT_CHARS_RE = /\A[0-9. \t]+\z/
    HS_CANONICAL_DIGITS_RE = /\A(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})\z/
    VBHN_URI_PREFIX_RE = /\Avn\/vbhn\//i
    VBHN_DOC_NUMBER_RE = /(?:^|[\/\s-])vbhn(?:[\/\s-]|$)/i
    VBHN_DOC_TYPES = %w[vbhn van_ban_hop_nhat consolidated].freeze

    PLACEHOLDER_SECRET_MARKERS = %w[
      changeme change-me change_me
      replace-me replace_me replaceme
      replace_with replace-with
      placeholder your-secret your_secret
      example dummy
      sample-secret sample_secret
      default-secret default_secret
      test-secret test_secret
      secret123 password
    ].freeze

    SENSITIVE_KEY_RE = /\A(?:
      (?:[a-z0-9_-]*[-_])?(?:api[-_]?key|secret|token|password)|
      [a-z0-9]*(?:ApiKey|Secret|Token|Password)|
      authorization|x-api-key|cookie|set-cookie|
      x-dos-legal-signature|x-webhook-signature
    )\z/ix

    BLOCKED_IPV4_CIDRS = [
      IPAddr.new("0.0.0.0/8"),       # RFC 1122 "this" network
      IPAddr.new("10.0.0.0/8"),      # RFC 1918 private
      IPAddr.new("100.64.0.0/10"),   # RFC 6598 CGNAT
      IPAddr.new("127.0.0.0/8"),     # Loopback
      IPAddr.new("169.254.0.0/16"),  # Link-local & cloud metadata (AWS/GCP/Azure)
      IPAddr.new("172.16.0.0/12"),   # RFC 1918 private
      IPAddr.new("192.168.0.0/16"),  # RFC 1918 private
      IPAddr.new("224.0.0.0/4"),     # Multicast
      IPAddr.new("240.0.0.0/4")      # Reserved / broadcast
    ].freeze

    BLOCKED_IPV6_CIDRS = [
      IPAddr.new("::/128"),          # Unspecified
      IPAddr.new("::1/128"),         # Loopback
      IPAddr.new("fc00::/7"),        # Unique Local Address (ULA)
      IPAddr.new("fe80::/10"),       # Link-local
      IPAddr.new("ff00::/8")         # Multicast
    ].freeze

    LOOPBACK_HOSTS = %w[localhost 127.0.0.1 ::1 [::1]].freeze

    module_function

    def security_headers(content_type: "application/json; charset=utf-8", no_store: true)
      # Rack 3 requires lowercase response header keys (`Rack::Lint` compliant).
      headers = {
        "x-content-type-options" => "nosniff",
        "referrer-policy" => "no-referrer",
        "x-frame-options" => "DENY",
        "cross-origin-resource-policy" => "same-origin",
        "cache-control" => no_store ? "no-store" : "no-cache"
      }
      headers["content-type"] = content_type if content_type && !content_type.empty?
      headers
    end

    # Enforce strong signing secret (>= 16 chars, non-placeholder, non-trivial entropy).
    def assert_strong_secret(secret, label: "Signing secret")
      unless secret.is_a?(String)
        raise ArgumentError, "#{label} is required and must be a String."
      end

      trimmed = secret.strip
      if trimmed.bytesize < MIN_SECRET_LENGTH
        raise ArgumentError, "#{label} must be at least #{MIN_SECRET_LENGTH} characters."
      end
      if trimmed.start_with?("<") && trimmed.end_with?(">")
        raise ArgumentError, "#{label} must not be a placeholder value."
      end

      lower = trimmed.downcase
      PLACEHOLDER_SECRET_MARKERS.each do |marker|
        if lower.include?(marker)
          raise ArgumentError, "#{label} must not contain placeholder marker '#{marker}'."
        end
      end

      if trimmed.chars.uniq.length <= 2
        raise ArgumentError, "#{label} has insufficient entropy."
      end

      trimmed
    end

    # Detect raw or up to 3x percent-encoded `dos_sk_` API key strings.
    def matches_dos_key_raw_or_decoded?(raw)
      return false unless raw.is_a?(String) && !raw.empty?

      current = raw.dup
      return true if DOS_API_KEY_DETECT_RE.match?(current)

      3.times do
        break unless current.include?("%")

        decoded = current.gsub(/%([0-7][0-9a-f])/i) { Regexp.last_match(1).to_i(16).chr }
        break if decoded == current
        return true if DOS_API_KEY_DETECT_RE.match?(decoded)

        current = decoded
      end

      false
    end

    # Pre-HTTP & outbound leak guard: recursively inspect nested objects for `dos_sk_`.
    def contains_dos_api_key?(value, seen = Set.new)
      case value
      when String
        matches_dos_key_raw_or_decoded?(value)
      when Symbol
        matches_dos_key_raw_or_decoded?(value.to_s)
      when URI::Generic
        matches_dos_key_raw_or_decoded?(value.to_s)
      when Array, Set
        return false if seen.include?(value.object_id)

        seen.add(value.object_id)
        value.any? { |item| contains_dos_api_key?(item, seen) }
      when Hash
        return false if seen.include?(value.object_id)

        seen.add(value.object_id)
        value.any? { |k, v| contains_dos_api_key?(k, seen) || contains_dos_api_key?(v, seen) }
      else
        false
      end
    end

    # Deep secret redaction across Strings, Exceptions, Arrays, and Hashes (cycle-safe).
    def redact_secrets(input, extra_secrets: [], ancestors: Set.new)
      literals = Array(extra_secrets)
        .select { |s| s.is_a?(String) }
        .map(&:strip)
        .select { |s| s.bytesize >= 6 }
        .uniq
        .sort_by { |s| -s.bytesize }

      case input
      when String
        redact_string(input, literals)
      when Exception
        return "[Circular]" if ancestors.include?(input.object_id)

        ancestors.add(input.object_id)
        begin
          {
            "name" => input.class.name,
            "message" => redact_string(input.message.to_s, literals)
          }
        ensure
          ancestors.delete(input.object_id)
        end
      when Array
        return "[Circular]" if ancestors.include?(input.object_id)

        ancestors.add(input.object_id)
        begin
          input.map { |item| redact_secrets(item, extra_secrets: literals, ancestors: ancestors) }
        ensure
          ancestors.delete(input.object_id)
        end
      when Hash
        return "[Circular]" if ancestors.include?(input.object_id)

        ancestors.add(input.object_id)
        begin
          out = {}
          input.each do |k, v|
            key_str = k.to_s.strip
            out[k] =
              if SENSITIVE_KEY_RE.match?(key_str)
                "[REDACTED]"
              else
                redact_secrets(v, extra_secrets: literals, ancestors: ancestors)
              end
          end
          out
        ensure
          ancestors.delete(input.object_id)
        end
      else
        input
      end
    end

    def redact_string(raw, literals = [])
      out = raw.dup
      literals.each do |secret|
        out = out.gsub(secret, "[REDACTED]")
      end
      out = out.gsub(/\bBearer\s+[^\s"',;]+/i, "Bearer [REDACTED]")
      out = out.gsub(/\bBasic\s+[A-Za-z0-9+\/=._-]+/i, "Basic [REDACTED]")
      out = out.gsub(/\bdos_(?:sk|pk|whsec)_[A-Za-z0-9_.-]{4,}\b/i, "[REDACTED_DOS_KEY]")
      out = out.gsub(/\bv1=[0-9a-fA-F]{32,}\b/, "v1=[REDACTED_SIG]")
      out = out.gsub(/\bsha256=[0-9a-fA-F]{32,}\b/i, "sha256=[REDACTED_SIG]")
      out = out.gsub(
        /"(dos_api_key|dosApiKey|api_key|apiKey|access_token|accessToken|webhook_secret|webhookSecret|secret|token|password|authorization|x-api-key)"\s*:\s*"(?:[^"\\]|\\.)*"/i,
        '"\1":"[REDACTED]"'
      )
      out.gsub(
        /\b(dos_api_key|dosApiKey|api_key|apiKey|access_token|accessToken|webhook_secret|webhookSecret|secret|token|password|authorization)\s*=\s*[^\s&"',;]+/i,
        '\1=[REDACTED]'
      )
    end

    # Private / reserved IPv4 & IPv6 SSRF blocker (including IPv4-mapped IPv6 ::ffff:...).
    def private_or_blocked_ip?(raw_host)
      bare = raw_host.to_s.strip.downcase.gsub(/\A\[|\]\z/, "")
      return false if bare.empty?

      # Handle IPv4-mapped IPv6 like ::ffff:127.0.0.1 or ::ffff:7f00:1
      if bare.start_with?("::ffff:")
        mapped = bare.delete_prefix("::ffff:")
        if mapped.include?(".")
          begin
            v4 = IPAddr.new(mapped)
            return true unless v4.ipv4?

            return BLOCKED_IPV4_CIDRS.any? { |cidr| cidr.include?(v4) }
          rescue IPAddr::InvalidAddressError
            return true
          end
        end
        if (m = /\A([0-9a-f]{1,4}):([0-9a-f]{1,4})\z/i.match(mapped))
          hi = m[1].to_i(16)
          lo = m[2].to_i(16)
          dotted = "#{hi >> 8}.#{hi & 0xff}.#{lo >> 8}.#{lo & 0xff}"
          v4 = IPAddr.new(dotted)
          return BLOCKED_IPV4_CIDRS.any? { |cidr| cidr.include?(v4) }
        end
        return true
      end

      addr = IPAddr.new(bare)
      if addr.ipv4?
        BLOCKED_IPV4_CIDRS.any? { |cidr| cidr.include?(addr) }
      elsif addr.ipv6?
        BLOCKED_IPV6_CIDRS.any? { |cidr| cidr.include?(addr) }
      else
        true
      end
    rescue IPAddr::InvalidAddressError
      false
    end

    def loopback_host?(host)
      LOOPBACK_HOSTS.include?(host.to_s.strip.downcase)
    end

    # Validate DOS Legal Core REST v1 base URL against strict HTTPS allowlist & SSRF rules.
    def validate_api_base_url(raw_url = DEFAULT_API_BASE_URL, allow_loopback_http: false)
      unless raw_url.is_a?(String)
        raise SecurityError.new("DOS_LAW_BASE_URL must be a non-empty String.", code: "SSRF_BLOCKED")
      end

      trimmed = raw_url.strip
      if trimmed.empty? || trimmed.bytesize > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.match?(trimmed)
        raise SecurityError.new(
          "DOS_LAW_BASE_URL is empty, too long, or contains whitespace/control characters.",
          code: "SSRF_BLOCKED"
        )
      end

      if /(?:^|\/)\.\.(?:\/|$)/.match?(trimmed)
        raise SecurityError.new("DOS_LAW_BASE_URL must not contain path traversal segments.", code: "SSRF_BLOCKED")
      end

      begin
        uri = URI.parse(trimmed)
      rescue URI::InvalidURIError
        raise SecurityError.new("DOS_LAW_BASE_URL is not a valid URL.", code: "SSRF_BLOCKED")
      end

      unless uri.is_a?(URI::HTTP) || uri.is_a?(URI::HTTPS)
        raise SecurityError.new("SSRF guard: unsupported protocol '#{uri.scheme}'.", code: "SSRF_BLOCKED")
      end

      if uri.userinfo && !uri.userinfo.empty?
        raise SecurityError.new("DOS_LAW_BASE_URL must not contain embedded credentials.", code: "SSRF_BLOCKED")
      end
      if (uri.query && !uri.query.empty?) || (uri.fragment && !uri.fragment.empty?)
        raise SecurityError.new("DOS_LAW_BASE_URL must not include query parameters or fragments.", code: "SSRF_BLOCKED")
      end

      clean_path = uri.path.to_s.sub(/\/+\z/, "")
      if clean_path.include?("..")
        raise SecurityError.new("DOS_LAW_BASE_URL must not contain path traversal segments.", code: "SSRF_BLOCKED")
      end

      host = uri.host.to_s.downcase
      bare_host = host.gsub(/\A\[|\]\z/, "")

      if loopback_host?(host)
        unless allow_loopback_http
          raise SecurityError.new(
            "SSRF guard: loopback targets require explicit allow_loopback_http: true opt-in.",
            code: "SSRF_BLOCKED"
          )
        end
        unless clean_path == "/v1/law"
          raise SecurityError.new("SSRF guard: loopback DOS_LAW_BASE_URL path must be /v1/law.", code: "SSRF_BLOCKED")
        end

        port_part =
          if (uri.scheme == "http" && uri.port == 80) || (uri.scheme == "https" && uri.port == 443)
            ""
          else
            ":#{uri.port}"
          end
        return "#{uri.scheme}://#{uri.host}#{port_part}#{clean_path}"
      end

      unless uri.scheme == "https"
        raise SecurityError.new("SSRF guard: plain HTTP is forbidden for non-loopback targets.", code: "SSRF_BLOCKED")
      end

      if bare_host == "metadata.google.internal" ||
         bare_host.end_with?(".internal") ||
         bare_host.end_with?(".local") ||
         bare_host.end_with?(".localhost")
        raise SecurityError.new("SSRF guard: blocked internal hostname '#{host}'.", code: "SSRF_BLOCKED")
      end

      if private_or_blocked_ip?(bare_host)
        raise SecurityError.new("SSRF guard: blocked private or reserved IP address '#{bare_host}'.", code: "SSRF_BLOCKED")
      end

      unless ALLOWED_DOS_HOSTS.include?(host)
        raise SecurityError.new(
          "SSRF guard: host '#{host}' is not in DOS Legal Core allowlist (expected https://api.dos.ai/v1/law).",
          code: "SSRF_BLOCKED"
        )
      end

      if uri.port && uri.port != 443
        raise SecurityError.new("SSRF guard: non-default port is not allowed for DOS Legal Core API.", code: "SSRF_BLOCKED")
      end

      unless clean_path == "/v1/law"
        raise SecurityError.new("DOS_LAW_BASE_URL path must be /v1/law.", code: "SSRF_BLOCKED")
      end

      "https://#{host}#{clean_path}"
    end

    # Strictly allowlist canonical `https://dichvucong.gov.vn/...` DVCQG portal URLs.
    def sanitize_dvcqg_source_url(raw_url)
      return nil unless raw_url.is_a?(String)
      return nil if ASCII_CONTROL_RE.match?(raw_url)

      trimmed = raw_url.strip
      return nil if trimmed.empty? || trimmed.bytesize > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.match?(trimmed)
      return nil unless trimmed.start_with?(CANONICAL_DVCQG_ORIGIN)

      uri = URI.parse(trimmed)
      return nil unless uri.is_a?(URI::HTTPS)
      return nil unless uri.host.to_s.downcase == "dichvucong.gov.vn"
      return nil if uri.userinfo && !uri.userinfo.empty?
      return nil if uri.port && uri.port != 443

      trimmed
    rescue URI::InvalidURIError
      nil
    end

    def valid_dvcqg_source_url?(raw_url)
      !sanitize_dvcqg_source_url(raw_url).nil?
    end

    # Validate strict `https://` HS tariff source URL (no userinfo, no control chars, valid public host).
    def safe_hs_source_url?(raw_url)
      return false unless raw_url.is_a?(String)
      return false if raw_url.empty? || raw_url.bytesize > MAX_URL_LENGTH || ASCII_CONTROL_RE.match?(raw_url)

      trimmed = raw_url.strip
      return false if trimmed.empty? || CONTROL_OR_SPACE_RE.match?(trimmed)

      uri = URI.parse(trimmed)
      return false unless uri.is_a?(URI::HTTPS)

      host = uri.host.to_s.downcase
      bare_host = host.gsub(/\A\[|\]\z/, "")
      return false if bare_host.empty?
      return false if uri.userinfo && !uri.userinfo.empty?
      return false if loopback_host?(bare_host)
      return false if bare_host == "metadata.google.internal" ||
                      bare_host.end_with?(".internal", ".local", ".localhost")
      return false if /\A\d+\z/.match?(bare_host) # Reject decimal integer IP notation
      return false if private_or_blocked_ip?(bare_host)
      return false if uri.port && (uri.port < 1 || uri.port > 65_535)

      true
    rescue URI::InvalidURIError
      false
    end

    # Normalize raw Vietnam HS code (e.g., "8471.30.20") into 2, 4, 6, or 8 ASCII digits.
    def normalize_hs_code_input(raw)
      return nil unless raw.is_a?(String)
      return nil if raw.empty? || raw.include?("..")
      return nil unless HS_INPUT_CHARS_RE.match?(raw)

      normalized = raw.delete(". \t")
      HS_CANONICAL_DIGITS_RE.match?(normalized) ? normalized : nil
    end

    # Report whether regime is one of the 16 canonical preferential FTA tariff regimes.
    def hs_fta_regime?(regime)
      return false unless regime.is_a?(String)

      HS_FTA_REGIMES.include?(regime.strip.upcase)
    end

    # Validate DVCQG ProcedureCodeOrSlug: 1..200 ASCII [A-Za-z0-9._-], no "..".
    def valid_procedure_code_or_slug?(raw)
      return false unless raw.is_a?(String)

      trimmed = raw.strip
      return false if trimmed.empty? || trimmed.bytesize > 200 || trimmed.include?("..")

      PROCEDURE_CODE_OR_SLUG_RE.match?(trimmed)
    end

    # Detect whether doc_uri, doc_number, or doc_type refers to a non-operative VBHN text.
    def consolidated_legal_doc_ref?(doc_uri: nil, doc_number: nil, doc_type: nil)
      if doc_type.is_a?(String) && VBHN_DOC_TYPES.include?(doc_type.strip.downcase)
        return true
      end
      if doc_uri.is_a?(String) && VBHN_URI_PREFIX_RE.match?(doc_uri.strip)
        return true
      end
      if doc_number.is_a?(String) && VBHN_DOC_NUMBER_RE.match?(doc_number.strip)
        return true
      end

      false
    end

    # Strict ASCII Vietnamese MST/CCCD tax code validation (10, 10-3 branch, or 12 digits).
    def valid_tax_code?(tax_code)
      return false unless tax_code.is_a?(String)

      TAX_CODE_RE.match?(tax_code.strip)
    end

    # Strict ISO date validation (YYYY-MM-DD) checking calendar validity.
    def normalize_iso_date(raw_date)
      return nil unless raw_date.is_a?(String)

      trimmed = raw_date.strip
      m = ISO_DATE_RE.match(trimmed)
      return nil unless m

      year = m[1].to_i
      month = m[2].to_i
      day = m[3].to_i
      return nil if month < 1 || month > 12 || day < 1 || day > 31

      Time.utc(year, month, day).strftime("%Y-%m-%d") == trimmed ? trimmed : nil
    rescue ArgumentError
      nil
    end

    # Stream-read an IO with a strict byte ceiling, raising PayloadTooLargeError (413)
    # without buffering unbounded data into memory.
    def read_bounded_io(io, max_bytes: DEFAULT_MAX_PAYLOAD_BYTES)
      raise ArgumentError, "max_bytes must be >= 1" unless max_bytes.is_a?(Integer) && max_bytes >= 1
      return "".b if io.nil?

      chunks = []
      total = 0
      limit = max_bytes + 1

      while total < limit
        remaining = limit - total
        chunk_size = remaining < 16_384 ? remaining : 16_384
        chunk = io.read(chunk_size)
        break if chunk.nil? || chunk.empty?

        bin = chunk.b
        total += bin.bytesize
        if total > max_bytes
          raise PayloadTooLargeError.new(max_bytes: max_bytes, received_bytes: total)
        end
        chunks << bin
      end

      chunks.join
    end

    # Hardened outbound JSON request to DOS Legal Core REST API (pre-HTTP leak guard,
    # strict allowlist, zero redirects, bounded response body, secret redaction).
    def http_json_request(
      path:,
      api_key:,
      method: :get,
      base_url: DEFAULT_API_BASE_URL,
      body: nil,
      allow_loopback_http: false,
      timeout_seconds: DEFAULT_TIMEOUT_SECONDS,
      max_response_bytes: DEFAULT_MAX_RESPONSE_BYTES
    )
      validated_base = validate_api_base_url(base_url, allow_loopback_http: allow_loopback_http)
      clean_path = path.to_s.start_with?("/") ? path.to_s : "/#{path}"
      if CONTROL_OR_SPACE_RE.match?(clean_path) || clean_path.include?("..")
        raise SecurityError.new("Outbound API path must not contain traversal or control characters.", code: "SSRF_BLOCKED")
      end
      full_url = "#{validated_base}#{clean_path}"

      if contains_dos_api_key?(full_url) || (!body.nil? && contains_dos_api_key?(body))
        return {
          "ok" => false,
          "status" => nil,
          "error" => {
            "code" => "PRE_HTTP_SECRET_LEAK_BLOCKED",
            "message" => "Blocked outbound request: dos_sk_ API key must never appear in URL or JSON body."
          },
          "data" => nil
        }
      end

      uri = URI.parse(full_url)
      http = Net::HTTP.new(uri.host, uri.port)
      http.use_ssl = (uri.scheme == "https")
      http.verify_mode = OpenSSL::SSL::VERIFY_PEER if http.use_ssl?
      http.open_timeout = timeout_seconds
      http.read_timeout = timeout_seconds
      http.max_retries = 0 if http.respond_to?(:max_retries=)

      req_class = method.to_sym == :post ? Net::HTTP::Post : Net::HTTP::Get
      req = req_class.new(uri.request_uri)
      req["Accept"] = "application/json"
      req["User-Agent"] = DosLawRails::USER_AGENT
      req["Authorization"] = "Bearer #{api_key}" if api_key.is_a?(String) && !api_key.strip.empty?
      unless body.nil?
        req["Content-Type"] = "application/json"
        req.body = JSON.generate(body)
      end

      raw_body = +"".b
      status_code = nil

      http.start do |conn|
        conn.request(req) do |res|
          raw_body.clear
          status_code = res.code.to_i
          if status_code >= 300 && status_code < 400
            return {
              "ok" => false,
              "status" => status_code,
              "error" => {
                "code" => "UPSTREAM_REDIRECT_BLOCKED",
                "message" => "Upstream HTTP redirect (#{status_code}) is blocked by SSRF guard."
              },
              "data" => nil
            }
          end

          declared_len = res["Content-Length"]
          if declared_len && /\A\d+\z/.match?(declared_len.strip) && declared_len.to_i > max_response_bytes
            return {
              "ok" => false,
              "status" => status_code,
              "error" => {
                "code" => "UPSTREAM_RESPONSE_TOO_LARGE",
                "message" => "Upstream response exceeded maximum size of #{max_response_bytes} bytes."
              },
              "data" => nil
            }
          end

          res.read_body do |chunk|
            raw_body << chunk.b
            if raw_body.bytesize > max_response_bytes
              return {
                "ok" => false,
                "status" => status_code,
                "error" => {
                  "code" => "UPSTREAM_RESPONSE_TOO_LARGE",
                  "message" => "Upstream response exceeded maximum size of #{max_response_bytes} bytes."
                },
                "data" => nil
              }
            end
          end
        end
      end

      parsed =
        begin
          raw_body.empty? ? nil : JSON.parse(raw_body.force_encoding("UTF-8"))
        rescue JSON::ParserError
          nil
        end

      if status_code < 200 || status_code >= 300
        raw_err = parsed.is_a?(Hash) ? parsed["error"] : nil
        err_code =
          if raw_err.is_a?(Hash) && raw_err["code"].is_a?(String)
            raw_err["code"]
          else
            "UPSTREAM_HTTP_#{status_code}"
          end
        err_msg =
          if raw_err.is_a?(Hash)
            raw_err["message"]
          elsif raw_err.is_a?(String)
            raw_err
          elsif parsed.is_a?(Hash)
            parsed["message"]
          end
        return {
          "ok" => false,
          "status" => status_code,
          "error" => {
            "code" => err_code,
            "message" => redact_secrets((err_msg || "HTTP #{status_code}").to_s, extra_secrets: [api_key])
          },
          "data" => nil
        }
      end

      unless parsed.is_a?(Hash)
        return {
          "ok" => false,
          "status" => status_code,
          "error" => {
            "code" => "UPSTREAM_INVALID_JSON",
            "message" => "Upstream returned non-JSON object response."
          },
          "data" => nil
        }
      end

      { "ok" => true, "status" => status_code, "error" => nil, "data" => parsed }
    rescue SecurityError => e
      {
        "ok" => false,
        "status" => status_code,
        "error" => {
          "code" => e.code,
          "message" => redact_secrets(e.message.to_s, extra_secrets: [api_key])
        },
        "data" => nil
      }
    rescue StandardError => e
      {
        "ok" => false,
        "status" => status_code,
        "error" => {
          "code" => "UPSTREAM_NETWORK_ERROR",
          "message" => redact_secrets(e.message.to_s, extra_secrets: [api_key])
        },
        "data" => nil
      }
    end
  end
end
