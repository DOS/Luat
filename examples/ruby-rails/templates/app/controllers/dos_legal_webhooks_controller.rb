# frozen_string_literal: true

# Apache-2.0 — Drop-in Rails ActionController::API Controller for DOS Legal Watch
#
# Copy into `app/controllers/dos_legal_webhooks_controller.rb`.
# `DosLawRails::RackWebhookMiddleware` MUST run before `#create` so the raw HTTP
# request body is verified via constant-time HMAC-SHA256, replay-checked, and
# bound to `X-DOS-Legal-Delivery-Id` before Rails parses JSON parameters.

class DosLegalWebhooksController < ActionController::API
  before_action :apply_security_headers

  # POST /webhooks/dos-legal
  # Handles all 4 canonical WebhookEvent discriminated union branches:
  # 1. ObligationImpactedWebhookEvent    (`legal.obligation.impacted`)
  # 2. StandardLegalWebhookEvent         (`legal.document.published|amended|repealed`, `legal.wiki.stale`)
  # 3. BusinessRiskDetectedWebhookEvent  (`business.risk.detected`)
  # 4. BusinessStatusChangedWebhookEvent (`business.status.changed`)
  def create
    event = request.env[DosLawRails::RackWebhookMiddleware::ENV_EVENT_KEY]
    delivery_id = request.env[DosLawRails::RackWebhookMiddleware::ENV_DELIVERY_ID_KEY]
    branch = request.env[DosLawRails::RackWebhookMiddleware::ENV_BRANCH_KEY]
    action_name_key = request.env[DosLawRails::RackWebhookMiddleware::ENV_ACTION_KEY]

    unless event.is_a?(Hash)
      render json: {
        ok: false,
        error: {
          code: "WEBHOOK_MIDDLEWARE_NOT_MOUNTED",
          message: "Verified webhook event missing; ensure DosLawRails::RackWebhookMiddleware is mounted."
        }
      }, status: :unauthorized
      return
    end

    unless DosLawRails.webhook_handler.respond_to?(:call)
      # Fail-closed (501): RackWebhookMiddleware releases the delivery_id lock
      # on non-2xx responses so upstream retries once a real handler is wired.
      render json: {
        ok: false,
        error: {
          code: "WEBHOOK_HANDLER_NOT_CONFIGURED",
          message: "Configure DosLawRails.webhook_handler in config/initializers/dos_law.rb before accepting events."
        }
      }, status: :not_implemented
      return
    end

    action_plan = build_event_action_plan(branch, event)
    outcome = DosLawRails.webhook_handler.call(branch, event, action_plan)

    render json: {
      ok: true,
      delivery_id: delivery_id,
      event_type: event["event_type"],
      branch: branch,
      action: action_name_key,
      outcome: outcome,
      disclaimer: DosLawRails::BILINGUAL_DISCLAIMER
    }, status: :ok
  end

  # POST /compliance/evaluate
  # Runs fail-closed LegalComplianceGuard pre-checks (e-invoice vendor risk &
  # Law 48/2024/QH15 5,000,000 VND cashless gate, #11148 regulatory impact,
  # VBHN citation separation, #545 DVCQG TTHC drift, HS/FTA tariff guard).
  def evaluate
    raw_body = DosLawRails::Security.read_bounded_io(
      request.body,
      max_bytes: DosLawRails::Security::DEFAULT_MAX_PAYLOAD_BYTES
    )
    utf8_body = raw_body.dup.force_encoding("UTF-8")
    unless utf8_body.valid_encoding?
      render json: { ok: false, error: { code: "INVALID_UTF8", message: "Request body must be valid UTF-8." } },
             status: :bad_request
      return
    end
    payload = JSON.parse(utf8_body)

    if DosLawRails::Security.contains_dos_api_key?(payload)
      render json: {
        ok: false,
        error: {
          code: "PRE_HTTP_SECRET_LEAK_BLOCKED",
          message: "Blocked request: dos_sk_ API key must never appear in evaluation payload."
        }
      }, status: :bad_request
      return
    end

    guard = DosLawRails.compliance_guard || DosLawRails::LegalComplianceGuard.new
    result = guard.evaluate(payload)

    render json: { ok: true, result: result }, status: :ok
  rescue DosLawRails::PayloadTooLargeError => e
    render json: { ok: false, error: { code: e.code, message: e.message } }, status: :payload_too_large
  rescue JSON::ParserError
    render json: { ok: false, error: { code: "INVALID_JSON", message: "Request body must be valid JSON." } },
           status: :bad_request
  end

  private

  def apply_security_headers
    DosLawRails::Security.security_headers(content_type: nil).each do |key, value|
      response.headers[key] = value
    end
  end

  def build_event_action_plan(branch, event)
    case branch
    when "ObligationImpactedWebhookEvent"
      # Event: `legal.obligation.impacted`
      # Enqueue async compliance obligation reassessment job (e.g., Sidekiq/ActiveJob).
      {
        queued_job: "ReassessComplianceObligationsJob",
        domains: Array(event["domains"]),
        effective_from: event["effective_from"],
        affected_entity_profiles: Array(event["affected_entity_profiles"]),
        gold_verified: event["gold_verified"] == true
      }

    when "StandardLegalWebhookEvent"
      # Events: `legal.document.published`, `legal.document.amended`,
      #         `legal.document.repealed`, `legal.wiki.stale`
      is_vbhn = DosLawRails::Security.consolidated_legal_doc_ref?(
        doc_uri: event["doc_uri"],
        doc_number: event["doc_number"]
      )
      {
        queued_job: "SyncLegalDocumentCacheJob",
        doc_uri: event["doc_uri"],
        doc_number: event["doc_number"],
        preliminary: event["preliminary"] != false,
        is_consolidated_vbhn: is_vbhn
      }

    when "BusinessRiskDetectedWebhookEvent"
      # Event: `business.risk.detected`
      # Fail-closed: immediately place AP payment hold on affected supplier MST.
      {
        queued_job: "HoldSupplierPaymentsJob",
        decision: "HOLD",
        payment_action: "HOLD_PAYMENT",
        tax_code: event["tax_code"],
        notice_type: event.dig("provenance", "notice_type")
      }

    when "BusinessStatusChangedWebhookEvent"
      # Event: `business.status.changed`
      # Audit supplier taxpayer status transition (e.g., 00 -> 03/06) before invoice posting.
      abnormal = event["tax_status_code"].to_s != "00"
      {
        queued_job: "AuditSupplierTaxStatusJob",
        decision: abnormal ? "HOLD" : "ALLOW",
        tax_code: event["tax_code"],
        previous_tax_status_code: event["previous_tax_status_code"],
        tax_status_code: event["tax_status_code"]
      }

    else
      { queued_job: "ManualWebhookReviewJob", decision: "HOLD" }
    end
  end
end
