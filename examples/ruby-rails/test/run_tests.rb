#!/usr/bin/env ruby
# frozen_string_literal: true

# Apache-2.0 — Zero-Dependency Pure Ruby 3.2+ Minitest Suite for examples/ruby-rails

require "minitest/autorun"
require "json"
require "net/http"
require "stringio"
require "uri"

require_relative "../lib/dos_law_rails"

class DosLawRailsTest < Minitest::Test
  TEST_SECRET = "dos_whsec_ruby_rails_651_8f3a1c9e2b4d6075"
  BASE_NOW = 1_784_110_800 # 2026-07-15T10:20:00Z

  # ---------------------------------------------------------------------------
  # 1. Version & Disclaimers
  # ---------------------------------------------------------------------------

  def test_version_and_bilingual_disclaimers
    assert_equal "0.53.0", DosLawRails::VERSION
    assert_equal "Apache-2.0", DosLawRails::LICENSE
    assert_match(/Not legal or tax advice/i, DosLawRails::BILINGUAL_DISCLAIMER["en"])
    assert_match(/Không phải tư vấn pháp lý hoặc thuế/i, DosLawRails::BILINGUAL_DISCLAIMER["vi"])
  end

  # ---------------------------------------------------------------------------
  # 2. Security: Secret Leak Detection, Deep Redaction, SSRF & URL Allowlists
  # ---------------------------------------------------------------------------

  def test_assert_strong_secret_rejects_weak_and_placeholder_values
    assert_equal TEST_SECRET, DosLawRails::Security.assert_strong_secret(TEST_SECRET)
    assert_raises(ArgumentError) { DosLawRails::Security.assert_strong_secret(nil) }
    assert_raises(ArgumentError) { DosLawRails::Security.assert_strong_secret("short_secret") }
    assert_raises(ArgumentError) { DosLawRails::Security.assert_strong_secret("whsec_replace_with_at_least_16_chars") }
    assert_raises(ArgumentError) { DosLawRails::Security.assert_strong_secret("aaaaaaaaaaaaaaaaaaaa") }
    assert_raises(ArgumentError) { DosLawRails::Security.assert_strong_secret("<my_secret_value_here>") }
  end

  def test_pre_http_dos_api_key_leak_detection
    assert DosLawRails::Security.contains_dos_api_key?("dos_sk_mock_leak_123456")
    # Percent-encoded & double-encoded leak
    assert DosLawRails::Security.contains_dos_api_key?("https://api.dos.ai/v1/law?q=dos%5Fsk%5Fmock1234")
    assert DosLawRails::Security.contains_dos_api_key?("dos%255Fsk%255Fmock1234")
    # Nested object + cyclic safety
    nested = { "a" => [{ "b" => URI.parse("https://example.com/?k=dos_sk_mock_999") }] }
    assert DosLawRails::Security.contains_dos_api_key?(nested)

    cyclic = { "safe" => "ok" }
    cyclic["self"] = cyclic
    refute DosLawRails::Security.contains_dos_api_key?(cyclic)
  end

  def test_deep_secret_redaction_strings_hashes_exceptions_and_cycles
    raw = "Authorization: Bearer dos_sk_mock_secret_99999 sig=v1=#{'a' * 64} custom=#{TEST_SECRET}"
    redacted = DosLawRails::Security.redact_secrets(raw, extra_secrets: [TEST_SECRET])
    refute_includes redacted, "dos_sk_mock_secret_99999"
    refute_includes redacted, TEST_SECRET
    refute_includes redacted, "a" * 64
    assert_includes redacted, "Bearer [REDACTED]"
    assert_includes redacted, "v1=[REDACTED_SIG]"

    obj = {
      "api_key" => "dos_sk_mock_hidden_1234",
      "X-DOS-Legal-Signature" => "v1=#{'b' * 64}",
      "nested" => { "note" => "token=supersecretval", "safe" => "hello" },
      "err" => RuntimeError.new("Failed with Bearer dos_sk_mock_err_7777")
    }
    obj["loop"] = obj
    out = DosLawRails::Security.redact_secrets(obj)
    assert_equal "[REDACTED]", out["api_key"]
    assert_equal "[REDACTED]", out["X-DOS-Legal-Signature"]
    assert_equal "hello", out["nested"]["safe"]
    refute_includes out["nested"]["note"], "supersecretval"
    refute_includes out["err"]["message"], "dos_sk_mock_err_7777"
    assert_equal "[Circular]", out["loop"]
  end

  def test_strict_https_allowlist_and_ssrf_private_ip_blocker
    assert_equal "https://api.dos.ai/v1/law", DosLawRails::Security.validate_api_base_url("https://api.dos.ai/v1/law")
    assert_equal "https://beta-api.dos.ai/v1/law", DosLawRails::Security.validate_api_base_url("https://beta-api.dos.ai/v1/law/")

    # Loopback requires explicit opt-in
    assert_raises(DosLawRails::SecurityError) { DosLawRails::Security.validate_api_base_url("http://127.0.0.1:4000/v1/law") }
    assert_equal(
      "http://127.0.0.1:4000/v1/law",
      DosLawRails::Security.validate_api_base_url("http://127.0.0.1:4000/v1/law", allow_loopback_http: true)
    )

    # Blocked SSRF / private IP / metadata / evil host / plain HTTP / credentials / traversal
    [
      "http://api.dos.ai/v1/law",
      "https://evil.example.com/v1/law",
      "https://169.254.169.254/v1/law",
      "https://10.0.0.1/v1/law",
      "https://192.168.1.1/v1/law",
      "https://[::ffff:127.0.0.1]/v1/law",
      "https://[fc00::1]/v1/law",
      "https://metadata.google.internal/v1/law",
      "https://user:pass@api.dos.ai/v1/law",
      "https://api.dos.ai:8443/v1/law",
      "https://api.dos.ai/v1/law/../admin",
      "https://api.dos.ai/v1/law?foo=bar"
    ].each do |bad_url|
      assert_raises(DosLawRails::SecurityError, "Expected SSRF block for #{bad_url}") do
        DosLawRails::Security.validate_api_base_url(bad_url, allow_loopback_http: true)
      end
    end
  end

  def test_dvcqg_hs_tax_and_bounded_io_helpers
    assert_equal(
      "https://dichvucong.gov.vn/p/home?ma_thu_tuc=2.002043",
      DosLawRails::Security.sanitize_dvcqg_source_url("https://dichvucong.gov.vn/p/home?ma_thu_tuc=2.002043")
    )
    assert_nil DosLawRails::Security.sanitize_dvcqg_source_url("http://dichvucong.gov.vn/p/home")
    assert_nil DosLawRails::Security.sanitize_dvcqg_source_url("https://evil.dichvucong.gov.vn.attacker.com/")

    assert_equal "84713020", DosLawRails::Security.normalize_hs_code_input("8471.30.20")
    assert_nil DosLawRails::Security.normalize_hs_code_input("8471..20")
    assert_nil DosLawRails::Security.normalize_hs_code_input("847")
    assert DosLawRails::Security.hs_fta_regime?("EVFTA")
    refute DosLawRails::Security.hs_fta_regime?("MFN")
    assert DosLawRails::Security.safe_hs_source_url?("https://customs.gov.vn/tariff/84713020")
    refute DosLawRails::Security.safe_hs_source_url?("https://localhost/tariff")
    refute DosLawRails::Security.safe_hs_source_url?("https://metadata.google.internal/x")
    refute DosLawRails::Security.safe_hs_source_url?("https://2130706433/x")

    assert DosLawRails::Security.valid_tax_code?("0101234567")
    assert DosLawRails::Security.valid_tax_code?("0101234567-001")
    assert DosLawRails::Security.valid_tax_code?("079200012345")
    refute DosLawRails::Security.valid_tax_code?("01012345")

    assert_equal "abc", DosLawRails::Security.read_bounded_io(StringIO.new("abc"), max_bytes: 3)
    err = assert_raises(DosLawRails::PayloadTooLargeError) do
      DosLawRails::Security.read_bounded_io(StringIO.new("abcd"), max_bytes: 3)
    end
    assert_equal 413, err.http_status
    assert_equal "PAYLOAD_TOO_LARGE", err.code

    hdrs = DosLawRails::Security.security_headers
    assert_equal "no-store", hdrs["cache-control"]
    assert_equal "nosniff", hdrs["x-content-type-options"]
    assert hdrs.keys.all? { |k| k == k.downcase }, "Rack 3 requires lowercase header names"

    # SecurityError in http_json_request preserves SSRF_BLOCKED code (not masked as UPSTREAM_NETWORK_ERROR)
    ssrf_res = DosLawRails::Security.http_json_request(
      path: "/citations/verify",
      api_key: "dos_sk_mock_test_12345",
      base_url: "https://evil.example.com/v1/law"
    )
    refute ssrf_res["ok"]
    assert_equal "SSRF_BLOCKED", ssrf_res.dig("error", "code")
  end

  # ---------------------------------------------------------------------------
  # 3. WebhookReplayCache: TTL, Bounded FIFO, and Multi-Thread In-Flight Lock
  # ---------------------------------------------------------------------------

  def test_replay_cache_ttl_capacity_and_rollback
    now = BASE_NOW
    cache = DosLawRails::WebhookReplayCache.new(ttl_seconds: 600, max_entries: 2, clock: -> { now })

    id1 = "01950000-0000-7000-8000-000000000001"
    id2 = "01950000-0000-7000-8000-000000000002"
    id3 = "01950000-0000-7000-8000-000000000003"

    assert_equal :acquired, cache.acquire(id1)
    assert_equal :in_flight, cache.state_of(id1.upcase)
    assert_equal :duplicate_in_flight, cache.acquire(id1.upcase)

    assert cache.mark_done(id1)
    assert_equal :duplicate_done, cache.acquire(id1)

    # Second slot acquired and held in_flight
    assert_equal :acquired, cache.acquire(id2)
    # Third delivery evicts oldest :done (id1), never :in_flight (id2)
    assert_equal :acquired, cache.acquire(id3)
    refute cache.duplicate?(id1)
    assert_equal :in_flight, cache.state_of(id2)
    assert_equal :in_flight, cache.state_of(id3)

    # All slots are now :in_flight -> capacity_exhausted (fail-closed)
    assert_equal :capacity_exhausted, cache.acquire("01950000-0000-7000-8000-000000000004")

    # Release on handler error permits retry (only matching owner can release)
    refute cache.release(id3, owner: "wrong-owner")
    assert cache.release(id3)
    assert_equal :acquired, cache.acquire(id3, owner: "owner-A")
    refute cache.release(id3, owner: "owner-B")
    assert cache.mark_done(id3, owner: "owner-A")

    # Active :in_flight lock (id2) never expires on normal TTL; :done entry (id3)
    # remains deduplicated at exact +600s boundary and expires at +601s
    now += 600
    assert_equal :duplicate_done, cache.acquire(id3), "Done entry must remain deduplicated at exact +600s boundary"
    assert_equal :duplicate_in_flight, cache.acquire(id2), "Active in-flight lock must not expire on normal TTL"

    now += 1
    assert_equal :acquired, cache.acquire(id3), "Done entry expires at +601s"
    assert_equal :duplicate_in_flight, cache.acquire(id2), "Active in-flight lock stays held until explicitly released"
    assert cache.release(id2)
    assert_equal :acquired, cache.acquire(id2)
  end

  def test_replay_cache_concurrent_in_flight_race_protection
    cache = DosLawRails::WebhookReplayCache.new(ttl_seconds: 600, max_entries: 100)
    shared_id = "01950000-0000-7000-8000-000000000651"
    barrier_mutex = Mutex.new
    barrier_cv = ConditionVariable.new
    ready = 0
    total_threads = 10

    threads = Array.new(total_threads) do
      Thread.new do
        barrier_mutex.synchronize do
          ready += 1
          barrier_cv.broadcast if ready == total_threads
          barrier_cv.wait(barrier_mutex) while ready < total_threads
        end
        cache.acquire(shared_id)
      end
    end

    results = threads.map(&:value)
    assert_equal 1, results.count(:acquired), "Exactly 1 thread must acquire in-flight lock"
    assert_equal total_threads - 1, results.count(:duplicate_in_flight)
  end

  # ---------------------------------------------------------------------------
  # 4. DosLawWebhookVerifier: Constant-Time HMAC, ±300s Window, 4 Branches
  # ---------------------------------------------------------------------------

  def test_webhook_verifier_all_four_union_branches_and_fail_closed_cases
    verifier = DosLawRails::DosLawWebhookVerifier.new(secret: TEST_SECRET, clock: -> { BASE_NOW })
    refute_includes verifier.inspect, TEST_SECRET
    assert_includes verifier.inspect, "[REDACTED]"

    branch_samples = [
      {
        "event_type" => "legal.obligation.impacted",
        "delivery_id" => "01950000-0000-7000-8000-000000000101",
        "occurred_at" => "2026-07-15T10:20:00Z",
        "domains" => ["tax"],
        "effective_from" => "2026-07-01",
        "affected_entity_profiles" => ["sme-vn"],
        "gold_verified" => true,
        "expected_branch" => "ObligationImpactedWebhookEvent"
      },
      {
        "event_type" => "legal.document.amended",
        "delivery_id" => "01950000-0000-7000-8000-000000000102",
        "occurred_at" => "2026-07-15T10:20:00Z",
        "doc_uri" => "vn/nd/2025/168-nd-cp",
        "expected_branch" => "StandardLegalWebhookEvent"
      },
      {
        "event_type" => "business.risk.detected",
        "delivery_id" => "01950000-0000-7000-8000-000000000103",
        "occurred_at" => "2026-07-15T10:20:00Z",
        "tax_code" => "0101234567",
        "expected_branch" => "BusinessRiskDetectedWebhookEvent"
      },
      {
        "event_type" => "business.status.changed",
        "delivery_id" => "01950000-0000-7000-8000-000000000104",
        "occurred_at" => "2026-07-15T10:20:00Z",
        "tax_code" => "0101234567",
        "tax_status_code" => "03",
        "expected_branch" => "BusinessStatusChangedWebhookEvent"
      }
    ]

    branch_samples.each do |sample|
      expected_branch = sample.delete("expected_branch")
      raw = JSON.generate(sample)
      signed = verifier.sign(raw, timestamp: BASE_NOW, delivery_id: sample["delivery_id"])
      res = verifier.verify(raw_body: raw, headers: signed[:headers], now: BASE_NOW)
      assert res[:valid], "Expected valid signature for #{sample['event_type']}: #{res.inspect}"
      assert_equal expected_branch, res[:branch]
      assert_equal sample["delivery_id"], res[:delivery_id]
    end

    # Tampered body -> 401 signature_mismatch
    payload = { "event_type" => "legal.document.published", "delivery_id" => "01950000-0000-7000-8000-000000000105", "occurred_at" => "2026-07-15T10:20:00Z" }
    raw = JSON.generate(payload)
    signed = verifier.sign(raw, timestamp: BASE_NOW, delivery_id: payload["delivery_id"])
    tampered = verifier.verify(raw_body: "#{raw} ", headers: signed[:headers], now: BASE_NOW)
    refute tampered[:valid]
    assert_equal 401, tampered[:status]
    assert_equal "WEBHOOK_SIGNATURE_INVALID", tampered[:code]
    assert_equal "signature_mismatch", tampered[:reason]

    # Expired (> +300s) and future (< -300s) -> 401 WEBHOOK_REPLAY_EXPIRED
    expired = verifier.verify(raw_body: raw, headers: signed[:headers], now: BASE_NOW + 301)
    refute expired[:valid]
    assert_equal "WEBHOOK_REPLAY_EXPIRED", expired[:code]

    future = verifier.verify(raw_body: raw, headers: signed[:headers], now: BASE_NOW - 301)
    refute future[:valid]
    assert_equal "WEBHOOK_REPLAY_EXPIRED", future[:code]

    # Header vs body delivery_id mismatch -> 401 delivery_id_mismatch
    other_id = "01950000-0000-7000-8000-000000000199"
    mismatch_headers = signed[:headers].merge("X-DOS-Legal-Delivery-Id" => other_id)
    mismatch = verifier.verify(raw_body: raw, headers: mismatch_headers, now: BASE_NOW)
    refute mismatch[:valid]
    assert_equal 401, mismatch[:status]
    assert_equal "delivery_id_mismatch", mismatch[:reason]

    # Duplicate / comma-joined header -> 401 fail-closed
    dup_headers = signed[:headers].merge("X-DOS-Legal-Signature" => "#{signed[:signature]}, #{signed[:signature]}")
    dup_res = verifier.verify(raw_body: raw, headers: dup_headers, now: BASE_NOW)
    refute dup_res[:valid]
    assert_equal 401, dup_res[:status]

    # Missing headers -> 401 fail-closed
    missing_res = verifier.verify(raw_body: raw, headers: {}, now: BASE_NOW)
    refute missing_res[:valid]
    assert_equal 401, missing_res[:status]
  end

  # ---------------------------------------------------------------------------
  # 5. LegalComplianceGuard: EXECUTION_GATE_BLOCKED, #11148, VBHN, #545, 5M VND
  # ---------------------------------------------------------------------------

  def test_compliance_guard_invoice_risk_and_law_48_2024_5m_vnd
    guard = DosLawRails::LegalComplianceGuard.new

    # EXECUTION_GATE_BLOCKED -> HOLD_PAYMENT
    blocked = guard.evaluate_invoice_vendor_risk(
      tax_code: "0101234567",
      invoice_date: "2026-07-15",
      invoice_amount_vnd: 6_000_000,
      payment_method: "bank_transfer",
      api_error: { "code" => "EXECUTION_GATE_BLOCKED", "message" => "Rule unapproved" }
    )
    assert_equal "HOLD", blocked["decision"]
    assert_equal "HOLD_PAYMENT", blocked["payment_action"]
    assert_equal true, blocked["execution_gate_blocked"]

    clean_summary = {
      "tax_code" => "0101234567",
      "overall_status" => "no_adverse_record",
      "confirmed_signals" => [],
      "entity_profile" => { "degraded" => false }
    }
    clean_resp_2025 = {
      "tax_code" => "0101234567",
      "invoice_date" => "2025-07-01",
      "temporal_verdict" => "no_notice_recorded_verify_directly",
      "triggering_notices" => [],
      "applicable_regime" => { "gate4_approved" => true },
      "business_risk_summary" => clean_summary
    }
    clean_resp_2026 = {
      "tax_code" => "0101234567",
      "invoice_date" => "2026-07-15",
      "temporal_verdict" => "no_notice_recorded_verify_directly",
      "triggering_notices" => [],
      "applicable_regime" => { "gate4_approved" => true },
      "business_risk_summary" => clean_summary
    }

    # Law 48/2024/QH15 >= 5,000,000 VND paid in cash or VN cash aliases -> HOLD
    ["cash", "TM", "Tiền mặt", "tien_mat", "TM/CK", "petty_cash"].each do |cash_method|
      cash_hold = guard.evaluate_invoice_vendor_risk(
        tax_code: "0101234567",
        invoice_date: "2025-07-01",
        invoice_amount_vnd: 5_000_000,
        payment_method: cash_method,
        api_response: clean_resp_2025
      )
      assert_equal "HOLD", cash_hold["decision"], "Expected HOLD for payment_method=#{cash_method.inspect}"
      assert_includes cash_hold["reasons"], "CASHLESS_PROOF_REQUIRED_LAW_48_2024"
      assert_equal 5_000_000, cash_hold.dig("cashless_gate", "threshold_vnd")
      assert_equal "48/2024/QH15", cash_hold.dig("cashless_gate", "legal_basis")
    end

    # Unknown / unverified non-empty payment_method >= 5,000,000 VND -> fail-closed HOLD
    unknown_pm = guard.evaluate_invoice_vendor_risk(
      tax_code: "0101234567",
      invoice_date: "2026-07-15",
      invoice_amount_vnd: 5_000_000,
      payment_method: "unknown",
      api_response: clean_resp_2026
    )
    assert_equal "HOLD", unknown_pm["decision"]
    assert_includes unknown_pm["reasons"], "UNVERIFIED_CASHLESS_PAYMENT_METHOD"

    # Malformed non-Hash api_error returns structured HOLD (never raises TypeError)
    malformed_err = guard.evaluate_invoice_vendor_risk(
      tax_code: "0101234567",
      invoice_date: "2026-07-15",
      api_error: "bad_string_error"
    )
    assert_equal "HOLD", malformed_err["decision"]
    assert_includes malformed_err["reasons"], "INVALID_PAYLOAD"

    # Mismatched or missing tax_code / invoice_date in api_response -> fail-closed HOLD
    mismatch_tax = guard.evaluate_invoice_vendor_risk(
      tax_code: "0101234567",
      invoice_date: "2026-07-15",
      invoice_amount_vnd: 6_000_000,
      payment_method: "bank_transfer",
      api_response: clean_resp_2026.merge("tax_code" => "0309999999")
    )
    assert_equal "HOLD", mismatch_tax["decision"]
    assert_includes mismatch_tax["reasons"], "INVOICE_RESPONSE_MISMATCH"

    mismatch_date = guard.evaluate_invoice_vendor_risk(
      tax_code: "0101234567",
      invoice_date: "2026-07-15",
      invoice_amount_vnd: 6_000_000,
      payment_method: "bank_transfer",
      api_response: clean_resp_2026.merge("invoice_date" => "2026-07-14")
    )
    assert_equal "HOLD", mismatch_date["decision"]
    assert_includes mismatch_date["reasons"], "INVOICE_RESPONSE_MISMATCH"

    missing_keys_resp = guard.evaluate_invoice_vendor_risk(
      tax_code: "0101234567",
      invoice_date: "2026-07-15",
      invoice_amount_vnd: 6_000_000,
      payment_method: "bank_transfer",
      api_response: { "temporal_verdict" => "no_notice_recorded_verify_directly", "triggering_notices" => [], "applicable_regime" => { "gate4_approved" => true } }
    )
    assert_equal "HOLD", missing_keys_resp["decision"]
    assert_includes missing_keys_resp["reasons"], "INVOICE_RESPONSE_MISMATCH"

    # Missing or non-Array triggering_notices -> fail-closed HOLD
    missing_notices = guard.evaluate_invoice_vendor_risk(
      tax_code: "0101234567",
      invoice_date: "2026-07-15",
      invoice_amount_vnd: 6_000_000,
      payment_method: "bank_transfer",
      api_response: { "tax_code" => "0101234567", "invoice_date" => "2026-07-15", "temporal_verdict" => "no_notice_recorded_verify_directly", "applicable_regime" => { "gate4_approved" => true } }
    )
    assert_equal "HOLD", missing_notices["decision"]
    assert_includes missing_notices["reasons"], "INVALID_PAYLOAD"

    # applicable_regime missing, nil, or gate4_approved: false -> fail-closed HOLD (EXECUTION_GATE_BLOCKED)
    [
      clean_resp_2026.reject { |k, _| k == "applicable_regime" },
      clean_resp_2026.merge("applicable_regime" => nil),
      clean_resp_2026.merge("applicable_regime" => { "gate4_approved" => false })
    ].each do |unapproved_resp|
      gate4_hold = guard.evaluate_invoice_vendor_risk(
        tax_code: "0101234567",
        invoice_date: "2026-07-15",
        invoice_amount_vnd: 6_000_000,
        payment_method: "bank_transfer",
        api_response: unapproved_resp
      )
      assert_equal "HOLD", gate4_hold["decision"]
      assert_equal true, gate4_hold["execution_gate_blocked"]
      assert_includes gate4_hold["reasons"], "EXECUTION_GATE_BLOCKED"
    end

    # >= 5,000,000 VND with nil payment_method -> WARN
    unverified_pm = guard.evaluate_invoice_vendor_risk(
      tax_code: "0101234567",
      invoice_date: "2026-07-15",
      invoice_amount_vnd: 7_500_000,
      payment_method: nil,
      api_response: clean_resp_2026
    )
    assert_equal "WARN", unverified_pm["decision"]

    # issued_before_notice -> WARN + ALLOW_WITH_DOSSIER + dossier fields passed through
    dossier_res = guard.evaluate_invoice_vendor_risk(
      tax_code: "0101234567",
      invoice_date: "2026-07-15",
      invoice_amount_vnd: 12_000_000,
      payment_method: "bank_transfer",
      api_response: clean_resp_2026.merge(
        "temporal_verdict" => "issued_before_notice",
        "explanatory_dossier_checklist" => ["signed_contract", "bank_voucher", "delivery_note"],
        "earliest_subsequent_adverse_notice_date" => "2026-08-01"
      )
    )
    assert_equal "WARN", dossier_res["decision"]
    assert_equal "ALLOW_WITH_DOSSIER", dossier_res["payment_action"]
    assert_equal true, dossier_res["human_review_required"]
    assert_includes dossier_res["reasons"], "EXPLANATORY_DOSSIER_REQUIRED"
    assert_equal ["signed_contract", "bank_voucher", "delivery_note"], dossier_res["explanatory_dossier_checklist"]
    assert_equal "2026-08-01", dossier_res["earliest_subsequent_adverse_notice_date"]

    # issued_before_notice with unresolved cashless check (nil payment_method or nil amount) -> VERIFY_BEFORE_PAYMENT
    [
      { amount: 12_000_000, method: nil },
      { amount: nil, method: "bank_transfer" }
    ].each do |case_opts|
      dossier_cashless_warn = guard.evaluate_invoice_vendor_risk(
        tax_code: "0101234567",
        invoice_date: "2026-07-15",
        invoice_amount_vnd: case_opts[:amount],
        payment_method: case_opts[:method],
        api_response: clean_resp_2026.merge("temporal_verdict" => "issued_before_notice")
      )
      assert_equal "WARN", dossier_cashless_warn["decision"]
      assert_equal "VERIFY_BEFORE_PAYMENT", dossier_cashless_warn["payment_action"]
    end

    # business_risk_summary missing, mismatched tax_code, missing entity_profile/confirmed_signals, degraded, abnormal, or active confirmed signal -> HOLD
    [
      clean_resp_2026.reject { |k, _| k == "business_risk_summary" },
      clean_resp_2026.merge("business_risk_summary" => clean_summary.merge("tax_code" => "0309999999")),
      clean_resp_2026.merge("business_risk_summary" => { "tax_code" => "0101234567", "overall_status" => "no_adverse_record" }),
      clean_resp_2026.merge("business_risk_summary" => clean_summary.merge("entity_profile" => { "degraded" => true })),
      clean_resp_2026.merge("business_risk_summary" => clean_summary.merge("overall_status" => "tax_status_abnormal")),
      clean_resp_2026.merge("business_risk_summary" => clean_summary.merge("confirmed_signals" => [{ "is_active" => true }]))
    ].each do |adverse_summary_resp|
      res = guard.evaluate_invoice_vendor_risk(
        tax_code: "0101234567",
        invoice_date: "2026-07-15",
        invoice_amount_vnd: 12_000_000,
        payment_method: "bank_transfer",
        api_response: adverse_summary_resp
      )
      assert_equal "HOLD", res["decision"], "Expected HOLD for adverse/missing business_risk_summary: #{res.inspect}"
    end

    # Same-day multi-invoice total >= 5,000,000 VND with 3M cash invoice -> HOLD
    same_day_hold = guard.evaluate_invoice_vendor_risk(
      tax_code: "0101234567",
      invoice_date: "2026-07-15",
      invoice_amount_vnd: 3_000_000,
      same_day_total_vnd: 6_000_000,
      payment_method: "cash",
      api_response: clean_resp_2026
    )
    assert_equal "HOLD", same_day_hold["decision"]
    assert_includes same_day_hold["reasons"], "CASHLESS_PROOF_REQUIRED_LAW_48_2024"

    # Upstream applicable_regime.cashless_proof_required == "mandatory" with 3M cash invoice -> HOLD
    upstream_mandatory_hold = guard.evaluate_invoice_vendor_risk(
      tax_code: "0101234567",
      invoice_date: "2026-07-15",
      invoice_amount_vnd: 3_000_000,
      payment_method: "cash",
      api_response: clean_resp_2026.merge(
        "applicable_regime" => { "gate4_approved" => true, "cashless_proof_required" => "mandatory" }
      )
    )
    assert_equal "HOLD", upstream_mandatory_hold["decision"]
    assert_includes upstream_mandatory_hold["reasons"], "CASHLESS_PROOF_REQUIRED_LAW_48_2024"

    # >= 5,000,000 VND with bank_transfer & clean vendor -> ALLOW
    clean_bank = guard.evaluate_invoice_vendor_risk(
      tax_code: "0101234567",
      invoice_date: "2026-07-15",
      invoice_amount_vnd: 12_000_000,
      payment_method: "bank_transfer",
      api_response: clean_resp_2026
    )
    assert_equal "ALLOW", clean_bank["decision"]
    refute clean_bank["fail_closed"]

    # Missing invoice_amount_vnd NEVER fails open to ALLOW!
    # nil amount + nil/bank_transfer -> WARN (INVOICE_AMOUNT_REQUIRED); nil amount + cash -> HOLD
    [nil, "bank_transfer"].each do |pm|
      missing_amt = guard.evaluate_invoice_vendor_risk(
        tax_code: "0101234567",
        invoice_date: "2026-07-15",
        invoice_amount_vnd: nil,
        payment_method: pm,
        api_response: clean_resp_2026
      )
      assert_equal "WARN", missing_amt["decision"], "Missing amount with payment_method=#{pm.inspect} must WARN"
      assert_includes missing_amt["reasons"], "INVOICE_AMOUNT_REQUIRED"
      assert_equal true, missing_amt["human_review_required"]
    end

    missing_amt_cash = guard.evaluate_invoice_vendor_risk(
      tax_code: "0101234567",
      invoice_date: "2026-07-15",
      invoice_amount_vnd: nil,
      payment_method: "TM",
      api_response: clean_resp_2026
    )
    assert_equal "HOLD", missing_amt_cash["decision"]
    assert_includes missing_amt_cash["reasons"], "CASHLESS_PROOF_REQUIRED_LAW_48_2024"

    # Malformed non-String payment_method -> fail-closed HOLD
    non_str_pm = guard.evaluate_invoice_vendor_risk(
      tax_code: "0101234567",
      invoice_date: "2026-07-15",
      invoice_amount_vnd: 6_000_000,
      payment_method: 123,
      api_response: clean_resp_2026
    )
    assert_equal "HOLD", non_str_pm["decision"]
    assert_includes non_str_pm["reasons"], "UNVERIFIED_CASHLESS_PAYMENT_METHOD"

    # Non-finite Float::INFINITY amount fails closed -> HOLD
    inf_amount = guard.evaluate_invoice_vendor_risk(
      tax_code: "0101234567",
      invoice_date: "2026-07-15",
      invoice_amount_vnd: Float::INFINITY,
      payment_method: "bank_transfer",
      api_response: clean_resp_2026
    )
    assert_equal "HOLD", inf_amount["decision"]
    assert_includes inf_amount["reasons"], "INVALID_INVOICE_AMOUNT"
  end

  def test_compliance_guard_11148_impact_basis_and_vbhn_separation
    guard = DosLawRails::LegalComplianceGuard.new

    # unmapped_text_change -> HOLD + human_review_required
    unmapped = guard.evaluate_regulatory_impact(
      impact_response: {
        "impact_basis" => "unmapped_text_change",
        "impact_level" => "low",
        "human_review_required" => false,
        "diff_summary" => {
          "operative_amending_acts" => [
            { "doc_uri" => "vn/nd/2025/168-nd-cp", "doc_number" => "168/2025/NĐ-CP" }
          ],
          "consolidated_source_doc_uri" => "vn/vbhn/2025/08-vbhn-btc",
          "consolidated_source_doc_number" => "08/VBHN-BTC"
        }
      }
    )
    assert_equal "HOLD", unmapped["decision"]
    assert_equal true, unmapped["human_review_required"]
    assert_equal "UNMAPPED_TEXT_CHANGE_MANUAL_AUDIT_REQUIRED", unmapped["audit_status"]
    assert_equal 1, unmapped["operative_amending_acts"].length
    assert_equal "reference_only_vbhn", unmapped.dig("consolidated_vbhn_reference", "binding_authority")

    # VBHN sneaking into operative_amending_acts -> extracted & HOLD
    leaked_vbhn = guard.evaluate_regulatory_impact(
      impact_response: {
        "impact_basis" => "no_change",
        "impact_level" => "none",
        "human_review_required" => false,
        "diff_summary" => {
          "operative_amending_acts" => [
            { "doc_uri" => "vn/vbhn/2025/12-vbhn-vpqh", "doc_number" => "12/VBHN-VPQH" }
          ]
        }
      }
    )
    assert_equal "HOLD", leaked_vbhn["decision"]
    assert_equal 0, leaked_vbhn["operative_amending_acts"].length
    assert_equal 1, leaked_vbhn["unexpected_vbhn_in_operative_acts"].length
  end

  def test_compliance_guard_vbhn_citation_545_decree_and_canonical_tthc_codes
    guard = DosLawRails::LegalComplianceGuard.new

    # VBHN citation -> HOLD
    vbhn_cite = guard.evaluate_citation(
      cited_doc_number: "08/VBHN-BTC",
      doc_uri: "vn/vbhn/2025/08-vbhn-btc",
      as_of_date: "2026-07-15"
    )
    assert_equal "HOLD", vbhn_cite["decision"]
    assert_equal true, vbhn_cite["is_consolidated_vbhn"]
    assert_equal "reference_only_vbhn", vbhn_cite["binding_authority"]

    # #545 Decree 01/2021/NĐ-CP post-2025-07-01 -> HOLD recommending 168/2025/NĐ-CP (both URI forms!)
    ["vn/nd/2021/01-nd-cp", "vn/nd/2021/01-2021-nd-cp"].each do |uri_form|
      stale_545 = guard.evaluate_citation(
        cited_doc_number: "unknown-ref",
        doc_uri: uri_form,
        as_of_date: "2026-07-15"
      )
      assert_equal "HOLD", stale_545["decision"], "Expected HOLD for #545 URI #{uri_form}"
      assert_equal true, stale_545["superseded_decree_545"]
      assert_equal "168/2025/NĐ-CP", stale_545["replacement_decree"]
    end

    # Canonical DVCQG TTHC codes — verify exact non-swapped titles!
    assert_equal "Đăng ký thành lập doanh nghiệp", DosLawRails::LegalComplianceGuard::CANONICAL_TTHC_PROCEDURES["2.002043"]["title_vi"]
    assert_equal "Đăng ký khai sinh", DosLawRails::LegalComplianceGuard::CANONICAL_TTHC_PROCEDURES["1.001193"]["title_vi"]
    assert_equal "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế", DosLawRails::LegalComplianceGuard::CANONICAL_TTHC_PROCEDURES["1.004602"]["title_vi"]

    # 2.002043 Enterprise Registration citing 01/2021/NĐ-CP -> HOLD_DRIFT_DETECTED
    drift_2002043 = guard.evaluate_procedure_drift(
      code_or_slug: "2.002043",
      as_of_date: "2026-07-15",
      procedure_response: {
        "procedure_code" => "2.002043",
        "as_of_date" => "2026-07-15",
        "source_url" => "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
        "legal_basis_count" => 1,
        "linked_legal_basis_count" => 1,
        "legal_bases" => [
          { "doc_number" => "01/2021/NĐ-CP", "doc_uri" => "vn/nd/2021/01-nd-cp", "effectiveness_status" => "effective" }
        ]
      }
    )
    assert_equal "HOLD", drift_2002043["decision"]
    assert_equal "HOLD_DRIFT_DETECTED", drift_2002043["gate_status"]
    assert_equal "TTHC_LEGAL_BASIS_DRIFT", drift_2002043["error_code"]
    assert_equal "Đăng ký thành lập doanh nghiệp", drift_2002043.dig("canonical_procedure", "title_vi")

    # 1.001193 Birth Registration clean -> ALLOW
    clean_birth = guard.evaluate_procedure_drift(
      code_or_slug: "1.001193",
      as_of_date: "2026-07-15",
      procedure_response: {
        "procedure_code" => "1.001193",
        "as_of_date" => "2026-07-15",
        "source_url" => "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
        "legal_basis_count" => 1,
        "linked_legal_basis_count" => 1,
        "legal_bases" => [
          { "doc_number" => "60/2014/QH13", "doc_uri" => "vn/luat/2014/60-2014-qh13", "effectiveness_status" => "effective" }
        ]
      }
    )
    assert_equal "ALLOW", clean_birth["decision"]
    assert_equal "Đăng ký khai sinh", clean_birth.dig("canonical_procedure", "title_vi")

    # 1.004602 International Travel Licensing clean -> ALLOW
    clean_travel = guard.evaluate_procedure_drift(
      code_or_slug: "1.004602",
      as_of_date: "2026-07-15",
      procedure_response: {
        "procedure_code" => "1.004602",
        "as_of_date" => "2026-07-15",
        "source_url" => "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
        "legal_basis_count" => 1,
        "linked_legal_basis_count" => 1,
        "legal_bases" => [
          { "doc_number" => "09/2017/QH14", "doc_uri" => "vn/luat/2017/09-2017-qh14", "effectiveness_status" => "effective" }
        ]
      }
    )
    assert_equal "ALLOW", clean_travel["decision"]
    assert_equal "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế", clean_travel.dig("canonical_procedure", "title_vi")

    # Slug mismatch and as_of_date mismatch -> fail-closed HOLD
    slug_mismatch = guard.evaluate_procedure_drift(
      code_or_slug: "dang-ky-khai-sinh",
      as_of_date: "2026-07-15",
      procedure_response: {
        "procedure_code" => "1.004602",
        "slug" => "cap-giay-phep-lu-hanh-quoc-te",
        "as_of_date" => "2026-07-15",
        "source_url" => "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
        "legal_bases" => [{ "doc_number" => "09/2017/QH14", "doc_uri" => "vn/luat/2017/09-2017-qh14", "effectiveness_status" => "effective" }]
      }
    )
    assert_equal "HOLD", slug_mismatch["decision"]
    assert_equal "PROCEDURE_CODE_MISMATCH", slug_mismatch["error_code"]

    date_mismatch = guard.evaluate_procedure_drift(
      code_or_slug: "1.001193",
      as_of_date: "2026-07-15",
      procedure_response: {
        "procedure_code" => "1.001193",
        "as_of_date" => "2025-01-01",
        "source_url" => "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
        "legal_bases" => [{ "doc_number" => "60/2014/QH13", "doc_uri" => "vn/luat/2014/60-2014-qh13", "effectiveness_status" => "effective" }]
      }
    )
    assert_equal "HOLD", date_mismatch["decision"]
    assert_equal "PROCEDURE_AS_OF_DATE_MISMATCH", date_mismatch["error_code"]

    # Non-DVCQG URL blocked
    bad_url = guard.evaluate_procedure_drift(
      code_or_slug: "1.001193",
      as_of_date: "2026-07-15",
      procedure_response: {
        "procedure_code" => "1.001193",
        "as_of_date" => "2026-07-15",
        "source_url" => "https://evil.example.com/tthc",
        "legal_bases" => [{ "doc_number" => "60/2014/QH13", "doc_uri" => "vn/luat/2014/60-2014-qh13", "effectiveness_status" => "effective" }]
      }
    )
    assert_equal "HOLD", bad_url["decision"]
    assert_equal "HOLD_UNVERIFIED_SOURCE", bad_url["gate_status"]
    assert_nil bad_url["source_url"]

    # Invalid as_of_date fails closed -> HOLD
    bad_date = guard.evaluate_procedure_drift(code_or_slug: "1.001193", as_of_date: "not-a-date")
    assert_equal "HOLD", bad_date["decision"]
    assert_equal "INVALID_AS_OF_DATE", bad_date["error_code"]

    # Mismatched procedure_code in response (1.001193 returned for 2.002043 request) -> fail-closed HOLD
    mismatch_proc = guard.evaluate_procedure_drift(
      code_or_slug: "2.002043",
      as_of_date: "2026-07-15",
      procedure_response: {
        "procedure_code" => "1.001193",
        "source_url" => "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
        "legal_bases" => [{ "doc_number" => "60/2014/QH13", "doc_uri" => "vn/luat/2014/60-2014-qh13", "effectiveness_status" => "effective" }]
      }
    )
    assert_equal "HOLD", mismatch_proc["decision"]
    assert_equal "PROCEDURE_CODE_MISMATCH", mismatch_proc["error_code"]

    # Malformed evidence_pack string in verify_response -> structured HOLD (no TypeError)
    malformed_cite = guard.evaluate_citation(
      cited_doc_number: "59/2020/QH14",
      as_of_date: "2026-07-15",
      verify_response: { "verdict" => "supported", "citation_exists" => true, "effective_on_date" => true, "evidence_pack" => "not_a_hash" }
    )
    assert_equal "HOLD", malformed_cite["decision"]
    assert_includes malformed_cite["reasons"], "INVALID_PAYLOAD"

    # Missing cited_doc_number -> HOLD
    missing_cited = guard.evaluate_citation(cited_doc_number: "  ", as_of_date: "2026-07-15")
    assert_equal "HOLD", missing_cited["decision"]
    assert_includes missing_cited["reasons"], "INVALID_CITATION_PARAMETERS"

    # Mismatched evidence doc_number or query_as_of_date -> HOLD (CITATION_RESPONSE_MISMATCH)
    mismatched_cite = guard.evaluate_citation(
      cited_doc_number: "59/2020/QH14",
      as_of_date: "2026-07-15",
      verify_response: {
        "verdict" => "supported",
        "citation_exists" => true,
        "effective_on_date" => true,
        "evidence_pack" => {
          "query_as_of_date" => "2026-07-15",
          "evidence" => [{ "doc_number" => "48/2024/QH15", "doc_uri" => "vn/luat/2024/48-2024-qh15" }]
        }
      }
    )
    assert_equal "HOLD", mismatched_cite["decision"]
    assert_includes mismatched_cite["reasons"], "CITATION_RESPONSE_MISMATCH"

    # Matching operative gold primary citation & query_as_of_date & doc_uri -> ALLOW
    valid_cite = guard.evaluate_citation(
      cited_doc_number: "59/2020/QH14",
      doc_uri: "vn/luat/2020/59-2020-qh14",
      as_of_date: "2026-07-15",
      verify_response: {
        "verdict" => "supported",
        "citation_exists" => true,
        "effective_on_date" => true,
        "evidence_pack" => {
          "query_as_of_date" => "2026-07-15",
          "confidence" => "high",
          "evidence" => [{
            "doc_number" => "59/2020/QH14",
            "doc_uri" => "vn/luat/2020/59-2020-qh14",
            "node_uri" => "vn/luat/2020/59-2020-qh14/art-1",
            "effectiveness_at_date" => "effective",
            "quality_tier" => "gold"
          }]
        }
      }
    )
    assert_equal "ALLOW", valid_cite["decision"]
    assert_equal "primary_operative_law", valid_cite["binding_authority"]

    # Fail-closed HOLD on insufficient_evidence, missing confidence, expired, not_yet_effective, bronze, or doc_uri mismatch
    [
      { pack: { "query_as_of_date" => "2026-07-15", "confidence" => "insufficient_evidence", "evidence" => [{ "doc_number" => "59/2020/QH14", "doc_uri" => "vn/luat/2020/59-2020-qh14", "effectiveness_at_date" => "effective", "quality_tier" => "gold" }] }, reason: "INSUFFICIENT_EVIDENCE" },
      { pack: { "query_as_of_date" => "2026-07-15", "evidence" => [{ "doc_number" => "59/2020/QH14", "doc_uri" => "vn/luat/2020/59-2020-qh14", "effectiveness_at_date" => "effective", "quality_tier" => "gold" }] }, reason: "INSUFFICIENT_EVIDENCE" },
      { pack: { "query_as_of_date" => "2026-07-15", "confidence" => "high", "evidence" => [{ "doc_number" => "59/2020/QH14", "doc_uri" => "vn/luat/2020/59-2020-qh14", "effectiveness_at_date" => "expired", "quality_tier" => "gold" }] }, reason: "EVIDENCE_NOT_OPERATIVE" },
      { pack: { "query_as_of_date" => "2026-07-15", "confidence" => "high", "evidence" => [{ "doc_number" => "59/2020/QH14", "doc_uri" => "vn/luat/2020/59-2020-qh14", "effectiveness_at_date" => "not_yet_effective", "quality_tier" => "gold" }] }, reason: "EVIDENCE_NOT_OPERATIVE" },
      { pack: { "query_as_of_date" => "2026-07-15", "confidence" => "high", "evidence" => [{ "doc_number" => "59/2020/QH14", "doc_uri" => "vn/luat/2020/59-2020-qh14", "effectiveness_at_date" => "effective", "quality_tier" => "bronze" }] }, reason: "INSUFFICIENT_EVIDENCE" },
      { doc_uri: "vn/luat/2020/59-2020-qh14", pack: { "query_as_of_date" => "2026-07-15", "confidence" => "high", "evidence" => [{ "doc_number" => "59/2020/QH14", "doc_uri" => "vn/luat/2024/48-2024-qh15", "effectiveness_at_date" => "effective", "quality_tier" => "gold" }] }, reason: "CITATION_RESPONSE_MISMATCH" }
    ].each do |tc|
      hold_cite = guard.evaluate_citation(
        cited_doc_number: "59/2020/QH14",
        doc_uri: tc[:doc_uri],
        as_of_date: "2026-07-15",
        verify_response: {
          "verdict" => "supported",
          "citation_exists" => true,
          "effective_on_date" => true,
          "evidence_pack" => tc[:pack]
        }
      )
      assert_equal "HOLD", hold_cite["decision"], "Expected HOLD for #{tc[:reason]}"
      assert_includes hold_cite["reasons"], tc[:reason]
    end

    # Missing procedure_code in procedure_response -> HOLD (never falls back to catalog URL)
    missing_proc_code = guard.evaluate_procedure_drift(
      code_or_slug: "1.001193",
      as_of_date: "2026-07-15",
      procedure_response: {
        "legal_bases" => [{ "doc_number" => "60/2014/QH13", "doc_uri" => "vn/luat/2014/60-2014-qh13", "effectiveness_status" => "effective" }]
      }
    )
    assert_equal "HOLD", missing_proc_code["decision"]
    assert_equal "PROCEDURE_CODE_MISMATCH", missing_proc_code["error_code"]
    assert_equal false, missing_proc_code["source_url_verified"]

    # HS tariff EVFTA C/O warning -> WARN
    hs_evfta = guard.evaluate_hs_tariff(
      hs_code: "8471.30.20",
      regime: "EVFTA",
      hs_response: {
        "code" => "84713020",
        "source_url" => "https://customs.gov.vn/tariff/84713020",
        "rates" => [{ "regime" => "EVFTA", "rate" => "0%" }]
      }
    )
    assert_equal "WARN", hs_evfta["decision"]
    assert_equal true, hs_evfta["fta_co_verification_required"]
    assert_equal "84713020", hs_evfta["normalized_hs_code"]

    # Missing HS code in response -> fail-closed HOLD
    hs_missing_code = guard.evaluate_hs_tariff(
      hs_code: "8471.30.20",
      regime: "EVFTA",
      hs_response: {
        "source_url" => "https://customs.gov.vn/tariff/84713020",
        "rates" => [{ "regime" => "EVFTA", "rate" => "0%" }]
      }
    )
    assert_equal "HOLD", hs_missing_code["decision"]
    assert_includes hs_missing_code["reasons"], "HS_CODE_MISMATCH"

    # Malformed non-String HS regime fails closed -> HOLD
    bad_regime_type = guard.evaluate_hs_tariff(
      hs_code: "8471.30.20",
      regime: ["EVFTA"],
      hs_response: { "rates" => [{ "regime" => "EVFTA", "rate" => "0%" }] }
    )
    assert_equal "HOLD", bad_regime_type["decision"]
    assert_includes bad_regime_type["reasons"], "INVALID_HS_REGIME"

    # Mismatched HS code in response -> fail-closed HOLD
    hs_mismatch = guard.evaluate_hs_tariff(
      hs_code: "8471.30.20",
      regime: "EVFTA",
      hs_response: {
        "code" => "85171300",
        "source_url" => "https://customs.gov.vn/tariff/85171300",
        "rates" => [{ "regime" => "EVFTA", "rate" => "0%" }]
      }
    )
    assert_equal "HOLD", hs_mismatch["decision"]
    assert_equal true, hs_mismatch["human_review_required"]
    assert_includes hs_mismatch["reasons"], "HS_CODE_MISMATCH"
    assert_equal true, guard.evaluate("not_a_hash")["human_review_required"]
    assert_equal true, guard.evaluate({ "mode" => "unknown_mode" })["human_review_required"]
  end

  # ---------------------------------------------------------------------------
  # 6. RackWebhookMiddleware: 200 / 401 / 405 / 409 / 413 / 500 Rollback
  # ---------------------------------------------------------------------------

  def test_rack_middleware_status_codes_and_error_rollback
    received_events = []
    failure_mode = nil
    logged_errors = []

    inner_app = lambda do |env|
      case failure_mode
      when :standard_error
        raise "boom with #{TEST_SECRET}"
      when :non_standard_exception
        raise NotImplementedError, "timeout-like Exception subclass"
      when :throw_warden
        throw :warden, :unauthorized
      when :status_429
        return [429, { "Content-Type" => "application/json" }, ['{"ok":false}']]
      end

      event = env[DosLawRails::RackWebhookMiddleware::ENV_EVENT_KEY]
      received_events << event if event
      # Mixed-case downstream headers should be normalized to Rack 3 lowercase
      [200, { "Content-Type" => "application/json", "Cache-Control" => "public, max-age=60" },
       [JSON.generate({ "ok" => true, "event_type" => event&.fetch("event_type", nil) })]]
    end

    mw = DosLawRails::RackWebhookMiddleware.new(
      inner_app,
      webhook_secret: TEST_SECRET,
      bounded_paths: ["/compliance/evaluate"],
      max_payload_bytes: 512,
      clock: -> { BASE_NOW },
      on_error: ->(_err, meta) { logged_errors << meta }
    )

    # Pass-through on non-webhook path; bounded_paths enforces 413 before controller
    st, _hdrs, _body = mw.call("REQUEST_METHOD" => "GET", "PATH_INFO" => "/other")
    assert_equal 200, st

    st, _hdrs, body = mw.call(
      "REQUEST_METHOD" => "POST",
      "PATH_INFO" => "/compliance/evaluate",
      "CONTENT_LENGTH" => "600",
      "rack.input" => StringIO.new("z" * 600)
    )
    assert_equal 413, st
    assert_equal "PAYLOAD_TOO_LARGE", JSON.parse(body.join).dig("error", "code")

    # 405 on GET /webhooks/dos-legal
    st, hdrs, _body = mw.call("REQUEST_METHOD" => "GET", "PATH_INFO" => "/webhooks/dos-legal")
    assert_equal 405, st
    assert_equal "POST", hdrs["allow"]
    assert hdrs.keys.all? { |k| k == k.downcase }

    # 413 on oversized payload
    big_body = "x" * 600
    st, _hdrs, body = mw.call(
      "REQUEST_METHOD" => "POST",
      "PATH_INFO" => "/webhooks/dos-legal",
      "CONTENT_LENGTH" => big_body.bytesize.to_s,
      "rack.input" => StringIO.new(big_body)
    )
    assert_equal 413, st
    assert_equal "PAYLOAD_TOO_LARGE", JSON.parse(body.join).dig("error", "code")

    # 401 on unsigned payload
    delivery_id = "01950000-0000-7000-8000-000000000201"
    raw = JSON.generate({ "event_type" => "legal.document.amended", "delivery_id" => delivery_id, "occurred_at" => "2026-07-15T10:20:00Z" })
    st, _hdrs, _body = mw.call(
      "REQUEST_METHOD" => "POST",
      "PATH_INFO" => "/webhooks/dos-legal",
      "CONTENT_LENGTH" => raw.bytesize.to_s,
      "rack.input" => StringIO.new(raw)
    )
    assert_equal 401, st

    # Valid signed request -> 200 + forwards env["dos_law.webhook_event"] + Rack 3 lowercase headers
    signed = DosLawRails::DosLawWebhookVerifier.sign_payload(TEST_SECRET, raw, timestamp: BASE_NOW, delivery_id: delivery_id)
    valid_env = {
      "REQUEST_METHOD" => "POST",
      "PATH_INFO" => "/webhooks/dos-legal",
      "CONTENT_LENGTH" => raw.bytesize.to_s,
      "HTTP_X_DOS_LEGAL_TIMESTAMP" => signed[:headers]["X-DOS-Legal-Timestamp"],
      "HTTP_X_DOS_LEGAL_DELIVERY_ID" => signed[:headers]["X-DOS-Legal-Delivery-Id"],
      "HTTP_X_DOS_LEGAL_SIGNATURE" => signed[:headers]["X-DOS-Legal-Signature"],
      "rack.input" => StringIO.new(raw)
    }

    st, hdrs, _body = mw.call(valid_env.merge("rack.input" => StringIO.new(raw)))
    assert_equal 200, st
    assert_equal "no-store", hdrs["cache-control"]
    assert_equal "nosniff", hdrs["x-content-type-options"]
    assert hdrs.keys.all? { |k| k == k.downcase }, "Expected Rack 3 lowercase headers, got #{hdrs.keys.inspect}"
    assert_equal 1, received_events.length
    assert_equal delivery_id, received_events[0]["delivery_id"]

    # Replay same delivery_id -> 409 DUPLICATE_DELIVERY
    st, _hdrs, body = mw.call(valid_env.merge("rack.input" => StringIO.new(raw)))
    assert_equal 409, st
    assert_equal "DUPLICATE_DELIVERY", JSON.parse(body.join).dig("error", "code")

    # Downstream StandardError (500) rolls back replay lock, logs redacted error, and allows retry!
    retry_id = "01950000-0000-7000-8000-000000000202"
    retry_raw = JSON.generate({ "event_type" => "legal.wiki.stale", "delivery_id" => retry_id, "occurred_at" => "2026-07-15T10:20:00Z" })
    retry_signed = DosLawRails::DosLawWebhookVerifier.sign_payload(TEST_SECRET, retry_raw, timestamp: BASE_NOW, delivery_id: retry_id)
    retry_env = {
      "REQUEST_METHOD" => "POST",
      "PATH_INFO" => "/webhooks/dos-legal",
      "CONTENT_LENGTH" => retry_raw.bytesize.to_s,
      "HTTP_X_DOS_LEGAL_TIMESTAMP" => retry_signed[:headers]["X-DOS-Legal-Timestamp"],
      "HTTP_X_DOS_LEGAL_DELIVERY_ID" => retry_signed[:headers]["X-DOS-Legal-Delivery-Id"],
      "HTTP_X_DOS_LEGAL_SIGNATURE" => retry_signed[:headers]["X-DOS-Legal-Signature"]
    }

    failure_mode = :standard_error
    st, _hdrs, body = mw.call(retry_env.merge("rack.input" => StringIO.new(retry_raw)))
    assert_equal 500, st
    refute_includes body.join, TEST_SECRET
    assert_equal 1, logged_errors.length
    refute_includes logged_errors[0][:redacted_message], TEST_SECRET

    # Non-StandardError Exception subclass propagates AND releases in-flight lock!
    failure_mode = :non_standard_exception
    assert_raises(NotImplementedError) do
      mw.call(retry_env.merge("rack.input" => StringIO.new(retry_raw)))
    end
    refute mw.replay_cache.duplicate?(retry_id), "In-flight lock must be released on Exception subclass"

    # Non-local `throw :warden` propagates AND releases in-flight lock!
    failure_mode = :throw_warden
    caught = catch(:warden) do
      mw.call(retry_env.merge("rack.input" => StringIO.new(retry_raw)))
      :not_thrown
    end
    assert_equal :unauthorized, caught
    refute mw.replay_cache.duplicate?(retry_id), "In-flight lock must be released on throw"

    # Non-2xx downstream status (e.g., 429) releases replay lock so retry succeeds!
    failure_mode = :status_429
    st, _hdrs, _body = mw.call(retry_env.merge("rack.input" => StringIO.new(retry_raw)))
    assert_equal 429, st
    refute mw.replay_cache.duplicate?(retry_id), "In-flight lock must be released on 429"

    # Subsequent retry now succeeds with 200!
    failure_mode = nil
    st, _hdrs, _body = mw.call(retry_env.merge("rack.input" => StringIO.new(retry_raw)))
    assert_equal 200, st
  end

  # ---------------------------------------------------------------------------
  # 7. Live Loopback DemoServer (Pure TCPServer, Zero WEBrick)
  # ---------------------------------------------------------------------------

  def test_demo_server_rejects_non_loopback_bind
    assert_raises(DosLawRails::SecurityError) do
      DosLawRails::DemoServer.new(webhook_secret: TEST_SECRET, host: "0.0.0.0", port: 0)
    end
  end

  def test_demo_server_live_loopback_http_requests
    server = DosLawRails::DemoServer.new(
      webhook_secret: TEST_SECRET,
      host: "127.0.0.1",
      port: 0,
      max_payload_bytes: 2048,
      clock: -> { BASE_NOW }
    )
    server.start

    begin
      uri = URI.parse(server.base_url)

      # 1. GET /healthz
      res = Net::HTTP.get_response(URI.parse("#{server.base_url}/healthz"))
      assert_equal "200", res.code
      assert_equal "no-store", res["Cache-Control"]
      assert_equal "nosniff", res["X-Content-Type-Options"]
      health = JSON.parse(res.body)
      assert_equal true, health["ok"]
      assert_equal "0.53.0", health["version"]

      # 2. POST /webhooks/dos-legal (valid -> 200, replay -> 409, tampered -> 401, oversized -> 413)
      delivery_id = "01950000-0000-7000-8000-000000000301"
      raw = JSON.generate({
        "event_type" => "business.risk.detected",
        "delivery_id" => delivery_id,
        "occurred_at" => "2026-07-15T10:20:00Z",
        "tax_code" => "0101234567"
      })
      signed = DosLawRails::DosLawWebhookVerifier.sign_payload(TEST_SECRET, raw, timestamp: BASE_NOW, delivery_id: delivery_id)

      post_req = Net::HTTP::Post.new("/webhooks/dos-legal")
      post_req["Content-Type"] = "application/json"
      signed[:headers].each { |k, v| post_req[k] = v }
      post_req.body = raw

      res1 = Net::HTTP.start(uri.host, uri.port) { |http| http.request(post_req) }
      assert_equal "200", res1.code
      body1 = JSON.parse(res1.body)
      assert_equal "BusinessRiskDetectedWebhookEvent", body1["branch"]
      assert_equal "hold_vendor_payments_for_review", body1["action"]

      # Replay -> 409
      res2 = Net::HTTP.start(uri.host, uri.port) { |http| http.request(post_req) }
      assert_equal "409", res2.code

      # Tampered -> 401
      bad_req = Net::HTTP::Post.new("/webhooks/dos-legal")
      signed[:headers].each { |k, v| bad_req[k] = v }
      bad_req["X-DOS-Legal-Signature"] = "v1=#{'0' * 64}"
      bad_req.body = raw
      res3 = Net::HTTP.start(uri.host, uri.port) { |http| http.request(bad_req) }
      assert_equal "401", res3.code

      # Oversized -> 413
      big_req = Net::HTTP::Post.new("/webhooks/dos-legal")
      big_req.body = "a" * 3000
      res4 = Net::HTTP.start(uri.host, uri.port) { |http| http.request(big_req) }
      assert_equal "413", res4.code
      assert_equal "PAYLOAD_TOO_LARGE", JSON.parse(res4.body).dig("error", "code")

      # 3. POST /compliance/evaluate — Law 48/2024/QH15 5M VND cash HOLD
      eval_req = Net::HTTP::Post.new("/compliance/evaluate")
      eval_req["Content-Type"] = "application/json"
      eval_req.body = JSON.generate({
        "mode" => "invoice_risk",
        "tax_code" => "0101234567",
        "invoice_date" => "2026-07-15",
        "invoice_amount_vnd" => 5_500_000,
        "payment_method" => "cash",
        "api_response" => {
          "tax_code" => "0101234567",
          "invoice_date" => "2026-07-15",
          "temporal_verdict" => "no_notice_recorded_verify_directly",
          "triggering_notices" => [],
          "applicable_regime" => { "gate4_approved" => true },
          "business_risk_summary" => { "tax_code" => "0101234567", "overall_status" => "no_adverse_record", "confirmed_signals" => [], "entity_profile" => { "degraded" => false } }
        }
      })
      res5 = Net::HTTP.start(uri.host, uri.port) { |http| http.request(eval_req) }
      assert_equal "200", res5.code
      assert_equal "HOLD", JSON.parse(res5.body).dig("result", "decision")

      # 4. POST /compliance/evaluate — pre-HTTP dos_sk_ leak blocked (400)
      leak_req = Net::HTTP::Post.new("/compliance/evaluate")
      leak_req["Content-Type"] = "application/json"
      leak_req.body = JSON.generate({ "mode" => "citation", "cited_doc_number" => "dos_sk_mock_leaked_key" })
      res6 = Net::HTTP.start(uri.host, uri.port) { |http| http.request(leak_req) }
      assert_equal "400", res6.code
      assert_equal "PRE_HTTP_SECRET_LEAK_BLOCKED", JSON.parse(res6.body).dig("error", "code")

      # 5. Transfer-Encoding rejected cleanly (400)
      te_sock = TCPSocket.new(uri.host, uri.port)
      te_sock.write("POST /compliance/evaluate HTTP/1.1\r\nHost: 127.0.0.1\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n")
      te_resp = te_sock.read
      te_sock.close
      assert_includes te_resp, "HTTP/1.1 400 Bad Request"
      assert_includes te_resp, "UNSUPPORTED_TRANSFER_ENCODING"
    ensure
      server.stop
    end
  end
end
