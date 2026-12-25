# frozen_string_literal: true

# Apache-2.0 — Drop-in Ruby on Rails Initializer for DOS Legal Core
#
# Copy into `config/initializers/dos_law.rb` in your Rails 7/8 application and
# add `lib/dos_law_rails` to your autoload path (or copy `lib/dos_law_rails*`
# into your Rails app's `lib/` directory).
#
# IMPORTANT:
# - Never hardcode `DOS_API_KEY` or `DOS_LEGAL_WEBHOOK_SECRET` in source control.
# - Always inject credentials via environment variables or Rails encrypted credentials.
# - For multi-process Puma / Kubernetes / Sidekiq deployments, back `delivery_id`
#   deduplication with an atomic Redis `SET NX EX` key (`dos_law:delivery:<uuid>`)
#   or a PostgreSQL table with `UNIQUE(delivery_id)`.

require "dos_law_rails"

DosLawRails.api_base_url = DosLawRails::Security.validate_api_base_url(
  ENV.fetch("DOS_LAW_BASE_URL", DosLawRails::Security::DEFAULT_API_BASE_URL)
)

DosLawRails.replay_cache = DosLawRails::WebhookReplayCache.new(
  ttl_seconds: Integer(ENV.fetch("DOS_WEBHOOK_REPLAY_TTL_SECONDS", "600")),
  max_entries: Integer(ENV.fetch("DOS_WEBHOOK_REPLAY_MAX_ENTRIES", "10000"))
)

DosLawRails.compliance_guard = DosLawRails::LegalComplianceGuard.new

webhook_secret = ENV["DOS_LEGAL_WEBHOOK_SECRET"]

if defined?(Rails) && Rails.respond_to?(:application) && Rails.application
  if webhook_secret && !webhook_secret.strip.empty?
    Rails.application.config.middleware.use(
      DosLawRails::RackWebhookMiddleware,
      webhook_secret: webhook_secret,
      path: ENV.fetch("DOS_LEGAL_WEBHOOK_PATH", DosLawRails::RackWebhookMiddleware::DEFAULT_PATH),
      replay_cache: DosLawRails.replay_cache,
      tolerance_seconds: Integer(
        ENV.fetch("DOS_WEBHOOK_TOLERANCE_SECONDS", DosLawRails::DosLawWebhookVerifier::DEFAULT_TOLERANCE_SECONDS.to_s)
      ),
      max_payload_bytes: Integer(
        ENV.fetch("DOS_WEBHOOK_MAX_PAYLOAD_BYTES", DosLawRails::Security::DEFAULT_MAX_PAYLOAD_BYTES.to_s)
      )
    )
  else
    Rails.logger&.warn(
      "[DosLawRails] DOS_LEGAL_WEBHOOK_SECRET is not set; RackWebhookMiddleware was not mounted."
    )
  end
end

# Suggested `config/routes.rb` entries:
#
#   post "/webhooks/dos-legal", to: "dos_legal_webhooks#create"
#   post "/compliance/evaluate", to: "dos_legal_webhooks#evaluate"
