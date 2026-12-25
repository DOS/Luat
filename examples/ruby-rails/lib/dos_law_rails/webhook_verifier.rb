# frozen_string_literal: true

# Apache-2.0 — Constant-Time HMAC-SHA256 Legal Watch Webhook Verifier

require "json"
require "openssl"
require "securerandom"

module DosLawRails
  # Fail-closed verifier and signer for DOS Legal Watch & Business Risk v1 webhooks.
  #
  # Canonical signing scheme:
  #   X-DOS-Legal-Signature: v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>
  #
  # Security invariants:
  # - Constant-time digest comparison via `OpenSSL.fixed_length_secure_compare`
  # - ±300s timestamp replay window (configurable)
  # - Strict rejection of missing, malformed, duplicate, or comma-joined headers
  # - Mandatory header-to-body `delivery_id` UUID binding (prevents header swap replay)
  # - Supports all 4 canonical `WebhookEvent` discriminated union branches (7 event types)
  class DosLawWebhookVerifier
    HEADER_TIMESTAMP = "X-DOS-Legal-Timestamp"
    HEADER_DELIVERY_ID = "X-DOS-Legal-Delivery-Id"
    HEADER_SIGNATURE = "X-DOS-Legal-Signature"

    DEFAULT_TOLERANCE_SECONDS = 300
    MIN_SECRET_LENGTH = Security::MIN_SECRET_LENGTH
    SIGNATURE_PREFIX = "v1="

    UUID_RE = /\A[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z/i
    POSITIVE_INT_RE = /\A[1-9]\d*\z/
    HEX_64_RE = /\A[0-9a-f]{64}\z/

    # All 7 canonical event types across the 4 branches of specs/webhook-events.schema.json
    EVENT_BRANCHES = {
      "legal.obligation.impacted" => "ObligationImpactedWebhookEvent",
      "legal.document.published" => "StandardLegalWebhookEvent",
      "legal.document.amended" => "StandardLegalWebhookEvent",
      "legal.document.repealed" => "StandardLegalWebhookEvent",
      "legal.wiki.stale" => "StandardLegalWebhookEvent",
      "business.risk.detected" => "BusinessRiskDetectedWebhookEvent",
      "business.status.changed" => "BusinessStatusChangedWebhookEvent"
    }.freeze

    WEBHOOK_EVENT_TYPES = EVENT_BRANCHES.keys.freeze

    EVENT_ACTIONS = {
      "legal.document.published" => "index_new_legal_document",
      "legal.document.amended" => "invalidate_law_cache_and_recheck",
      "legal.document.repealed" => "flag_repealed_citations",
      "legal.wiki.stale" => "refresh_legal_wiki_cache",
      "legal.obligation.impacted" => "reassess_compliance_obligations",
      "business.risk.detected" => "hold_vendor_payments_for_review",
      "business.status.changed" => "audit_vendor_tax_status"
    }.freeze

    attr_reader :tolerance_seconds, :allowed_event_types

    def initialize(
      secret:,
      tolerance_seconds: DEFAULT_TOLERANCE_SECONDS,
      allowed_event_types: WEBHOOK_EVENT_TYPES,
      clock: nil
    )
      @secret = Security.assert_strong_secret(secret, label: "DOS Legal Watch webhook secret")
      unless tolerance_seconds.is_a?(Integer) && tolerance_seconds >= 0
        raise ArgumentError, "tolerance_seconds must be an Integer >= 0, got #{tolerance_seconds.inspect}"
      end

      @tolerance_seconds = tolerance_seconds
      @allowed_event_types = Array(allowed_event_types).map(&:to_s).freeze
      @clock = clock || -> { Time.now.to_i }
    end

    # Redact webhook signing secret from debug output and backtraces.
    def inspect
      "#<#{self.class.name} secret=[REDACTED] tolerance_seconds=#{@tolerance_seconds} allowed_event_types=#{@allowed_event_types.length}>"
    end
    alias to_s inspect

    def verify(raw_body:, headers:, now: nil)
      self.class.verify_signature(
        secret: @secret,
        raw_body: raw_body,
        headers: headers,
        tolerance_seconds: @tolerance_seconds,
        allowed_event_types: @allowed_event_types,
        now: now.nil? ? @clock.call : now
      )
    end

    def sign(raw_body, timestamp: nil, delivery_id: nil)
      self.class.sign_payload(
        @secret,
        raw_body,
        timestamp: timestamp.nil? ? @clock.call : timestamp,
        delivery_id: delivery_id
      )
    end

    class << self
      # Compute `v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>`.
      def compute_signature(secret, timestamp, raw_body)
        ts_str = timestamp.to_s
        raise ArgumentError, "Webhook timestamp must be a positive integer." unless POSITIVE_INT_RE.match?(ts_str)

        payload = "#{ts_str}.".b + raw_body.to_s.b
        SIGNATURE_PREFIX + OpenSSL::HMAC.hexdigest("SHA256", secret.to_s.b, payload)
      end

      # Sign a raw JSON payload and build canonical `X-DOS-Legal-*` headers.
      def sign_payload(secret, raw_body, timestamp: nil, delivery_id: nil)
        valid_secret = Security.assert_strong_secret(secret, label: "DOS Legal Watch webhook secret")
        ts = timestamp.nil? ? Time.now.to_i : Integer(timestamp)
        raise ArgumentError, "Invalid webhook timestamp: #{ts}" unless ts.positive?

        id =
          if delivery_id.nil? || delivery_id.to_s.strip.empty?
            SecureRandom.uuid
          else
            candidate = delivery_id.to_s.strip
            raise ArgumentError, "Webhook delivery_id must be a valid UUID." unless UUID_RE.match?(candidate)

            candidate
          end

        signature = compute_signature(valid_secret, ts, raw_body)
        {
          timestamp: ts,
          delivery_id: id,
          signature: signature,
          headers: {
            HEADER_TIMESTAMP => ts.to_s,
            HEADER_DELIVERY_ID => id,
            HEADER_SIGNATURE => signature
          }
        }
      end

      # True constant-time byte comparison via OpenSSL.fixed_length_secure_compare.
      def constant_time_equal?(a, b)
        return false unless a.is_a?(String) && b.is_a?(String)

        ba = a.b
        bb = b.b
        return false unless ba.bytesize == bb.bytesize && ba.bytesize.positive?

        OpenSSL.fixed_length_secure_compare(ba, bb)
      end

      # Verify headers, ±300s timestamp window, constant-time HMAC-SHA256 signature,
      # JSON event envelope, and header-to-body `delivery_id` binding (fail-closed).
      def verify_signature(
        secret:,
        raw_body:,
        headers:,
        tolerance_seconds: DEFAULT_TOLERANCE_SECONDS,
        allowed_event_types: WEBHOOK_EVENT_TYPES,
        now: nil
      )
        begin
          valid_secret = Security.assert_strong_secret(secret, label: "DOS Legal Watch webhook secret")
        rescue ArgumentError
          return failure(401, "WEBHOOK_SIGNATURE_INVALID", "invalid_or_missing_secret", "Webhook signing secret is missing or invalid.")
        end

        unless tolerance_seconds.is_a?(Integer) && tolerance_seconds >= 0
          return failure(401, "WEBHOOK_SIGNATURE_INVALID", "invalid_tolerance_parameters", "Invalid replay tolerance configuration.")
        end

        unless raw_body.is_a?(String)
          return failure(400, "INVALID_WEBHOOK_PAYLOAD", "invalid_raw_body", "Webhook raw body must be a String.")
        end

        ts_ok, raw_ts, ts_err = extract_single_header(headers, HEADER_TIMESTAMP)
        return failure(401, "WEBHOOK_SIGNATURE_INVALID", ts_err, "Duplicate or invalid X-DOS-Legal-Timestamp header.") unless ts_ok

        id_ok, raw_delivery_id, id_err = extract_single_header(headers, HEADER_DELIVERY_ID)
        return failure(401, "WEBHOOK_SIGNATURE_INVALID", id_err, "Duplicate or invalid X-DOS-Legal-Delivery-Id header.") unless id_ok

        sig_ok, raw_sig, sig_err = extract_single_header(headers, HEADER_SIGNATURE)
        return failure(401, "WEBHOOK_SIGNATURE_INVALID", sig_err, "Duplicate or invalid X-DOS-Legal-Signature header.") unless sig_ok

        ts_str = raw_ts.to_s.strip
        delivery_id = raw_delivery_id.to_s.strip
        signature = raw_sig.to_s.strip

        return failure(401, "WEBHOOK_SIGNATURE_INVALID", "missing_timestamp_header", "Missing X-DOS-Legal-Timestamp header.") if ts_str.empty?
        return failure(401, "WEBHOOK_SIGNATURE_INVALID", "missing_delivery_id_header", "Missing X-DOS-Legal-Delivery-Id header.") if delivery_id.empty?
        return failure(401, "WEBHOOK_SIGNATURE_INVALID", "invalid_delivery_id_uuid", "X-DOS-Legal-Delivery-Id must be a valid UUID.") unless UUID_RE.match?(delivery_id)
        return failure(401, "WEBHOOK_SIGNATURE_INVALID", "missing_signature_header", "Missing X-DOS-Legal-Signature header.") if signature.empty?
        return failure(401, "WEBHOOK_SIGNATURE_INVALID", "invalid_timestamp_format", "X-DOS-Legal-Timestamp must be a positive Unix epoch integer.") unless POSITIVE_INT_RE.match?(ts_str)

        timestamp = ts_str.to_i
        current_now = now.nil? ? Time.now.to_i : (now.is_a?(Time) ? now.to_i : Integer(now))
        if (current_now - timestamp).abs > tolerance_seconds
          return failure(
            401,
            "WEBHOOK_REPLAY_EXPIRED",
            "timestamp_outside_tolerance",
            "Webhook timestamp is outside the ±#{tolerance_seconds}s replay tolerance window."
          )
        end

        unless signature.start_with?(SIGNATURE_PREFIX)
          return failure(401, "WEBHOOK_SIGNATURE_INVALID", "invalid_signature_version", "Webhook signature must use v1= prefix.")
        end

        provided_hex = signature.delete_prefix(SIGNATURE_PREFIX)
        unless HEX_64_RE.match?(provided_hex)
          return failure(401, "WEBHOOK_SIGNATURE_INVALID", "invalid_signature_format", "Webhook signature must contain 64 lowercase hex characters.")
        end

        expected_mac = OpenSSL::HMAC.digest("SHA256", valid_secret.b, "#{timestamp}.".b + raw_body.b)
        provided_mac = [provided_hex].pack("H*")
        unless constant_time_equal?(expected_mac, provided_mac)
          return failure(401, "WEBHOOK_SIGNATURE_INVALID", "signature_mismatch", "Webhook HMAC-SHA256 signature verification failed.")
        end

        event = parse_event(raw_body)
        return failure(400, "INVALID_WEBHOOK_PAYLOAD", event[:reason], event[:message]) unless event[:ok]

        parsed = event[:event]
        body_delivery_id = parsed["delivery_id"].to_s.strip
        if body_delivery_id.downcase != delivery_id.downcase
          return failure(
            401,
            "WEBHOOK_SIGNATURE_INVALID",
            "delivery_id_mismatch",
            "X-DOS-Legal-Delivery-Id header does not match signed JSON payload delivery_id."
          )
        end

        event_type = parsed["event_type"].to_s
        unless allowed_event_types.include?(event_type)
          return failure(400, "UNSUPPORTED_EVENT_TYPE", "unsupported_event_type", "Unsupported webhook event_type: #{event_type}")
        end

        {
          valid: true,
          status: 200,
          delivery_id: delivery_id,
          timestamp: timestamp,
          event: parsed,
          event_type: event_type,
          branch: EVENT_BRANCHES[event_type],
          action: EVENT_ACTIONS.fetch(event_type, "process_legal_watch_event")
        }
      end

      def parse_event(raw_body)
        utf8_body = raw_body.dup.force_encoding("UTF-8")
        unless utf8_body.valid_encoding?
          return { ok: false, reason: "invalid_utf8", message: "Webhook payload is not valid UTF-8." }
        end

        decoded = JSON.parse(utf8_body)
        unless decoded.is_a?(Hash)
          return { ok: false, reason: "payload_not_object", message: "Webhook event payload must be a JSON object." }
        end

        %w[event_type delivery_id occurred_at].each do |req_key|
          val = decoded[req_key]
          unless val.is_a?(String) && !val.strip.empty?
            return {
              ok: false,
              reason: "missing_required_field",
              message: "Webhook event missing required #{req_key}."
            }
          end
        end

        { ok: true, event: decoded }
      rescue JSON::ParserError
        { ok: false, reason: "invalid_json", message: "Webhook event payload is not valid JSON." }
      end

      private

      def failure(status, code, reason, message)
        {
          valid: false,
          status: status,
          code: code,
          reason: reason,
          message: message
        }
      end

      # Case-insensitive single-header lookup supporting both standard HTTP header
      # hashes (`X-DOS-Legal-Timestamp`) and Rack `env` hashes (`HTTP_X_DOS_LEGAL_TIMESTAMP`).
      def extract_single_header(headers, target_name)
        return [true, nil, nil] unless headers.is_a?(Hash)

        lower_target = target_name.downcase
        rack_target = "http_#{lower_target.tr('-', '_')}"
        values = []

        headers.each do |k, v|
          next if v.nil?

          key_norm = k.to_s.downcase
          next unless key_norm == lower_target || key_norm == rack_target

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
    end
  end

  WebhookVerifier = DosLawWebhookVerifier
end
