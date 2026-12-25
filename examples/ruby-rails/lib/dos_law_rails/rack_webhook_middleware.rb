# frozen_string_literal: true

# Apache-2.0 — Drop-in Rack Middleware for DOS Legal Watch HMAC-SHA256 Webhooks

require "json"
require "securerandom"
require "stringio"

module DosLawRails
  # Standard Rack-compatible middleware (`call(env)` -> `[status, headers, body]`)
  # requiring zero external gems. Works directly in Ruby on Rails, Sinatra, Hanami,
  # or pure Rack applications.
  #
  # Security flow (strictly fail-closed):
  # 1. Intercepts only configured webhook path (default `/webhooks/dos-legal`).
  # 2. Enforces HTTP `POST` (`405 METHOD_NOT_ALLOWED`).
  # 3. Enforces strict `Content-Length` pre-check and streaming byte ceiling (`413 PAYLOAD_TOO_LARGE`).
  # 4. Verifies constant-time `HMAC-SHA256`, ±300s timestamp window, JSON envelope,
  #    and header-to-body `delivery_id` binding (`401` / `400`).
  # 5. Atomically acquires `delivery_id` in-flight lock in `WebhookReplayCache` (`409` duplicate / `503` saturated).
  # 6. Injects verified event into `env["dos_law.webhook_event"]` and rewinds `rack.input`.
  # 7. Releases `delivery_id` on downstream exception or 5xx so legitimate retries recover.
  class RackWebhookMiddleware
    DEFAULT_PATH = "/webhooks/dos-legal"
    DEFAULT_MAX_PAYLOAD_BYTES = Security::DEFAULT_MAX_PAYLOAD_BYTES

    ENV_EVENT_KEY = "dos_law.webhook_event"
    ENV_DELIVERY_ID_KEY = "dos_law.webhook_delivery_id"
    ENV_TIMESTAMP_KEY = "dos_law.webhook_timestamp"
    ENV_BRANCH_KEY = "dos_law.webhook_branch"
    ENV_ACTION_KEY = "dos_law.webhook_action"
    ENV_RAW_BODY_KEY = "dos_law.webhook_raw_body"

    attr_reader :path, :max_payload_bytes, :replay_cache, :verifier

    def initialize(
      app,
      webhook_secret:,
      path: DEFAULT_PATH,
      bounded_paths: [],
      replay_cache: nil,
      tolerance_seconds: DosLawWebhookVerifier::DEFAULT_TOLERANCE_SECONDS,
      max_payload_bytes: DEFAULT_MAX_PAYLOAD_BYTES,
      allowed_event_types: DosLawWebhookVerifier::WEBHOOK_EVENT_TYPES,
      clock: nil,
      on_error: nil
    )
      @app = app
      @path = path.to_s
      @bounded_paths = Array(bounded_paths).map { |p| p.to_s.sub(/\/+\z/, "") }.reject(&:empty?).freeze
      @on_error = on_error
      @webhook_secret = Security.assert_strong_secret(webhook_secret, label: "DOS Legal Watch webhook secret")

      unless max_payload_bytes.is_a?(Integer) && max_payload_bytes >= 1
        raise ArgumentError, "max_payload_bytes must be an Integer >= 1, got #{max_payload_bytes.inspect}"
      end
      @max_payload_bytes = max_payload_bytes

      @verifier = DosLawWebhookVerifier.new(
        secret: @webhook_secret,
        tolerance_seconds: tolerance_seconds,
        allowed_event_types: allowed_event_types,
        clock: clock
      )

      min_ttl = [1, tolerance_seconds * 2].max
      @replay_cache = replay_cache || WebhookReplayCache.new(
        ttl_seconds: [WebhookReplayCache::DEFAULT_TTL_SECONDS, min_ttl].max,
        clock: clock
      )

      if tolerance_seconds.positive? && @replay_cache.ttl_seconds < min_ttl
        raise ArgumentError,
              "WebhookReplayCache ttl_seconds (#{@replay_cache.ttl_seconds}) must be >= 2 * tolerance_seconds (#{min_ttl})."
      end
    end

    def inspect
      "#<#{self.class.name} path=#{@path.inspect} max_payload_bytes=#{@max_payload_bytes} secret=[REDACTED]>"
    end
    alias to_s inspect

    def call(env)
      unless matching_path?(env["PATH_INFO"])
        if bounded_path?(env["PATH_INFO"])
          bounded = enforce_body_cap_only(env)
          return bounded if bounded
        end
        return @app.call(env)
      end

      method = env["REQUEST_METHOD"].to_s.upcase
      unless method == "POST"
        return json_error(
          405,
          "METHOD_NOT_ALLOWED",
          "Webhook endpoint requires HTTP POST.",
          extra_headers: { "allow" => "POST" }
        )
      end

      # 1. Fail-fast Content-Length pre-check before reading body.
      declared_length = env["CONTENT_LENGTH"]
      if declared_length && !declared_length.to_s.strip.empty?
        len_str = declared_length.to_s.strip
        unless /\A\d+\z/.match?(len_str)
          return json_error(400, "INVALID_CONTENT_LENGTH", "Content-Length header must be a non-negative integer.")
        end

        if len_str.to_i > @max_payload_bytes
          return json_error(
            413,
            "PAYLOAD_TOO_LARGE",
            "Webhook payload exceeds maximum allowed size of #{@max_payload_bytes} bytes.",
            details: { "max_payload_bytes" => @max_payload_bytes, "received_bytes" => len_str.to_i }
          )
        end
      end

      # 2. Streaming bounded read of `rack.input`.
      begin
        raw_body = Security.read_bounded_io(env["rack.input"], max_bytes: @max_payload_bytes)
      rescue PayloadTooLargeError => e
        return json_error(
          413,
          e.code,
          e.message,
          details: { "max_payload_bytes" => e.max_bytes, "received_bytes" => e.received_bytes }
        )
      end

      # 3. Cryptographic & structural verification (fail-closed).
      verification = @verifier.verify(raw_body: raw_body, headers: env)
      unless verification[:valid]
        return json_error(
          verification[:status],
          verification[:code],
          verification[:message],
          details: { "reason" => verification[:reason] }
        )
      end

      delivery_id = verification[:delivery_id]
      lock_owner = SecureRandom.hex(16)

      # 4. Atomic owner-scoped in-flight replay lock AFTER signature verification passes.
      case @replay_cache.acquire(delivery_id, owner: lock_owner)
      when :duplicate_in_flight, :duplicate_done
        return json_error(
          409,
          "DUPLICATE_DELIVERY",
          "Webhook delivery_id has already been processed or is currently in flight.",
          details: { "delivery_id" => delivery_id, "duplicate" => true }
        )
      when :capacity_exhausted
        return json_error(
          503,
          "REPLAY_CACHE_SATURATED",
          "Webhook replay cache is saturated with active in-flight deliveries; retry later.",
          details: { "delivery_id" => delivery_id }
        )
      end

      # 5. Forward verified event & restore rewindable `rack.input` for downstream app.
      env[ENV_EVENT_KEY] = verification[:event]
      env[ENV_DELIVERY_ID_KEY] = delivery_id
      env[ENV_TIMESTAMP_KEY] = verification[:timestamp]
      env[ENV_BRANCH_KEY] = verification[:branch]
      env[ENV_ACTION_KEY] = verification[:action]
      env[ENV_RAW_BODY_KEY] = raw_body
      env["rack.input"] = StringIO.new(raw_body)

      marked_done = false
      begin
        status, headers, body = @app.call(env)
        # Mark done ONLY on 2xx success; release on 404/408/429/5xx so retries succeed.
        if status.to_i >= 200 && status.to_i < 300
          @replay_cache.mark_done(delivery_id, owner: lock_owner)
          marked_done = true
        end

        [status, normalize_and_merge_security_headers(headers), body]
      rescue StandardError => e
        log_downstream_error(env, e, delivery_id, verification[:event_type])
        json_error(
          500,
          "WEBHOOK_HANDLER_ERROR",
          "Internal webhook handler failure.",
          details: { "delivery_id" => delivery_id, "event_type" => verification[:event_type] }
        )
      ensure
        # Always release our own in-flight lock on non-2xx, StandardError, non-StandardError
        # Exception subclasses (e.g., Rack::Timeout::RequestTimeoutException),
        # or non-local throw (e.g., `throw :warden`).
        @replay_cache.release(delivery_id, owner: lock_owner) unless marked_done
      end
    end

    private

    def normalize_and_merge_security_headers(headers)
      normalized = {}
      (headers || {}).each do |k, v|
        normalized[k.to_s.downcase] = v
      end
      normalized.merge(Security.security_headers(content_type: nil))
    end

    def log_downstream_error(env, error, delivery_id, event_type)
      redacted_msg = Security.redact_secrets("#{error.class.name}: #{error.message}", extra_secrets: [@webhook_secret])
      line = "[DosLawRails::RackWebhookMiddleware] handler error delivery_id=#{delivery_id} event_type=#{event_type} #{redacted_msg}"
      if @on_error.respond_to?(:call)
        @on_error.call(error, { delivery_id: delivery_id, event_type: event_type, redacted_message: redacted_msg })
      elsif env["rack.logger"].respond_to?(:error)
        env["rack.logger"].error(line)
      elsif env["rack.errors"].respond_to?(:puts)
        env["rack.errors"].puts(line)
      end
    rescue StandardError
      nil
    end

    def matching_path?(path_info)
      clean = path_info.to_s.sub(/\/+\z/, "")
      target = @path.sub(/\/+\z/, "")
      clean == target
    end

    def bounded_path?(path_info)
      return false if @bounded_paths.empty?

      clean = path_info.to_s.sub(/\/+\z/, "")
      @bounded_paths.include?(clean)
    end

    def enforce_body_cap_only(env)
      declared_length = env["CONTENT_LENGTH"]
      if declared_length && !declared_length.to_s.strip.empty?
        len_str = declared_length.to_s.strip
        unless /\A\d+\z/.match?(len_str)
          return json_error(400, "INVALID_CONTENT_LENGTH", "Content-Length header must be a non-negative integer.")
        end
        if len_str.to_i > @max_payload_bytes
          return json_error(
            413,
            "PAYLOAD_TOO_LARGE",
            "Request payload exceeds maximum allowed size of #{@max_payload_bytes} bytes.",
            details: { "max_payload_bytes" => @max_payload_bytes, "received_bytes" => len_str.to_i }
          )
        end
      end

      raw_body = Security.read_bounded_io(env["rack.input"], max_bytes: @max_payload_bytes)
      env["rack.input"] = StringIO.new(raw_body)
      nil
    rescue PayloadTooLargeError => e
      json_error(
        413,
        e.code,
        e.message,
        details: { "max_payload_bytes" => e.max_bytes, "received_bytes" => e.received_bytes }
      )
    end

    def json_error(status, code, message, details: nil, extra_headers: {})
      err = { "code" => code, "message" => Security.redact_secrets(message, extra_secrets: [@webhook_secret]) }
      err["details"] = Security.redact_secrets(details, extra_secrets: [@webhook_secret]) if details && !details.empty?
      payload = JSON.generate({ "ok" => false, "error" => err })
      headers = Security.security_headers.merge(extra_headers.transform_keys { |k| k.to_s.downcase })
      headers["content-length"] = payload.bytesize.to_s
      [status, headers, [payload]]
    end
  end
end
