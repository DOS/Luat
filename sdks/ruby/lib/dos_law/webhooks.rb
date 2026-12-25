# frozen_string_literal: true

require "json"
require "openssl"
require "securerandom"

module DosLaw
  # Legal Watch v1 HMAC-SHA256 webhook payload signer, constant-time verifier,
  # and event payload parser with ±300s replay protection.
  module Webhooks
    HEADER_TIMESTAMP = "X-DOS-Legal-Timestamp"
    HEADER_DELIVERY_ID = "X-DOS-Legal-Delivery-Id"
    HEADER_SIGNATURE = "X-DOS-Legal-Signature"

    DEFAULT_TOLERANCE_SECONDS = 300
    MIN_WEBHOOK_SECRET_LENGTH = 16

    SIGNATURE_PREFIX = "v1="
    HEX_64_PATTERN = /\A[0-9a-f]{64}\z/
    INTEGER_PATTERN = /\A[0-9]+\z/
    UUID_PATTERN = /\A[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z/i

    module_function

    # Compute `v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>`.
    def compute_webhook_signature(secret, timestamp_sec, raw_body)
      payload = "#{timestamp_sec}.".b + raw_body.to_s.b
      digest = OpenSSL::HMAC.hexdigest("SHA256", secret.to_s.b, payload)
      "#{SIGNATURE_PREFIX}#{digest}"
    end

    # Sign a raw Legal Watch JSON payload using HMAC-SHA256 v1.
    def sign_webhook_payload(secret, raw_body, timestamp_sec: nil, delivery_id: nil)
      if !secret.is_a?(String) || secret.bytesize < MIN_WEBHOOK_SECRET_LENGTH
        raise ArgumentError, "Webhook signing secret must be at least #{MIN_WEBHOOK_SECRET_LENGTH} characters."
      end

      ts = timestamp_sec.nil? ? Time.now.to_i : timestamp_sec.to_i
      raise ArgumentError, "Invalid webhook timestamp: #{ts}" if ts <= 0

      deliv =
        if delivery_id.nil? || delivery_id.to_s.empty?
          SecureRandom.uuid
        else
          unless UUID_PATTERN.match?(delivery_id.to_s)
            raise ArgumentError, "Webhook delivery_id must be a valid UUID."
          end

          delivery_id.to_s
        end

      signature = compute_webhook_signature(secret, ts, raw_body)

      {
        timestamp_sec: ts,
        delivery_id: deliv,
        signature: signature,
        headers: {
          HEADER_TIMESTAMP => ts.to_s,
          HEADER_DELIVERY_ID => deliv,
          HEADER_SIGNATURE => signature,
        },
      }
    end

    # Verify `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, and `X-DOS-Legal-Signature`
    # using constant-time comparison and configurable replay tolerance (default ±300s).
    def verify_webhook_signature(
      secret,
      raw_body,
      headers,
      tolerance_seconds: DEFAULT_TOLERANCE_SECONDS,
      now_seconds: nil
    )
      if !secret.is_a?(String) || secret.bytesize < MIN_WEBHOOK_SECRET_LENGTH
        return {
          valid: false,
          code: Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
          reason: "invalid_or_missing_secret",
        }
      end

      hdrs = headers.is_a?(Hash) ? headers : {}

      ts_ok, raw_ts, ts_err = extract_single_header(hdrs, HEADER_TIMESTAMP)
      unless ts_ok
        return { valid: false, code: Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID, reason: ts_err }
      end

      deliv_ok, raw_deliv, deliv_err = extract_single_header(hdrs, HEADER_DELIVERY_ID)
      unless deliv_ok
        return { valid: false, code: Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID, reason: deliv_err }
      end

      sig_ok, raw_sig, sig_err = extract_single_header(hdrs, HEADER_SIGNATURE)
      unless sig_ok
        return { valid: false, code: Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID, reason: sig_err }
      end

      ts_str = raw_ts.to_s.strip
      delivery_id = raw_deliv.to_s.strip
      signature = raw_sig.to_s.strip

      if ts_str.empty?
        return {
          valid: false,
          code: Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
          reason: "missing_timestamp_header",
        }
      end
      if delivery_id.empty?
        return {
          valid: false,
          code: Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
          reason: "missing_delivery_id_header",
        }
      end
      unless UUID_PATTERN.match?(delivery_id)
        return {
          valid: false,
          code: Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
          reason: "invalid_delivery_id_uuid",
        }
      end
      if signature.empty?
        return {
          valid: false,
          code: Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
          reason: "missing_signature_header",
        }
      end
      unless INTEGER_PATTERN.match?(ts_str)
        return {
          valid: false,
          code: Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
          reason: "invalid_timestamp_format",
        }
      end

      timestamp = ts_str.to_i
      if timestamp <= 0
        return {
          valid: false,
          code: Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
          reason: "invalid_timestamp_value",
        }
      end

      if !tolerance_seconds.is_a?(Integer) || tolerance_seconds < 0
        return {
          valid: false,
          delivery_id: delivery_id,
          timestamp: timestamp,
          code: Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
          reason: "invalid_tolerance_parameters",
        }
      end

      now = now_seconds.nil? ? Time.now.to_i : now_seconds.to_i
      if (now - timestamp).abs > tolerance_seconds
        return {
          valid: false,
          delivery_id: delivery_id,
          timestamp: timestamp,
          code: Constants::ERR_CODE_WEBHOOK_REPLAY_EXPIRED,
          reason: "timestamp_outside_tolerance",
        }
      end

      unless signature.start_with?(SIGNATURE_PREFIX)
        return {
          valid: false,
          delivery_id: delivery_id,
          timestamp: timestamp,
          code: Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
          reason: "invalid_signature_version",
        }
      end

      provided_hex = signature[SIGNATURE_PREFIX.length..]
      unless HEX_64_PATTERN.match?(provided_hex)
        return {
          valid: false,
          delivery_id: delivery_id,
          timestamp: timestamp,
          code: Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
          reason: "invalid_signature_format",
        }
      end

      payload = "#{timestamp}.".b + raw_body.to_s.b
      expected_mac = OpenSSL::HMAC.digest("SHA256", secret.b, payload)
      provided_mac = [provided_hex].pack("H*")

      unless secure_compare(expected_mac, provided_mac)
        return {
          valid: false,
          delivery_id: delivery_id,
          timestamp: timestamp,
          code: Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
          reason: "signature_mismatch",
        }
      end

      {
        valid: true,
        delivery_id: delivery_id,
        timestamp: timestamp,
      }
    end

    # Assert that a webhook delivery has a valid HMAC-SHA256 signature and timestamp,
    # returning `{ delivery_id: String, timestamp: Integer }` or raising `DosLaw::ApiError`.
    def assert_valid_webhook_signature!(
      secret,
      raw_body,
      headers,
      tolerance_seconds: DEFAULT_TOLERANCE_SECONDS,
      now_seconds: nil
    )
      result = verify_webhook_signature(
        secret,
        raw_body,
        headers,
        tolerance_seconds: tolerance_seconds,
        now_seconds: now_seconds
      )

      if !result[:valid] || result[:delivery_id].nil? || result[:timestamp].nil?
        code = result[:code] || Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID
        reason = result[:reason] || "invalid_signature"
        details = { "reason" => reason }
        details["deliveryId"] = result[:delivery_id] if result[:delivery_id]
        details["timestamp"] = result[:timestamp] if result[:timestamp]

        raise ApiError.new(
          "Webhook signature verification failed (#{code}): #{reason}",
          http_status: 401,
          error_code: code,
          details: details
        )
      end

      {
        delivery_id: result[:delivery_id],
        timestamp: result[:timestamp],
      }
    end

    # Decode and validate a Legal Watch / Business Risk webhook JSON payload.
    def parse_webhook_event(raw_body)
      decoded = begin
        JSON.parse(raw_body.to_s)
      rescue JSON::ParserError => e
        raise ArgumentError, "Invalid webhook event JSON: #{e.message}"
      end

      unless decoded.is_a?(Hash)
        raise ArgumentError, "Webhook event payload must be a JSON object."
      end

      event_type = decoded["event_type"]
      delivery_id = decoded["delivery_id"]
      occurred_at = decoded["occurred_at"]

      if !event_type.is_a?(String) || event_type.empty? ||
         !delivery_id.is_a?(String) || delivery_id.empty? ||
         !occurred_at.is_a?(String) || occurred_at.empty?
        raise ArgumentError, "Webhook event missing required event_type, delivery_id, or occurred_at."
      end

      unless Constants::WEBHOOK_EVENT_TYPES.include?(event_type)
        raise ArgumentError, "Unknown webhook event_type: #{event_type}"
      end

      decoded
    end

    # Constant-time byte comparison using OpenSSL.fixed_length_secure_compare
    # with pure byte-XOR fallback.
    def secure_compare(a, b)
      return false unless a.is_a?(String) && b.is_a?(String)

      ab = a.b
      bb = b.b
      return false unless ab.bytesize == bb.bytesize

      if OpenSSL.respond_to?(:fixed_length_secure_compare)
        OpenSSL.fixed_length_secure_compare(ab, bb)
      else
        diff = 0
        ab.bytesize.times { |i| diff |= ab.getbyte(i) ^ bb.getbyte(i) }
        diff == 0
      end
    end

    def extract_single_header(headers, target_name)
      lower_target = target_name.downcase
      values = []

      headers.each do |k, v|
        next unless k.to_s.downcase == lower_target
        next if v.nil?

        if v.is_a?(Array)
          v.each { |item| values << item.to_s unless item.nil? }
        else
          values << v.to_s
        end
      end

      return [false, nil, "duplicate_#{lower_target}_header"] if values.length > 1
      return [true, nil, nil] if values.empty?
      return [false, nil, "duplicate_#{lower_target}_header"] if values[0].include?(",")

      [true, values[0], nil]
    end
    private_class_method :extract_single_header
  end
end
