# frozen_string_literal: true

# Apache-2.0 — Drop-in Ruby on Rails Initializer for DOS Legal Core
#
# Installation (Rails 7.1+ Zeitwerk-safe):
# 1. Copy `lib/dos_law_rails.rb` and `lib/dos_law_rails/` into your Rails app's `lib/`.
# 2. Exclude `dos_law_rails` from Zeitwerk autoloading in `config/application.rb` so
#    Zeitwerk does not expect a `DosLawRails::Version` class from `version.rb`:
#      config.autoload_lib(ignore: %w[assets tasks dos_law_rails dos_law_rails.rb])
# 3. Copy this file into `config/initializers/dos_law.rb` so the library is loaded
#    explicitly via `require` at boot.
#
# IMPORTANT:
# - Never hardcode `DOS_API_KEY` or `DOS_LEGAL_WEBHOOK_SECRET` in source control.
# - Always inject credentials via environment variables or Rails encrypted credentials.
# - For multi-process Puma / Kubernetes / Sidekiq deployments, back `delivery_id`
#   deduplication with an atomic Redis `SET NX EX` key (`dos_law:delivery:<uuid>`)
#   or a PostgreSQL table with `UNIQUE(delivery_id)`.

require Rails.root.join("lib/dos_law_rails") if defined?(Rails) && Rails.respond_to?(:root) && Rails.root
require "dos_law_rails" unless defined?(DosLawRails)

DosLawRails.api_base_url = DosLawRails::Security.validate_api_base_url(
  ENV.fetch("DOS_LAW_BASE_URL", DosLawRails::Security::DEFAULT_API_BASE_URL)
)

DosLawRails.replay_cache = DosLawRails::WebhookReplayCache.new(
  ttl_seconds: Integer(ENV.fetch("DOS_WEBHOOK_REPLAY_TTL_SECONDS", "600")),
  max_entries: Integer(ENV.fetch("DOS_WEBHOOK_REPLAY_MAX_ENTRIES", "10000"))
)

DosLawRails.compliance_guard = DosLawRails::LegalComplianceGuard.new

# Wire your domain job dispatcher here (fail-closed: DosLegalWebhooksController
# returns 501 and releases the replay lock until a handler is configured so no
# webhook event is ever silently acknowledged and dropped).
#
# Example:
#   DosLawRails.webhook_handler = lambda do |branch, event, action_plan|
#     case branch
#     when "ObligationImpactedWebhookEvent"
#       ReassessComplianceObligationsJob.perform_later(event)
#     when "StandardLegalWebhookEvent"
#       SyncLegalDocumentCacheJob.perform_later(event)
#     when "BusinessRiskDetectedWebhookEvent"
#       HoldSupplierPaymentsJob.perform_later(event)
#     when "BusinessStatusChangedWebhookEvent"
#       AuditSupplierTaxStatusJob.perform_later(event)
#     else
#       ManualWebhookReviewJob.perform_later(event)
#     end
#     action_plan
#   end

webhook_secret = ENV["DOS_LEGAL_WEBHOOK_SECRET"]

if defined?(Rails) && Rails.respond_to?(:application) && Rails.application
  if webhook_secret && !webhook_secret.strip.empty?
    Rails.application.config.middleware.use(
      DosLawRails::RackWebhookMiddleware,
      webhook_secret: webhook_secret,
      path: ENV.fetch("DOS_LEGAL_WEBHOOK_PATH", DosLawRails::RackWebhookMiddleware::DEFAULT_PATH),
      bounded_paths: ["/compliance/evaluate"],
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
