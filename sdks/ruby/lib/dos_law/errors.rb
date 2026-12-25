# frozen_string_literal: true

module DosLaw
  # Base error class for all DOS Legal SDK exceptions.
  class Error < StandardError; end

  # Structured exception raised by DOS Legal REST v1, Streamable HTTP MCP 2025-03-26,
  # and Webhook signature verification helpers, with automatic secret redaction.
  class ApiError < Error
    attr_reader :http_status, :error_code, :request_id, :retry_after_seconds, :details

    BEARER_PATTERN = /(Bearer\s+)[A-Za-z0-9._-]+/i
    DOS_KEY_PATTERN = /dos_sk_[A-Za-z0-9_-]{4,}/
    HEADER_SECRET_PATTERN = /((?:authorization|x-api-key)\s*[:=]\s*)(?:Bearer\s+)?[^\s,;]+/i

    def initialize(
      message,
      http_status: 0,
      error_code: nil,
      request_id: nil,
      retry_after_seconds: nil,
      details: {},
      redact_secrets: []
    )
      secrets = Array(redact_secrets).compact.map(&:to_s).reject(&:empty?)
      safe_message = self.class.sanitize_string(message.to_s, secrets)
      safe_details = self.class.sanitize_value(details || {}, secrets)

      super(safe_message)

      @http_status = http_status.to_i
      @error_code =
        if error_code && !error_code.to_s.empty?
          self.class.sanitize_string(error_code.to_s, secrets)
        end
      @request_id =
        if request_id && !request_id.to_s.strip.empty?
          self.class.sanitize_string(request_id.to_s.strip, secrets)
        end
      @retry_after_seconds = retry_after_seconds.nil? ? nil : retry_after_seconds.to_i
      @details = safe_details
    end

    def known_error_code?
      !@error_code.nil? && Constants::LAW_ERROR_CODES.include?(@error_code)
    end

    def rate_limited?
      @http_status == 429 || @error_code == Constants::ERR_CODE_RATE_LIMITED
    end

    def unauthorized?
      @http_status == 401 || @error_code == Constants::ERR_CODE_UNAUTHORIZED
    end

    def not_found?
      @http_status == 404 || @error_code == Constants::ERR_CODE_NOT_FOUND
    end

    # Scrub API keys, Bearer tokens, and explicit secrets from error strings.
    # Safely scrubs invalid UTF-8 / binary byte sequences before applying regexes.
    def self.sanitize_string(value, extra_secrets = [])
      sanitized = value.to_s.dup
      if sanitized.encoding == Encoding::ASCII_8BIT
        sanitized = sanitized.force_encoding(Encoding::UTF_8)
      elsif sanitized.encoding != Encoding::UTF_8
        sanitized = sanitized.encode(Encoding::UTF_8, invalid: :replace, undef: :replace, replace: "\uFFFD")
      end
      sanitized = sanitized.scrub("\uFFFD") unless sanitized.valid_encoding?

      Array(extra_secrets).each do |secret|
        next if secret.nil? || secret.empty?

        safe_secret = secret.to_s.encode(Encoding::UTF_8, invalid: :replace, undef: :replace, replace: "\uFFFD")
        sanitized = sanitized.gsub(safe_secret, "[REDACTED]") if sanitized.include?(safe_secret)
      end

      sanitized = sanitized.gsub(BEARER_PATTERN, '\1[REDACTED]')
      sanitized = sanitized.gsub(DOS_KEY_PATTERN, "dos_sk_[REDACTED]")
      sanitized.gsub(HEADER_SECRET_PATTERN, '\1[REDACTED]')
    end

    # Recursively scrub secrets from structured error details.
    def self.sanitize_value(value, extra_secrets = [])
      case value
      when String
        sanitize_string(value, extra_secrets)
      when Hash
        value.each_with_object({}) do |(k, v), out|
          safe_key = k.is_a?(String) ? sanitize_string(k, extra_secrets) : k
          out[safe_key] = sanitize_value(v, extra_secrets)
        end
      when Array
        value.map { |item| sanitize_value(item, extra_secrets) }
      else
        value
      end
    end
  end
end
