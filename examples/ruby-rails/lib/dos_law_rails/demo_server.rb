# frozen_string_literal: true

# Apache-2.0 — Hardened Pure-TCPServer Loopback Demo HTTP Server (Zero WEBrick)

require "json"
require "socket"
require "stringio"

module DosLawRails
  # Hardened loopback-only HTTP/1.1 demo server built purely on Ruby stdlib `TCPServer`
  # (zero `webrick` or external gems — runs cleanly on Ruby 3.2 through Ruby 4.0+).
  #
  # Endpoints:
  # - `GET  /healthz`              — health probe & version metadata
  # - `POST /webhooks/dos-legal`   — protected by `RackWebhookMiddleware` (HMAC + replay + 413)
  # - `POST /compliance/evaluate`  — runs `LegalComplianceGuard#evaluate` (fail-closed)
  class DemoServer
    ALLOWED_BIND_HOSTS = %w[127.0.0.1 ::1 localhost].freeze
    MAX_HEADER_BYTES = 16_384
    MAX_HEADER_COUNT = 64
    MAX_CONCURRENT_CONNECTIONS = 32
    READ_TIMEOUT_SECONDS = 5

    STATUS_TEXT = {
      200 => "OK",
      400 => "Bad Request",
      401 => "Unauthorized",
      404 => "Not Found",
      405 => "Method Not Allowed",
      409 => "Conflict",
      413 => "Payload Too Large",
      431 => "Request Header Fields Too Large",
      500 => "Internal Server Error",
      503 => "Service Unavailable"
    }.freeze

    attr_reader :host, :port, :max_payload_bytes, :replay_cache, :compliance_guard

    def initialize(
      webhook_secret:,
      host: "127.0.0.1",
      port: 0,
      webhook_path: RackWebhookMiddleware::DEFAULT_PATH,
      max_payload_bytes: Security::DEFAULT_MAX_PAYLOAD_BYTES,
      tolerance_seconds: DosLawWebhookVerifier::DEFAULT_TOLERANCE_SECONDS,
      replay_cache: nil,
      compliance_guard: nil,
      webhook_handler: nil,
      clock: nil
    )
      unless ALLOWED_BIND_HOSTS.include?(host.to_s.strip.downcase)
        raise SecurityError.new(
          "DemoServer only binds to loopback interfaces (127.0.0.1 / ::1 / localhost), refusing '#{host}'.",
          code: "NON_LOOPBACK_BIND_BLOCKED"
        )
      end

      @host = host.to_s.strip
      @requested_port = Integer(port)
      @webhook_path = webhook_path.to_s.sub(/\/+\z/, "")
      @webhook_path = RackWebhookMiddleware::DEFAULT_PATH if @webhook_path.empty?
      @max_payload_bytes = max_payload_bytes
      @compliance_guard = compliance_guard || LegalComplianceGuard.new
      @webhook_handler = webhook_handler

      inner_app = ->(env) { route_request(env) }
      @rack_app = RackWebhookMiddleware.new(
        inner_app,
        webhook_secret: webhook_secret,
        path: @webhook_path,
        replay_cache: replay_cache,
        tolerance_seconds: tolerance_seconds,
        max_payload_bytes: max_payload_bytes,
        clock: clock
      )
      @replay_cache = @rack_app.replay_cache

      @server = nil
      @thread = nil
      @port = nil
      @running = false
      @conn_mutex = Mutex.new
      @active_connections = 0
    end

    def start
      return self if @running

      @server = TCPServer.new(@host, @requested_port)
      @port = @server.addr[1]
      @running = true
      @thread = Thread.new { accept_loop }
      self
    end

    def stop
      @running = false
      begin
        @server&.close
      rescue IOError
        nil
      end
      @thread&.join(2)
      @server = nil
      @thread = nil
    end

    def running?
      @running
    end

    def base_url
      host_part = @host.include?(":") ? "[#{@host}]" : @host
      "http://#{host_part}:#{@port}"
    end

    private

    def accept_loop
      while @running
        begin
          client = @server.accept
        rescue IOError, Errno::EBADF, Errno::EINVAL
          break
        end

        accepted = @conn_mutex.synchronize do
          if @active_connections >= MAX_CONCURRENT_CONNECTIONS
            false
          else
            @active_connections += 1
            true
          end
        end

        unless accepted
          write_error_response(client, 503, "SERVER_BUSY", "Too many concurrent connections.")
          begin
            client.close unless client.closed?
          rescue IOError
            nil
          end
          next
        end

        Thread.new(client) do |sock|
          begin
            handle_connection(sock)
          ensure
            @conn_mutex.synchronize { @active_connections -= 1 }
          end
        end
      end
    end

    def handle_connection(sock)
      env = parse_http_request(sock)
      return unless env

      status, headers, body_enum = @rack_app.call(env)
      write_http_response(sock, status, headers, body_enum)
    rescue PayloadTooLargeError => e
      write_error_response(sock, 413, e.code, e.message)
    rescue SecurityError => e
      write_error_response(sock, e.http_status, e.code, e.message)
    rescue StandardError
      write_error_response(sock, 500, "INTERNAL_SERVER_ERROR", "Internal server error.")
    ensure
      begin
        sock.close unless sock.closed?
      rescue IOError
        nil
      end
    end

    def parse_http_request(sock)
      request_line = read_line_with_limit(sock, 4096)
      return nil if request_line.nil? || request_line.strip.empty?

      parts = request_line.strip.split(" ")
      unless parts.length == 3 && parts[2].start_with?("HTTP/1.")
        raise SecurityError.new("Malformed HTTP request line.", code: "BAD_REQUEST", http_status: 400)
      end

      method, raw_target, _version = parts
      path_info, query_string = raw_target.split("?", 2)

      headers = {}
      total_header_bytes = request_line.bytesize
      header_count = 0
      content_lengths = []

      loop do
        line = read_line_with_limit(sock, 4096)
        raise SecurityError.new("Unexpected EOF reading headers.", code: "BAD_REQUEST", http_status: 400) if line.nil?

        total_header_bytes += line.bytesize
        if total_header_bytes > MAX_HEADER_BYTES
          raise SecurityError.new("Request headers exceed maximum allowed size.", code: "HEADERS_TOO_LARGE", http_status: 431)
        end

        stripped = line.sub(/\r?\n\z/, "")
        break if stripped.empty?

        header_count += 1
        if header_count > MAX_HEADER_COUNT
          raise SecurityError.new("Too many HTTP request headers.", code: "HEADERS_TOO_LARGE", http_status: 431)
        end

        colon = stripped.index(":")
        raise SecurityError.new("Malformed HTTP header.", code: "BAD_REQUEST", http_status: 400) unless colon

        name = stripped[0...colon].strip
        value = stripped[(colon + 1)..].to_s.strip
        lower = name.downcase

        if lower == "content-length"
          content_lengths << value
        elsif lower == "transfer-encoding"
          raise SecurityError.new("Transfer-Encoding is not supported; send explicit Content-Length.", code: "UNSUPPORTED_TRANSFER_ENCODING", http_status: 400)
        end

        if headers.key?(lower)
          headers[lower] = Array(headers[lower]) << value
        else
          headers[lower] = value
        end
      end

      content_length = 0
      unless content_lengths.empty?
        if content_lengths.length > 1
          raise SecurityError.new("Duplicate Content-Length headers are forbidden.", code: "BAD_REQUEST", http_status: 400)
        end
        unless /\A\d+\z/.match?(content_lengths[0])
          raise SecurityError.new("Invalid Content-Length header.", code: "BAD_REQUEST", http_status: 400)
        end

        content_length = content_lengths[0].to_i
        if content_length > @max_payload_bytes
          raise PayloadTooLargeError.new(max_bytes: @max_payload_bytes, received_bytes: content_length)
        end
      end

      raw_body = read_exact_bytes(sock, content_length)

      env = {
        "REQUEST_METHOD" => method.upcase,
        "PATH_INFO" => path_info.to_s,
        "QUERY_STRING" => query_string.to_s,
        "CONTENT_LENGTH" => content_length.to_s,
        "CONTENT_TYPE" => headers["content-type"].to_s,
        "rack.input" => StringIO.new(raw_body)
      }

      headers.each do |lower_name, val|
        next if lower_name == "content-length" || lower_name == "content-type"

        rack_key = "HTTP_#{lower_name.upcase.tr('-', '_')}"
        env[rack_key] = val
      end

      env
    end

    def read_line_with_limit(sock, max_bytes)
      buf = +"".b
      deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + READ_TIMEOUT_SECONDS
      loop do
        remaining = deadline - Process.clock_gettime(Process::CLOCK_MONOTONIC)
        raise SecurityError.new("Read timeout.", code: "REQUEST_TIMEOUT", http_status: 400) if remaining <= 0

        ready = IO.select([sock], nil, nil, remaining)
        raise SecurityError.new("Read timeout.", code: "REQUEST_TIMEOUT", http_status: 400) unless ready

        ch = sock.readpartial(1)
        buf << ch
        break if ch == "\n"
        if buf.bytesize > max_bytes
          raise SecurityError.new("Header line exceeds limit.", code: "HEADERS_TOO_LARGE", http_status: 431)
        end
      end
      buf.force_encoding("UTF-8")
    rescue EOFError
      buf.empty? ? nil : buf.force_encoding("UTF-8")
    end

    def read_exact_bytes(sock, length)
      return "".b if length <= 0

      buf = +"".b
      deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + READ_TIMEOUT_SECONDS
      while buf.bytesize < length
        remaining = deadline - Process.clock_gettime(Process::CLOCK_MONOTONIC)
        raise SecurityError.new("Body read timeout.", code: "REQUEST_TIMEOUT", http_status: 400) if remaining <= 0

        ready = IO.select([sock], nil, nil, remaining)
        raise SecurityError.new("Body read timeout.", code: "REQUEST_TIMEOUT", http_status: 400) unless ready

        to_read = [length - buf.bytesize, 16_384].min
        chunk = sock.readpartial(to_read)
        buf << chunk
        if buf.bytesize > @max_payload_bytes
          raise PayloadTooLargeError.new(max_bytes: @max_payload_bytes, received_bytes: buf.bytesize)
        end
      end
      buf
    rescue EOFError
      raise SecurityError.new("Truncated HTTP request body.", code: "BAD_REQUEST", http_status: 400)
    end

    def route_request(env)
      method = env["REQUEST_METHOD"].to_s.upcase
      path = env["PATH_INFO"].to_s.sub(/\/+\z/, "")
      path = "/" if path.empty?

      case path
      when "/healthz"
        return json_response(405, { "ok" => false, "error" => { "code" => "METHOD_NOT_ALLOWED", "message" => "Use GET /healthz." } }, { "Allow" => "GET" }) unless method == "GET"

        json_response(200, {
          "ok" => true,
          "service" => "dos-law-ruby-rails-starter",
          "version" => DosLawRails::VERSION,
          "ruby_version" => RUBY_VERSION,
          "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
        })

      when @webhook_path
        event = env[RackWebhookMiddleware::ENV_EVENT_KEY]
        delivery_id = env[RackWebhookMiddleware::ENV_DELIVERY_ID_KEY]
        branch = env[RackWebhookMiddleware::ENV_BRANCH_KEY]
        action = env[RackWebhookMiddleware::ENV_ACTION_KEY]

        handler_result = @webhook_handler ? @webhook_handler.call(event, env) : nil

        json_response(200, {
          "ok" => true,
          "delivery_id" => delivery_id,
          "event_type" => event["event_type"],
          "branch" => branch,
          "action" => action,
          "doc_uri" => event["doc_uri"],
          "handler_result" => handler_result,
          "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
        })

      when "/compliance/evaluate"
        return json_response(405, { "ok" => false, "error" => { "code" => "METHOD_NOT_ALLOWED", "message" => "Use POST /compliance/evaluate." } }, { "Allow" => "POST" }) unless method == "POST"

        begin
          raw_body = Security.read_bounded_io(env["rack.input"], max_bytes: @max_payload_bytes)
        rescue PayloadTooLargeError => e
          return json_response(413, { "ok" => false, "error" => { "code" => e.code, "message" => e.message } })
        end

        utf8_body = raw_body.dup.force_encoding("UTF-8")
        unless utf8_body.valid_encoding?
          return json_response(400, { "ok" => false, "error" => { "code" => "INVALID_UTF8", "message" => "Request body must be valid UTF-8." } })
        end

        begin
          parsed = JSON.parse(utf8_body)
        rescue JSON::ParserError
          return json_response(400, { "ok" => false, "error" => { "code" => "INVALID_JSON", "message" => "Request body must be valid JSON." } })
        end

        unless parsed.is_a?(Hash)
          return json_response(400, { "ok" => false, "error" => { "code" => "INVALID_PAYLOAD", "message" => "Request body must be a JSON object." } })
        end

        if Security.contains_dos_api_key?(parsed)
          return json_response(400, {
            "ok" => false,
            "error" => {
              "code" => "PRE_HTTP_SECRET_LEAK_BLOCKED",
              "message" => "Blocked request: dos_sk_ API key must never appear in compliance evaluation payload."
            }
          })
        end

        result = @compliance_guard.evaluate(parsed)
        json_response(200, { "ok" => true, "result" => result })

      else
        json_response(404, { "ok" => false, "error" => { "code" => "NOT_FOUND", "message" => "Route not found." } })
      end
    end

    def json_response(status, payload, extra_headers = {})
      body = JSON.generate(payload)
      headers = Security.security_headers.merge(extra_headers.transform_keys { |k| k.to_s.downcase })
      headers["content-length"] = body.bytesize.to_s
      [status, headers, [body]]
    end

    def write_error_response(sock, status, code, message)
      st, headers, body = json_response(status, { "ok" => false, "error" => { "code" => code, "message" => message } })
      write_http_response(sock, st, headers, body)
    end

    def write_http_response(sock, status, headers, body_enum)
      body_bytes = +"".b
      body_enum.each { |chunk| body_bytes << chunk.to_s.b }

      normalized = {}
      (headers || {}).each { |k, v| normalized[k.to_s.downcase] = v }
      final_headers = normalized.merge(Security.security_headers(content_type: nil))
      final_headers["content-length"] = body_bytes.bytesize.to_s
      final_headers["connection"] = "close"

      reason = STATUS_TEXT.fetch(status.to_i, "OK")
      head = +"HTTP/1.1 #{status.to_i} #{reason}\r\n"
      final_headers.each do |k, v|
        safe_k = k.to_s.gsub(/[\r\n]/, "")
        safe_v = v.to_s.gsub(/[\r\n]/, "")
        head << "#{safe_k}: #{safe_v}\r\n"
      end
      head << "\r\n"

      sock.write(head.b + body_bytes)
      sock.flush
      # Half-close write side and briefly drain unread request bytes so BSD/macOS
      # TCP sends a clean FIN rather than RST when rejecting early (e.g., 400/413).
      begin
        sock.close_write
        if IO.select([sock], nil, nil, 0.05)
          sock.read_nonblock(4096)
        end
      rescue IOError, Errno::EAGAIN, Errno::EWOULDBLOCK, EOFError, Errno::ECONNRESET, Errno::ENOTCONN
        nil
      end
    rescue IOError, Errno::EPIPE, Errno::ECONNRESET
      nil
    end
  end
end
