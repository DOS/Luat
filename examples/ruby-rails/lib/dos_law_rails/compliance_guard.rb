# frozen_string_literal: true

# Apache-2.0 — Fail-Closed Vietnam Enterprise Legal Compliance Guard Engine

module DosLawRails
  # Fail-closed (`HOLD` / `WARN` / `ALLOW`) enterprise legal compliance decision engine
  # covering:
  # - `EXECUTION_GATE_BLOCKED` fail-closed payment hold (`HOLD_PAYMENT`)
  # - Law `48/2024/QH15` `5,000,000 VND` cashless e-invoice threshold (effective `2025-07-01`)
  # - `#11148` Regulatory Impact `impact_basis` (`mapped_obligations`, `unmapped_text_change`,
  #   `no_change`) & `operative_amending_acts` vs non-operative `VBHN` reference separation
  # - Citation verification & VBHN non-operative warning
  # - `#545` Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` (`2025-07-01`) supersession guard
  # - Canonical DVCQG TTHC codes (`2.002043` Enterprise / `1.001193` Birth /
  #   `1.004602` International Travel — never swapped!) + legal-basis drift guard
  # - Pre-HTTP HS code normalization & 16-regime preferential FTA C/O verification
  class LegalComplianceGuard
    DECISION_RANK = { "ALLOW" => 0, "WARN" => 1, "HOLD" => 2 }.freeze

    # Statutory cutover dates & thresholds
    LAW_48_2024_EFFECTIVE_DATE = "2025-07-01"
    LAW_48_2024_CASHLESS_THRESHOLD_VND = 5_000_000
    PRE_2025_CASHLESS_THRESHOLD_VND = 20_000_000
    MAX_AMOUNT_VND = 1_000_000_000_000_000
    DECREE_168_2025_EFFECTIVE_DATE = "2025-07-01"
    DECREE_70_2025_EFFECTIVE_DATE = "2025-06-01"
    DECREE_254_2026_EFFECTIVE_DATE = "2026-07-01"

    CONDITIONAL_ALLOW_VERDICTS = %w[
      no_notice_recorded_verify_directly
      issued_before_notice
    ].freeze

    INVOICE_TEMPORAL_VERDICTS = %w[
      no_notice_recorded_verify_directly
      issued_before_notice
      issued_during_adverse_notice_window
      seller_status_abnormal_date_unknown
      seller_status_unverified
      seller_not_found
      verification_required_unapproved_rule
    ].freeze

    REGULATORY_IMPACT_BASES = %w[
      mapped_obligations
      unmapped_text_change
      no_change
    ].freeze

    REGULATORY_IMPACT_LEVELS = %w[none low medium high critical].freeze
    ELEVATED_IMPACT_LEVELS = %w[medium high critical].freeze
    BINDING_CONFIDENCE_LEVELS = %w[high medium].freeze
    OPERATIVE_EFFECTIVENESS_STATUSES = %w[effective amended].freeze
    BINDING_QUALITY_TIERS = %w[gold].freeze

    # Canonical DVCQG TTHC procedure catalog — exact titles strictly bound to codes.
    CANONICAL_TTHC_PROCEDURES = {
      "2.002043" => {
        "procedure_code" => "2.002043",
        "title_vi" => "Đăng ký thành lập doanh nghiệp",
        "title_en" => "Enterprise Registration",
        "domain" => "enterprise",
        "source_url" => "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043"
      }.freeze,
      "1.001193" => {
        "procedure_code" => "1.001193",
        "title_vi" => "Đăng ký khai sinh",
        "title_en" => "Birth Registration",
        "domain" => "civil_status",
        "source_url" => "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"
      }.freeze,
      "1.004602" => {
        "procedure_code" => "1.004602",
        "title_vi" => "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
        "title_en" => "International Travel Business Licensing",
        "domain" => "tourism",
        "source_url" => "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602"
      }.freeze
    }.freeze

    DECREE_01_2021_RE = /(?:\b01\/2021\/N[ĐD]-CP\b|\bvn\/nd\/2021\/01(?:-2021)?-nd-cp\b)/i

    # Vietnamese e-invoice & accounting cash payment method aliases (always HOLD >= threshold).
    CASH_PAYMENT_METHODS = [
      "cash", "tm", "tiền mặt", "tien mat", "tien_mat", "tien-mat",
      "tm/ck", "ck/tm", "petty_cash", "petty cash", "petty-cash", "cod"
    ].freeze

    # Strictly allowlisted verified non-cash payment methods (ALLOW >= threshold).
    VERIFIED_CASHLESS_METHODS = [
      "bank_transfer", "bank transfer", "bank-transfer",
      "ck", "chuyển khoản", "chuyen khoan", "chuyen_khoan", "chuyen-khoan",
      "wire", "wire_transfer", "ach", "napas", "qr_bank",
      "card", "credit_card", "debit_card", "e_wallet", "ewallet",
      "non_cash", "non-cash", "cashless", "offset", "clearing", "bu_tru", "bù trừ"
    ].freeze

    # 1. E-Invoice Vendor Risk & Law 48/2024/QH15 5,000,000 VND Cashless Gate
    def evaluate_invoice_vendor_risk(
      tax_code:,
      invoice_date:,
      invoice_amount_vnd: nil,
      same_day_total_vnd: nil,
      payment_method: nil,
      api_response: nil,
      api_error: nil
    )
      reasons = []
      warnings = []

      unless Security.valid_tax_code?(tax_code)
        return hold_invoice_result(
          tax_code: tax_code,
          invoice_date: invoice_date,
          execution_gate_blocked: false,
          reasons: ["INVALID_TAX_CODE"],
          warnings: ["Seller tax code failed strict ASCII Vietnamese MST/CCCD validation (10, 10-3, or 12 digits)."]
        )
      end

      clean_date = Security.normalize_iso_date(invoice_date)
      unless clean_date
        return hold_invoice_result(
          tax_code: tax_code.strip,
          invoice_date: invoice_date,
          execution_gate_blocked: false,
          reasons: ["INVALID_INVOICE_DATE"],
          warnings: ["Invoice date must be a valid ISO YYYY-MM-DD calendar date."]
        )
      end

      upstream_cashless_mandatory =
        api_response.is_a?(Hash) && (
          api_response["cashless_proof_requirement"].to_s == "mandatory" ||
          (api_response["applicable_regime"].is_a?(Hash) &&
            (api_response["applicable_regime"]["cashless_proof_required"] == "mandatory" ||
             api_response["applicable_regime"]["cashless_proof_required"] == true))
        )

      cashless = evaluate_cashless_threshold(
        invoice_date: clean_date,
        invoice_amount_vnd: invoice_amount_vnd,
        same_day_total_vnd: same_day_total_vnd,
        payment_method: payment_method,
        upstream_mandatory: upstream_cashless_mandatory
      )

      if api_error
        unless api_error.is_a?(Hash)
          return hold_invoice_result(
            tax_code: tax_code.strip,
            invoice_date: clean_date,
            execution_gate_blocked: false,
            reasons: ["INVALID_PAYLOAD"],
            warnings: ["Malformed api_error field; expected JSON object."]
          )
        end
        err_code = (api_error["code"] || api_error[:code] || "INTERNAL_ERROR").to_s
        err_msg = Security.redact_secrets((api_error["message"] || api_error[:message] || "Upstream API error").to_s)
        is_gate_blocked = (err_code == "EXECUTION_GATE_BLOCKED")
        reasons << err_code
        warnings << err_msg
        warnings.concat(cashless["warnings"])
        return {
          "decision" => "HOLD",
          "payment_action" => "HOLD_PAYMENT",
          "fail_closed" => true,
          "human_review_required" => true,
          "execution_gate_blocked" => is_gate_blocked,
          "tax_code" => tax_code.strip,
          "invoice_date" => clean_date,
          "cashless_gate" => cashless,
          "reasons" => reasons.uniq,
          "warnings" => warnings.uniq,
          "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
        }
      end

      if !api_response.nil? && !api_response.is_a?(Hash)
        return hold_invoice_result(
          tax_code: tax_code.strip,
          invoice_date: clean_date,
          execution_gate_blocked: false,
          reasons: ["INVALID_PAYLOAD"],
          warnings: ["Malformed api_response field; expected JSON object."]
        )
      end

      decision = "ALLOW"
      execution_gate_blocked = false

      if cashless["decision"] == "HOLD"
        decision = raise_decision(decision, "HOLD")
        reasons.concat(cashless["reasons"])
      elsif cashless["decision"] == "WARN"
        decision = raise_decision(decision, "WARN")
        reasons.concat(cashless["reasons"])
      end
      warnings.concat(cashless["warnings"])

      response_hash = api_response.is_a?(Hash) ? api_response : {}
      if response_hash["tax_code"].to_s.strip != tax_code.strip
        return hold_invoice_result(
          tax_code: tax_code.strip,
          invoice_date: clean_date,
          execution_gate_blocked: false,
          reasons: ["INVOICE_RESPONSE_MISMATCH"],
          warnings: ["Upstream api_response tax_code '#{response_hash['tax_code']}' is missing or does not match requested tax_code '#{tax_code.strip}'; fail-closed HOLD_PAYMENT."]
        )
      end
      if Security.normalize_iso_date(response_hash["invoice_date"].to_s) != clean_date
        return hold_invoice_result(
          tax_code: tax_code.strip,
          invoice_date: clean_date,
          execution_gate_blocked: false,
          reasons: ["INVOICE_RESPONSE_MISMATCH"],
          warnings: ["Upstream api_response invoice_date '#{response_hash['invoice_date']}' is missing or does not match requested invoice_date '#{clean_date}'; fail-closed HOLD_PAYMENT."]
        )
      end

      verdict = response_hash["temporal_verdict"].is_a?(String) ? response_hash["temporal_verdict"].strip : "unknown_verdict"
      unless response_hash["triggering_notices"].is_a?(Array)
        return hold_invoice_result(
          tax_code: tax_code.strip,
          invoice_date: clean_date,
          execution_gate_blocked: false,
          reasons: ["INVALID_PAYLOAD"],
          warnings: ["Upstream api_response missing required triggering_notices Array; fail-closed HOLD_PAYMENT."]
        )
      end
      triggering_notices = response_hash["triggering_notices"]

      summary = response_hash["business_risk_summary"]
      unless summary.is_a?(Hash)
        return hold_invoice_result(
          tax_code: tax_code.strip,
          invoice_date: clean_date,
          execution_gate_blocked: false,
          reasons: ["INVALID_PAYLOAD"],
          warnings: ["Upstream api_response missing required business_risk_summary object; fail-closed HOLD_PAYMENT."]
        )
      end

      if summary["tax_code"].to_s.strip != tax_code.strip
        return hold_invoice_result(
          tax_code: tax_code.strip,
          invoice_date: clean_date,
          execution_gate_blocked: false,
          reasons: ["INVOICE_RESPONSE_MISMATCH"],
          warnings: ["Upstream business_risk_summary.tax_code '#{summary['tax_code']}' is missing or does not match requested tax_code '#{tax_code.strip}'; fail-closed HOLD_PAYMENT."]
        )
      end

      entity_profile = summary["entity_profile"]
      confirmed_signals = summary["confirmed_signals"]
      unless entity_profile.is_a?(Hash) && confirmed_signals.is_a?(Array)
        return hold_invoice_result(
          tax_code: tax_code.strip,
          invoice_date: clean_date,
          execution_gate_blocked: false,
          reasons: ["INVALID_PAYLOAD"],
          warnings: ["Upstream business_risk_summary missing required entity_profile object or confirmed_signals Array; fail-closed HOLD_PAYMENT."]
        )
      end

      unless entity_profile["degraded"] == false
        decision = raise_decision(decision, "HOLD")
        reasons << "PROVIDER_DEGRADED"
        warnings << "Business risk provider reported degraded or unverified status (entity_profile.degraded != false); fail-closed HOLD_PAYMENT."
      end

      applicable_regime = response_hash["applicable_regime"]
      unless applicable_regime.is_a?(Hash) && applicable_regime["gate4_approved"] == true
        execution_gate_blocked = true
        decision = raise_decision(decision, "HOLD")
        reasons << "EXECUTION_GATE_BLOCKED"
        warnings << "applicable_regime is missing, null, or gate4_approved is not true; fail-closed HOLD_PAYMENT."
      end

      dossier_checklist = response_hash["explanatory_dossier_checklist"].is_a?(Array) ? response_hash["explanatory_dossier_checklist"] : []
      earliest_subsequent_notice = response_hash["earliest_subsequent_adverse_notice_date"].is_a?(String) ? response_hash["earliest_subsequent_adverse_notice_date"] : nil

      if verdict == "verification_required_unapproved_rule"
        execution_gate_blocked = true
        decision = raise_decision(decision, "HOLD")
        reasons << "EXECUTION_GATE_BLOCKED"
        warnings << "Unapproved rule gate triggered (verification_required_unapproved_rule); fail-closed HOLD_PAYMENT."
      elsif !INVOICE_TEMPORAL_VERDICTS.include?(verdict)
        decision = raise_decision(decision, "HOLD")
        reasons << "UNKNOWN_TEMPORAL_VERDICT"
        warnings << "Unrecognized or missing temporal_verdict '#{verdict}'; fail-closed HOLD_PAYMENT."
      elsif !CONDITIONAL_ALLOW_VERDICTS.include?(verdict) || !triggering_notices.empty?
        decision = raise_decision(decision, "HOLD")
        reasons << verdict
        warnings << "Adverse or unverified supplier verdict '#{verdict}' with #{triggering_notices.length} notice(s); fail-closed HOLD_PAYMENT."
      elsif verdict == "no_notice_recorded_verify_directly"
        overall_status = summary["overall_status"].to_s.strip
        active_confirmed = summary["confirmed_signals"].is_a?(Array) &&
                           summary["confirmed_signals"].any? { |s| s.is_a?(Hash) && s["is_active"] == true }
        if overall_status != "no_adverse_record" || active_confirmed
          decision = raise_decision(decision, "HOLD")
          reasons << "ADVERSE_BUSINESS_RISK_SUMMARY"
          warnings << "business_risk_summary indicates overall_status='#{overall_status}' or active confirmed signal; fail-closed HOLD_PAYMENT."
        end
      elsif verdict == "issued_before_notice"
        decision = raise_decision(decision, "WARN")
        reasons << "EXPLANATORY_DOSSIER_REQUIRED"
        warnings << "Invoice issued before subsequent adverse notice; attach explanatory_dossier_checklist and obtain chief accountant sign-off before posting."
      end

      payment_action =
        if decision == "HOLD"
          "HOLD_PAYMENT"
        elsif verdict == "issued_before_notice" && cashless["decision"] == "ALLOW"
          "ALLOW_WITH_DOSSIER"
        elsif decision == "WARN"
          "VERIFY_BEFORE_PAYMENT"
        else
          "ALLOW_WITH_VERIFICATION"
        end

      {
        "decision" => decision,
        "payment_action" => payment_action,
        "fail_closed" => decision == "HOLD",
        "human_review_required" => decision != "ALLOW",
        "execution_gate_blocked" => execution_gate_blocked,
        "tax_code" => tax_code.strip,
        "invoice_date" => clean_date,
        "temporal_verdict" => verdict,
        "triggering_notices_count" => triggering_notices.length,
        "explanatory_dossier_checklist" => dossier_checklist,
        "earliest_subsequent_adverse_notice_date" => earliest_subsequent_notice,
        "cashless_gate" => cashless,
        "reasons" => reasons.uniq,
        "warnings" => warnings.uniq,
        "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
      }
    end

    # 2. #11148 Regulatory Impact Assessment (`impact_basis` + `operative_amending_acts` vs `VBHN`)
    def evaluate_regulatory_impact(impact_response:, api_error: nil)
      if api_error
        if api_error.is_a?(Hash)
          err_code = (api_error["code"] || api_error[:code] || "INTERNAL_ERROR").to_s
          err_msg = Security.redact_secrets((api_error["message"] || api_error[:message] || "Upstream error").to_s)
        else
          err_code = "INVALID_PAYLOAD"
          err_msg = "Malformed api_error field; expected JSON object."
        end
        return {
          "decision" => "HOLD",
          "audit_status" => "FAIL_CLOSED_API_ERROR",
          "fail_closed" => true,
          "human_review_required" => true,
          "impact_basis" => nil,
          "impact_level" => nil,
          "operative_amending_acts" => [],
          "consolidated_vbhn_reference" => nil,
          "unexpected_vbhn_in_operative_acts" => [],
          "reasons" => [err_code],
          "warnings" => [err_msg],
          "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
        }
      end

      if !impact_response.nil? && !impact_response.is_a?(Hash)
        return {
          "decision" => "HOLD",
          "audit_status" => "FAIL_CLOSED_INVALID_PAYLOAD",
          "fail_closed" => true,
          "human_review_required" => true,
          "impact_basis" => nil,
          "impact_level" => nil,
          "operative_amending_acts" => [],
          "consolidated_vbhn_reference" => nil,
          "unexpected_vbhn_in_operative_acts" => [],
          "reasons" => ["INVALID_PAYLOAD"],
          "warnings" => ["Malformed impact_response field; expected JSON object."],
          "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
        }
      end

      resp = impact_response.is_a?(Hash) ? impact_response : {}
      impact_basis = resp["impact_basis"].is_a?(String) ? resp["impact_basis"].strip : nil
      impact_level = resp["impact_level"].is_a?(String) ? resp["impact_level"].strip : nil
      api_human_review = resp.key?("human_review_required") ? resp["human_review_required"] : true

      diff_summary = resp["diff_summary"].is_a?(Hash) ? resp["diff_summary"] : {}
      operative_acts = []
      unexpected_vbhn_acts = []
      warnings = []
      reasons = []

      raw_acts = diff_summary["operative_amending_acts"].is_a?(Array) ? diff_summary["operative_amending_acts"] : []
      raw_acts.each do |act|
        next unless act.is_a?(Hash)

        if Security.consolidated_legal_doc_ref?(
          doc_uri: act["doc_uri"],
          doc_number: act["doc_number"],
          doc_type: act["doc_type"]
        )
          unexpected_vbhn_acts << act
        else
          operative_acts << act
        end
      end

      consolidated_ref = nil
      cons_uri = diff_summary["consolidated_source_doc_uri"]
      cons_num = diff_summary["consolidated_source_doc_number"]
      if (cons_uri || cons_num) && Security.consolidated_legal_doc_ref?(doc_uri: cons_uri, doc_number: cons_num)
        consolidated_ref = {
          "doc_uri" => cons_uri,
          "doc_number" => cons_num,
          "effective_date" => diff_summary["consolidated_source_effective_date"],
          "binding_authority" => "reference_only_vbhn"
        }
        warnings << "Consolidated document (VBHN) #{cons_num || cons_uri} is non-operative reference only; rely on operative_amending_acts for binding compliance."
      end

      unless unexpected_vbhn_acts.empty?
        reasons << "VBHN_IN_OPERATIVE_AMENDING_ACTS"
        warnings << "Detected #{unexpected_vbhn_acts.length} non-operative VBHN reference(s) inside operative_amending_acts; separated and held for legal review."
      end

      valid_basis = !impact_basis.nil? && REGULATORY_IMPACT_BASES.include?(impact_basis)
      valid_level = !impact_level.nil? && REGULATORY_IMPACT_LEVELS.include?(impact_level)

      unless valid_basis && valid_level
        reasons << "FAIL_CLOSED_UNKNOWN_BASIS"
        warnings << "Unrecognized impact_basis (#{impact_basis.inspect}) or impact_level (#{impact_level.inspect}); fail-closed HOLD."
        return {
          "decision" => "HOLD",
          "audit_status" => "FAIL_CLOSED_UNKNOWN_BASIS",
          "fail_closed" => true,
          "human_review_required" => true,
          "impact_basis" => impact_basis,
          "impact_level" => impact_level,
          "operative_amending_acts" => operative_acts,
          "consolidated_vbhn_reference" => consolidated_ref,
          "unexpected_vbhn_in_operative_acts" => unexpected_vbhn_acts,
          "reasons" => reasons.uniq,
          "warnings" => warnings.uniq,
          "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
        }
      end

      elevated = ELEVATED_IMPACT_LEVELS.include?(impact_level)
      requires_review = (api_human_review != false) ||
                        impact_basis == "unmapped_text_change" ||
                        elevated ||
                        !unexpected_vbhn_acts.empty?

      case impact_basis
      when "unmapped_text_change"
        decision = "HOLD"
        audit_status = "UNMAPPED_TEXT_CHANGE_MANUAL_AUDIT_REQUIRED"
        reasons << "UNMAPPED_TEXT_CHANGE"
        warnings << "Regulatory text changed without mapped compliance obligations (impact_basis=unmapped_text_change); mandatory human legal audit required."
      when "mapped_obligations"
        decision = (!unexpected_vbhn_acts.empty? || impact_level == "critical" || impact_level == "high") ? "HOLD" : "WARN"
        audit_status = "MAPPED_OBLIGATION_REVIEW_REQUIRED"
        reasons << "MAPPED_OBLIGATIONS_IMPACTED"
      when "no_change"
        if !unexpected_vbhn_acts.empty?
          decision = "HOLD"
          audit_status = "NO_CHANGE_REVIEW_FLAGGED"
        elsif requires_review
          decision = "WARN"
          audit_status = "NO_CHANGE_REVIEW_FLAGGED"
        else
          decision = "ALLOW"
          audit_status = "NO_CHANGE"
        end
      end

      {
        "decision" => decision,
        "audit_status" => audit_status,
        "fail_closed" => decision == "HOLD",
        "human_review_required" => requires_review,
        "impact_basis" => impact_basis,
        "impact_level" => impact_level,
        "operative_amending_acts" => operative_acts,
        "consolidated_vbhn_reference" => consolidated_ref,
        "unexpected_vbhn_in_operative_acts" => unexpected_vbhn_acts,
        "reasons" => reasons.uniq,
        "warnings" => warnings.uniq,
        "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
      }
    end

    # 3. Citation Verification, VBHN Non-Operative Separation & #545 Decree Guard
    def evaluate_citation(
      cited_doc_number:,
      doc_uri: nil,
      doc_type: nil,
      as_of_date: nil,
      verify_response: nil
    )
      reasons = []
      warnings = []
      effective_date_input = as_of_date.nil? ? today_vietnam_iso_date : as_of_date
      clean_date = Security.normalize_iso_date(effective_date_input)
      unless clean_date
        return {
          "decision" => "HOLD",
          "allowed_for_binding_decision" => false,
          "fail_closed" => true,
          "human_review_required" => true,
          "is_consolidated_vbhn" => false,
          "superseded_decree_545" => false,
          "replacement_decree" => nil,
          "binding_authority" => "invalid_as_of_date",
          "verdict" => "invalid_parameters",
          "primary_citations" => [],
          "consolidated_vbhn_citations" => [],
          "reasons" => ["INVALID_AS_OF_DATE"],
          "warnings" => ["as_of_date must be a valid ISO YYYY-MM-DD calendar date."],
          "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
        }
      end

      unless cited_doc_number.is_a?(String) && !cited_doc_number.strip.empty?
        return {
          "decision" => "HOLD",
          "allowed_for_binding_decision" => false,
          "fail_closed" => true,
          "human_review_required" => true,
          "is_consolidated_vbhn" => false,
          "superseded_decree_545" => false,
          "replacement_decree" => nil,
          "binding_authority" => "invalid_parameters",
          "verdict" => "invalid_parameters",
          "primary_citations" => [],
          "consolidated_vbhn_citations" => [],
          "reasons" => ["INVALID_CITATION_PARAMETERS"],
          "warnings" => ["cited_doc_number is required and must be a non-empty String."],
          "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
        }
      end

      is_vbhn = Security.consolidated_legal_doc_ref?(
        doc_uri: doc_uri,
        doc_number: cited_doc_number,
        doc_type: doc_type
      )
      if is_vbhn
        reasons << "REFERENCE_ONLY_VBHN"
        warnings << "Cited document '#{cited_doc_number || doc_uri}' is a consolidated editorial text (VBHN / Văn bản hợp nhất) with non-operative reference status; cite the operative primary act for binding legal decisions."
      end

      superseded_545 = decree_01_2021_superseded?(cited_doc_number, doc_uri, clean_date)
      if superseded_545
        reasons << "DECREE_01_2021_SUPERSEDED_BY_168_2025"
        warnings << "Decree 01/2021/NĐ-CP expired on 2025-07-01 and was replaced by Decree 168/2025/NĐ-CP (vn/nd/2025/168-nd-cp) on enterprise registration (#545)."
      end

      primary_citations = []
      vbhn_citations = []
      verdict = "unverified"
      citation_exists = false
      effective_on_date = false
      doc_matched = false
      as_of_matched = false
      confidence_ok = false
      saw_doc_number_match = false
      norm_cited = normalize_doc_number_key(cited_doc_number)
      clean_doc_uri = doc_uri.is_a?(String) ? doc_uri.strip.downcase : ""

      if !verify_response.nil? && !verify_response.is_a?(Hash)
        reasons << "INVALID_PAYLOAD"
        warnings << "Malformed verify_response field; expected JSON object."
      elsif verify_response.is_a?(Hash)
        verdict = verify_response["verdict"].is_a?(String) ? verify_response["verdict"].strip : "unknown"
        citation_exists = (verify_response["citation_exists"] == true)
        effective_on_date = (verify_response["effective_on_date"] == true)
        evidence_pack = verify_response["evidence_pack"]
        if !evidence_pack.nil? && !evidence_pack.is_a?(Hash)
          reasons << "INVALID_PAYLOAD"
          warnings << "Malformed verify_response.evidence_pack; expected JSON object."
        end
        if evidence_pack.is_a?(Hash)
          pack_as_of = Security.normalize_iso_date(evidence_pack["query_as_of_date"].to_s)
          as_of_matched = (pack_as_of == clean_date)
          unless as_of_matched
            reasons << "CITATION_RESPONSE_MISMATCH"
            warnings << "evidence_pack.query_as_of_date '#{evidence_pack['query_as_of_date']}' is missing or does not match requested as_of_date '#{clean_date}'."
          end

          pack_confidence = evidence_pack["confidence"].is_a?(String) ? evidence_pack["confidence"].strip.downcase : ""
          confidence_ok = BINDING_CONFIDENCE_LEVELS.include?(pack_confidence)
          unless confidence_ok
            reasons << "INSUFFICIENT_EVIDENCE"
            warnings << "evidence_pack.confidence '#{pack_confidence}' is insufficient for binding legal decisions (expected high or medium)."
          end
        end
        evidence_items = evidence_pack.is_a?(Hash) ? evidence_pack["evidence"] : nil
        if evidence_items.is_a?(Array)
          evidence_items.each do |item|
            next unless item.is_a?(Hash)

            item_uri = item["doc_uri"] || item["node_uri"]
            item_num = item["doc_number"]
            if Security.consolidated_legal_doc_ref?(doc_uri: item_uri, doc_number: item_num, doc_type: item["doc_type"])
              vbhn_citations << item
            else
              primary_citations << item
              next unless item_num.is_a?(String) && normalize_doc_number_key(item_num) == norm_cited

              saw_doc_number_match = true
              uri_ok =
                if clean_doc_uri.empty?
                  true
                else
                  cand_uris = [item["doc_uri"], item["node_uri"]].select { |u| u.is_a?(String) }.map { |u| u.strip.downcase }
                  cand_uris.any? { |u| u == clean_doc_uri || u.start_with?("#{clean_doc_uri}/") }
                end

              eff_status = item["effectiveness_at_date"].is_a?(String) ? item["effectiveness_at_date"].strip.downcase : ""
              tier = item["quality_tier"].is_a?(String) ? item["quality_tier"].strip.downcase : ""
              eff_ok = OPERATIVE_EFFECTIVENESS_STATUSES.include?(eff_status)
              tier_ok = BINDING_QUALITY_TIERS.include?(tier)

              unless uri_ok
                reasons << "CITATION_RESPONSE_MISMATCH"
                warnings << "Evidence URI '#{item_uri}' does not match caller-supplied doc_uri '#{doc_uri}'."
              end
              unless eff_ok
                reasons << "EVIDENCE_NOT_OPERATIVE"
                warnings << "Matched evidence item has non-operative effectiveness_at_date '#{eff_status}'."
              end
              unless tier_ok
                reasons << "INSUFFICIENT_EVIDENCE"
                warnings << "Matched evidence item quality_tier '#{tier}' is not gold; binding execution requires gold-verified evidence."
              end

              doc_matched = true if uri_ok && eff_ok && tier_ok
            end
          end
        end
      end

      if !vbhn_citations.empty? && primary_citations.empty? && !is_vbhn
        reasons << "EVIDENCE_PACK_VBHN_ONLY"
        warnings << "Evidence pack contains only consolidated VBHN references; verify operative primary legislation before execution."
      end

      if verify_response.is_a?(Hash) && !primary_citations.empty? && !saw_doc_number_match
        reasons << "CITATION_RESPONSE_MISMATCH"
        warnings << "No primary evidence item matched cited_doc_number '#{cited_doc_number}'; fail-closed HOLD."
      end

      binding_ok = !is_vbhn &&
                   !superseded_545 &&
                   verdict == "supported" &&
                   citation_exists &&
                   effective_on_date &&
                   confidence_ok &&
                   as_of_matched &&
                   doc_matched &&
                   !primary_citations.empty?

      unless binding_ok
        reasons << "CITATION_NOT_BINDING" if reasons.empty?
      end

      binding_authority =
        if is_vbhn
          "reference_only_vbhn"
        elsif superseded_545
          "superseded_decree_01_2021"
        elsif binding_ok
          "primary_operative_law"
        else
          "unverified_or_not_binding"
        end

      {
        "decision" => binding_ok ? "ALLOW" : "HOLD",
        "allowed_for_binding_decision" => binding_ok,
        "fail_closed" => !binding_ok,
        "human_review_required" => !binding_ok,
        "is_consolidated_vbhn" => is_vbhn,
        "superseded_decree_545" => superseded_545,
        "replacement_decree" => superseded_545 ? "168/2025/NĐ-CP" : nil,
        "binding_authority" => binding_authority,
        "verdict" => verdict,
        "primary_citations" => primary_citations,
        "consolidated_vbhn_citations" => vbhn_citations,
        "reasons" => reasons.uniq,
        "warnings" => warnings.uniq,
        "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
      }
    end

    # 4. Canonical DVCQG TTHC Procedure & #545 Legal-Basis Drift Guard
    def evaluate_procedure_drift(code_or_slug:, as_of_date: nil, procedure_response: nil)
      unless Security.valid_procedure_code_or_slug?(code_or_slug)
        return {
          "decision" => "HOLD",
          "gate_status" => "HOLD_INVALID_INPUT",
          "allowed" => false,
          "fail_closed" => true,
          "human_review_required" => true,
          "procedure_code" => nil,
          "canonical_procedure" => nil,
          "source_url" => nil,
          "source_url_verified" => false,
          "has_drift_alert" => false,
          "drift_alerts" => [],
          "error_code" => "INVALID_PROCEDURE_CODE_OR_SLUG",
          "reasons" => ["INVALID_PROCEDURE_CODE_OR_SLUG"],
          "warnings" => ["Invalid ProcedureCodeOrSlug; must be 1..200 ASCII [A-Za-z0-9._-] without '..'. Blocked pre-HTTP."],
          "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
        }
      end

      trimmed = code_or_slug.strip
      effective_date_input = as_of_date.nil? ? today_vietnam_iso_date : as_of_date
      clean_date = Security.normalize_iso_date(effective_date_input)
      unless clean_date
        return {
          "decision" => "HOLD",
          "gate_status" => "HOLD_INVALID_INPUT",
          "allowed" => false,
          "fail_closed" => true,
          "human_review_required" => true,
          "procedure_code" => trimmed,
          "canonical_procedure" => resolve_canonical_procedure(trimmed),
          "source_url" => nil,
          "source_url_verified" => false,
          "has_drift_alert" => false,
          "unlinked_legal_basis_count" => 0,
          "drift_alerts" => [],
          "error_code" => "INVALID_AS_OF_DATE",
          "reasons" => ["INVALID_AS_OF_DATE"],
          "warnings" => ["as_of_date must be a valid ISO YYYY-MM-DD calendar date."],
          "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
        }
      end
      canonical = resolve_canonical_procedure(trimmed)
      if !procedure_response.nil? && !procedure_response.is_a?(Hash)
        return {
          "decision" => "HOLD",
          "gate_status" => "HOLD_INVALID_INPUT",
          "allowed" => false,
          "fail_closed" => true,
          "human_review_required" => true,
          "procedure_code" => trimmed,
          "canonical_procedure" => canonical,
          "source_url" => nil,
          "source_url_verified" => false,
          "has_drift_alert" => false,
          "unlinked_legal_basis_count" => 0,
          "drift_alerts" => [],
          "error_code" => "INVALID_PAYLOAD",
          "reasons" => ["INVALID_PAYLOAD"],
          "warnings" => ["Malformed procedure_response field; expected JSON object."],
          "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
        }
      end

      resp = procedure_response.is_a?(Hash) ? procedure_response : {}
      resp_code = resp["procedure_code"].is_a?(String) ? resp["procedure_code"].strip : ""
      resp_slug = resp["slug"].is_a?(String) ? resp["slug"].strip : ""
      identity_matched =
        if procedure_code_like?(trimmed)
          !resp_code.empty? && procedure_codes_compatible?(trimmed, resp_code)
        else
          !resp_code.empty? && !resp_slug.empty? && resp_slug.casecmp?(trimmed)
        end

      unless identity_matched
        return {
          "decision" => "HOLD",
          "gate_status" => "HOLD_PROCEDURE_CODE_MISMATCH",
          "allowed" => false,
          "fail_closed" => true,
          "human_review_required" => true,
          "procedure_code" => trimmed,
          "canonical_procedure" => canonical,
          "source_url" => nil,
          "source_url_verified" => false,
          "has_drift_alert" => false,
          "unlinked_legal_basis_count" => 0,
          "drift_alerts" => [],
          "error_code" => "PROCEDURE_CODE_MISMATCH",
          "reasons" => ["PROCEDURE_CODE_MISMATCH"],
          "warnings" => ["Response procedure_code='#{resp_code}' / slug='#{resp_slug}' is missing or does not match requested '#{trimmed}'; fail-closed hold."],
          "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
        }
      end

      resp_as_of = Security.normalize_iso_date(resp["as_of_date"].to_s)
      if resp_as_of != clean_date
        return {
          "decision" => "HOLD",
          "gate_status" => "HOLD_AS_OF_DATE_MISMATCH",
          "allowed" => false,
          "fail_closed" => true,
          "human_review_required" => true,
          "procedure_code" => resp_code,
          "canonical_procedure" => canonical,
          "source_url" => nil,
          "source_url_verified" => false,
          "has_drift_alert" => false,
          "unlinked_legal_basis_count" => 0,
          "drift_alerts" => [],
          "error_code" => "PROCEDURE_AS_OF_DATE_MISMATCH",
          "reasons" => ["PROCEDURE_AS_OF_DATE_MISMATCH"],
          "warnings" => ["Response as_of_date '#{resp['as_of_date']}' is missing or does not match requested '#{clean_date}'; fail-closed hold."],
          "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
        }
      end

      proc_code = resp_code
      raw_source_url = resp["source_url"].is_a?(String) ? resp["source_url"] : nil
      safe_source_url = Security.sanitize_dvcqg_source_url(raw_source_url)
      source_verified = !safe_source_url.nil?

      warnings = []
      reasons = []
      unless source_verified
        warnings << "Blocked non-DVCQG source_url; official TTHC source must start with #{Security::CANONICAL_DVCQG_ORIGIN}"
      end

      legal_bases = resp["legal_bases"].is_a?(Array) ? resp["legal_bases"] : []
      drift_alerts = []
      evaluated_count = 0
      operative_count = 0
      unlinked_count = 0

      legal_bases.each do |basis|
        next unless basis.is_a?(Hash)

        evaluated_count += 1
        doc_number = basis["doc_number"].is_a?(String) ? basis["doc_number"].strip : nil
        doc_uri = basis["doc_uri"].is_a?(String) ? basis["doc_uri"].strip : nil
        effectiveness = basis["effectiveness_status"].is_a?(String) ? basis["effectiveness_status"].strip : nil
        severity = basis["drift_severity"].is_a?(String) ? basis["drift_severity"].strip : ""
        drift_msg = basis["drift_message"].is_a?(String) ? basis["drift_message"] : nil
        drift_flag = (basis["drift_alert"] == true)
        partially_repealed = (basis["is_partially_repealed"] == true)

        if doc_uri.nil? || doc_uri.empty? || effectiveness.nil? || effectiveness.empty?
          unlinked_count += 1
        end

        if Security.consolidated_legal_doc_ref?(doc_uri: doc_uri, doc_number: doc_number, doc_type: basis["doc_type"])
          warnings << "TTHC legal basis '#{doc_number || doc_uri}' references consolidated text (VBHN); cite operative primary act."
        else
          operative_count += 1
        end

        superseded_545 = decree_01_2021_superseded?(doc_number, doc_uri, clean_date)
        adverse_status = !effectiveness.nil? && !effectiveness.empty? && effectiveness.downcase != "effective"

        if drift_flag || !severity.empty? || partially_repealed || adverse_status || superseded_545
          resolved_severity =
            if !severity.empty?
              severity.downcase
            elsif superseded_545
              "expired"
            elsif partially_repealed
              "partially_repealed"
            elsif adverse_status
              effectiveness.downcase
            else
              "amended"
            end

          resolved_msg =
            if drift_msg && !drift_msg.empty?
              drift_msg
            elsif superseded_545
              "Decree 01/2021/NĐ-CP expired on 2025-07-01 and was replaced by Decree 168/2025/NĐ-CP (#545)."
            end

          drift_alerts << {
            "doc_number" => doc_number,
            "doc_uri" => doc_uri,
            "effectiveness_status" => superseded_545 ? "expired" : effectiveness,
            "drift_severity" => resolved_severity,
            "drift_message" => resolved_msg,
            "is_partially_repealed" => partially_repealed
          }
        end
      end

      declared_count = resp["legal_basis_count"].is_a?(Integer) ? resp["legal_basis_count"] : 0
      linked_count = resp["linked_legal_basis_count"].is_a?(Integer) ? resp["linked_legal_basis_count"] : 0
      unlinked_count = [unlinked_count, declared_count - linked_count].max if declared_count > linked_count
      unlinked_count = [unlinked_count, declared_count - evaluated_count].max if declared_count > evaluated_count

      no_bases = evaluated_count.zero?
      consolidated_only = evaluated_count.positive? && operative_count.zero?
      has_drift = (resp["has_drift_alert"] == true) || !drift_alerts.empty?

      if has_drift
        gate_status = "HOLD_DRIFT_DETECTED"
        error_code = "TTHC_LEGAL_BASIS_DRIFT"
        reasons << error_code
        warnings << "TTHC legal-basis drift detected (#{drift_alerts.length} flagged item(s)); fail-closed hold before filing."
      elsif !source_verified
        gate_status = "HOLD_UNVERIFIED_SOURCE"
        error_code = "UNVERIFIED_DVCQG_SOURCE_URL"
        reasons << error_code
      elsif no_bases
        gate_status = "HOLD_NO_LEGAL_BASIS"
        error_code = "NO_VERIFIED_TTHC_LEGAL_BASIS"
        reasons << error_code
        warnings << "Procedure returned zero verifiable legal_bases entries; fail-closed hold."
      elsif consolidated_only
        gate_status = "HOLD_CONSOLIDATED_BASIS_ONLY"
        error_code = "TTHC_CONSOLIDATED_VBHN_ONLY"
        reasons << error_code
        warnings << "Procedure legal_bases contain only non-operative VBHN references; fail-closed hold."
      elsif unlinked_count.positive?
        gate_status = "HOLD_UNLINKED_LEGAL_BASIS"
        error_code = "UNLINKED_TTHC_LEGAL_BASIS"
        reasons << error_code
        warnings << "Procedure has #{unlinked_count} unlinked/unverified legal basis document(s); human review required."
      else
        gate_status = "ALLOW_WITH_PORTAL_VERIFICATION"
        error_code = nil
      end

      allowed = (gate_status == "ALLOW_WITH_PORTAL_VERIFICATION")

      {
        "decision" => allowed ? "ALLOW" : "HOLD",
        "gate_status" => gate_status,
        "allowed" => allowed,
        "fail_closed" => !allowed,
        "human_review_required" => !allowed,
        "procedure_code" => proc_code,
        "canonical_procedure" => canonical,
        "source_url" => safe_source_url,
        "source_url_verified" => source_verified,
        "has_drift_alert" => has_drift,
        "unlinked_legal_basis_count" => unlinked_count,
        "drift_alerts" => drift_alerts,
        "error_code" => error_code,
        "reasons" => reasons.uniq,
        "warnings" => warnings.uniq,
        "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
      }
    end

    # 5. Pre-HTTP HS Code Normalization & 16-Regime FTA C/O Tariff Guard
    def evaluate_hs_tariff(hs_code:, regime: nil, hs_response: nil)
      normalized = Security.normalize_hs_code_input(hs_code)
      unless normalized
        return {
          "decision" => "HOLD",
          "allowed" => false,
          "fail_closed" => true,
          "human_review_required" => true,
          "normalized_hs_code" => nil,
          "regime" => nil,
          "is_fta_regime" => false,
          "fta_co_verification_required" => false,
          "source_url" => nil,
          "source_url_verified" => false,
          "reasons" => ["INVALID_HS_CODE"],
          "warnings" => ["Invalid HS code input; expected 2, 4, 6, or 8 ASCII digits (dots/spaces optional). Blocked pre-HTTP."],
          "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
        }
      end

      norm_regime = nil
      if !regime.nil? && !regime.is_a?(String)
        return {
          "decision" => "HOLD",
          "allowed" => false,
          "fail_closed" => true,
          "human_review_required" => true,
          "normalized_hs_code" => normalized,
          "regime" => nil,
          "is_fta_regime" => false,
          "fta_co_verification_required" => false,
          "source_url" => nil,
          "source_url_verified" => false,
          "reasons" => ["INVALID_HS_REGIME"],
          "warnings" => ["HS tariff/FTA regime must be a String; blocked pre-HTTP."],
          "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
        }
      end
      if regime.is_a?(String) && !regime.strip.empty?
        norm_regime = regime.strip.upcase
        unless Security::HS_TARIFF_REGIMES.include?(norm_regime)
          return {
            "decision" => "HOLD",
            "allowed" => false,
            "fail_closed" => true,
            "human_review_required" => true,
            "normalized_hs_code" => normalized,
            "regime" => nil,
            "is_fta_regime" => false,
            "fta_co_verification_required" => false,
            "source_url" => nil,
            "source_url_verified" => false,
            "reasons" => ["INVALID_HS_REGIME"],
            "warnings" => ["Unrecognized HS tariff/FTA regime '#{norm_regime}'; blocked pre-HTTP."],
            "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
          }
        end
      end

      if !hs_response.nil? && !hs_response.is_a?(Hash)
        return {
          "decision" => "HOLD",
          "allowed" => false,
          "fail_closed" => true,
          "human_review_required" => true,
          "normalized_hs_code" => normalized,
          "regime" => norm_regime,
          "is_fta_regime" => !norm_regime.nil? && Security.hs_fta_regime?(norm_regime),
          "fta_co_verification_required" => false,
          "source_url" => nil,
          "source_url_verified" => false,
          "reasons" => ["INVALID_PAYLOAD"],
          "warnings" => ["Malformed hs_response field; expected JSON object."],
          "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
        }
      end

      resp = hs_response.is_a?(Hash) ? hs_response : {}
      if Security.normalize_hs_code_input(resp["code"].to_s) != normalized
        return {
          "decision" => "HOLD",
          "allowed" => false,
          "fail_closed" => true,
          "human_review_required" => true,
          "normalized_hs_code" => normalized,
          "regime" => norm_regime,
          "is_fta_regime" => !norm_regime.nil? && Security.hs_fta_regime?(norm_regime),
          "fta_co_verification_required" => false,
          "source_url" => nil,
          "source_url_verified" => false,
          "reasons" => ["HS_CODE_MISMATCH"],
          "warnings" => ["Upstream HS response code '#{resp['code']}' is missing or does not match requested HS code '#{normalized}'; fail-closed HOLD."],
          "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
        }
      end

      effective_regime = norm_regime || (resp["best_fta_regime"].is_a?(String) ? resp["best_fta_regime"].strip.upcase : nil)
      is_fta = !effective_regime.nil? && Security.hs_fta_regime?(effective_regime)

      warnings = []
      reasons = []
      rates = resp["rates"].is_a?(Array) ? resp["rates"] : []
      regime_matched = effective_regime.nil? || rates.any? { |r| r.is_a?(Hash) && r["regime"].to_s.strip.casecmp?(effective_regime) }

      if rates.empty?
        reasons << "HS_RATES_NOT_FOUND"
        warnings << "HS tariff response returned zero statutory rate rows; fail-closed hold."
      elsif !regime_matched
        reasons << "HS_REGIME_RATE_NOT_FOUND"
        warnings << "No statutory rate row matched effective regime '#{effective_regime}'; fail-closed hold."
      end

      if is_fta
        warnings << "Preferential FTA regime '#{effective_regime}' requires valid Certificate of Origin (C/O) verification before customs declaration."
      end

      raw_url = resp["source_url"].is_a?(String) ? resp["source_url"] : nil
      url_verified = Security.safe_hs_source_url?(raw_url)
      safe_url = url_verified ? raw_url : nil
      if raw_url && !raw_url.strip.empty? && !url_verified
        reasons << "UNSAFE_HS_SOURCE_URL"
        warnings << "Blocked unsafe or non-HTTPS HS tariff source_url."
      end

      if Security.consolidated_legal_doc_ref?(doc_uri: resp["source_doc_uri"])
        warnings << "HS source_doc_uri references a consolidated text (VBHN); verify operative tariff decree."
      end

      allowed = reasons.empty?
      decision =
        if !allowed
          "HOLD"
        elsif is_fta
          "WARN"
        else
          "ALLOW"
        end

      {
        "decision" => decision,
        "allowed" => allowed,
        "fail_closed" => !allowed,
        "human_review_required" => decision != "ALLOW",
        "normalized_hs_code" => normalized,
        "regime" => effective_regime,
        "is_fta_regime" => is_fta,
        "fta_co_verification_required" => is_fta,
        "source_url" => safe_url,
        "source_url_verified" => url_verified,
        "reasons" => reasons.uniq,
        "warnings" => warnings.uniq,
        "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
      }
    end

    # Unified dispatcher for HTTP endpoints (`POST /compliance/evaluate`).
    def evaluate(payload)
      unless payload.is_a?(Hash)
        return {
          "decision" => "HOLD",
          "fail_closed" => true,
          "human_review_required" => true,
          "reasons" => ["INVALID_PAYLOAD"],
          "warnings" => ["Compliance evaluation payload must be a JSON object."],
          "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
        }
      end

      if Security.contains_dos_api_key?(payload)
        return {
          "decision" => "HOLD",
          "fail_closed" => true,
          "human_review_required" => true,
          "reasons" => ["PRE_HTTP_SECRET_LEAK_BLOCKED"],
          "warnings" => ["Blocked payload containing a dos_sk_ API key."],
          "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
        }
      end

      mode = payload["mode"].to_s.strip.downcase
      result =
        case mode
        when "invoice_risk"
          evaluate_invoice_vendor_risk(
            tax_code: payload["tax_code"],
            invoice_date: payload["invoice_date"],
            invoice_amount_vnd: payload["invoice_amount_vnd"],
            same_day_total_vnd: payload["same_day_total_vnd"],
            payment_method: payload["payment_method"],
            api_response: payload["api_response"],
            api_error: payload["api_error"]
          )
        when "regulatory_impact"
          evaluate_regulatory_impact(
            impact_response: payload["impact_response"],
            api_error: payload["api_error"]
          )
        when "citation"
          evaluate_citation(
            cited_doc_number: payload["cited_doc_number"],
            doc_uri: payload["doc_uri"],
            doc_type: payload["doc_type"],
            as_of_date: payload["as_of_date"],
            verify_response: payload["verify_response"]
          )
        when "procedure_drift"
          evaluate_procedure_drift(
            code_or_slug: payload["code_or_slug"] || payload["procedure_code"],
            as_of_date: payload["as_of_date"],
            procedure_response: payload["procedure_response"]
          )
        when "hs_tariff"
          evaluate_hs_tariff(
            hs_code: payload["hs_code"],
            regime: payload["regime"],
            hs_response: payload["hs_response"]
          )
        else
          {
            "decision" => "HOLD",
            "fail_closed" => true,
            "human_review_required" => true,
            "reasons" => ["UNSUPPORTED_EVALUATION_MODE"],
            "warnings" => ["Unsupported mode '#{mode}'; expected invoice_risk, regulatory_impact, citation, procedure_drift, or hs_tariff."],
            "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
          }
        end

      Security.redact_secrets(result)
    end

    private

    def raise_decision(current, candidate)
      DECISION_RANK.fetch(candidate, 2) > DECISION_RANK.fetch(current, 0) ? candidate : current
    end

    def decree_01_2021_superseded?(doc_number, doc_uri, as_of_date)
      return false if as_of_date < DECREE_168_2025_EFFECTIVE_DATE

      DECREE_01_2021_RE.match?(doc_number.to_s) || DECREE_01_2021_RE.match?(doc_uri.to_s)
    end

    def resolve_canonical_procedure(code_or_slug)
      CANONICAL_TTHC_PROCEDURES.each do |code, meta|
        return meta if code_or_slug == code || code_or_slug.start_with?("#{code}.")
      end
      nil
    end

    def procedure_code_like?(value)
      /\A\d+\.\d+(?:\.[A-Za-z0-9]+)*\z/.match?(value)
    end

    def procedure_codes_compatible?(requested, returned)
      req = requested.downcase
      ret = returned.downcase
      req == ret || ret.start_with?("#{req}.") || req.start_with?("#{ret}.")
    end

    def normalize_doc_number_key(raw)
      raw.to_s.strip.downcase.tr("đĐ", "dd").gsub(/\s+/, "")
    end

    def today_vietnam_iso_date
      (Time.now.utc + (7 * 3600)).strftime("%Y-%m-%d")
    end

    def valid_vnd_amount?(val)
      (val.is_a?(Integer) || (val.is_a?(Float) && val.finite?)) && val >= 0 && val <= MAX_AMOUNT_VND
    end

    def evaluate_cashless_threshold(
      invoice_date:,
      invoice_amount_vnd:,
      same_day_total_vnd: nil,
      payment_method: nil,
      upstream_mandatory: false
    )
      is_post_law_48 = invoice_date >= LAW_48_2024_EFFECTIVE_DATE
      threshold = is_post_law_48 ? LAW_48_2024_CASHLESS_THRESHOLD_VND : PRE_2025_CASHLESS_THRESHOLD_VND
      legal_basis = is_post_law_48 ? "48/2024/QH15" : "13/2008/QH12"

      if !payment_method.nil? && !payment_method.is_a?(String)
        return {
          "decision" => "HOLD",
          "threshold_vnd" => threshold,
          "legal_basis" => legal_basis,
          "cashless_proof_required" => true,
          "cashless_proof_requirement" => "mandatory",
          "reasons" => ["UNVERIFIED_CASHLESS_PAYMENT_METHOD"],
          "warnings" => ["payment_method must be a String; fail-closed HOLD."]
        }
      end

      method_norm = payment_method.is_a?(String) ? payment_method.strip.downcase.gsub(/\s+/, " ") : nil

      if !same_day_total_vnd.nil? && !valid_vnd_amount?(same_day_total_vnd)
        return {
          "decision" => "HOLD",
          "threshold_vnd" => threshold,
          "legal_basis" => legal_basis,
          "cashless_proof_required" => true,
          "cashless_proof_requirement" => "invalid_amount",
          "reasons" => ["INVALID_INVOICE_AMOUNT"],
          "warnings" => ["same_day_total_vnd must be a finite non-negative number <= #{MAX_AMOUNT_VND} VND."]
        }
      end

      if invoice_amount_vnd.nil? && same_day_total_vnd.nil? && !upstream_mandatory
        if method_norm && CASH_PAYMENT_METHODS.include?(method_norm)
          return {
            "decision" => "HOLD",
            "threshold_vnd" => threshold,
            "legal_basis" => legal_basis,
            "cashless_proof_required" => true,
            "cashless_proof_requirement" => "unknown_amount",
            "reasons" => ["CASHLESS_PROOF_REQUIRED_LAW_48_2024", "INVOICE_AMOUNT_REQUIRED"],
            "warnings" => [
              "Invoice amount is missing while payment_method is cash ('#{payment_method}'); cannot verify #{threshold} VND threshold under Law #{legal_basis} (fail-closed HOLD)."
            ]
          }
        end

        return {
          "decision" => "WARN",
          "threshold_vnd" => threshold,
          "legal_basis" => legal_basis,
          "cashless_proof_required" => true,
          "cashless_proof_requirement" => "unknown_amount",
          "reasons" => ["INVOICE_AMOUNT_REQUIRED"],
          "warnings" => [
            "Invoice amount is missing; verify invoice total against the #{threshold} VND cashless threshold under Law #{legal_basis} before allowing VAT deduction."
          ]
        }
      end

      if !invoice_amount_vnd.nil? && !valid_vnd_amount?(invoice_amount_vnd)
        return {
          "decision" => "HOLD",
          "threshold_vnd" => threshold,
          "legal_basis" => legal_basis,
          "cashless_proof_required" => true,
          "cashless_proof_requirement" => "invalid_amount",
          "reasons" => ["INVALID_INVOICE_AMOUNT"],
          "warnings" => ["Invoice amount must be a finite non-negative number <= #{MAX_AMOUNT_VND} VND."]
        }
      end

      effective_amount = [invoice_amount_vnd, same_day_total_vnd].compact.max
      mandatory = upstream_mandatory || (!effective_amount.nil? && effective_amount >= threshold)

      if mandatory
        amount_label = effective_amount.nil? ? "upstream-mandatory" : "#{effective_amount.to_i} VND"
        if method_norm.nil? || method_norm.empty?
          return {
            "decision" => "WARN",
            "threshold_vnd" => threshold,
            "legal_basis" => legal_basis,
            "cashless_proof_required" => true,
            "cashless_proof_requirement" => "mandatory",
            "reasons" => ["CASHLESS_PROOF_VERIFICATION_REQUIRED"],
            "warnings" => [
              "Invoice/same-day total (#{amount_label}) requires mandatory cashless proof (>= #{threshold} VND under Law #{legal_basis}); attach non-cash payment voucher before VAT deduction."
            ]
          }
        elsif CASH_PAYMENT_METHODS.include?(method_norm)
          return {
            "decision" => "HOLD",
            "threshold_vnd" => threshold,
            "legal_basis" => legal_basis,
            "cashless_proof_required" => true,
            "cashless_proof_requirement" => "mandatory",
            "reasons" => ["CASHLESS_PROOF_REQUIRED_LAW_48_2024"],
            "warnings" => [
              "Invoice/same-day total (#{amount_label}) requires cashless settlement (>= #{threshold} VND under Law #{legal_basis}); cash/mixed payment method '#{payment_method}' is blocked (HOLD)."
            ]
          }
        elsif VERIFIED_CASHLESS_METHODS.include?(method_norm)
          return {
            "decision" => "ALLOW",
            "threshold_vnd" => threshold,
            "legal_basis" => legal_basis,
            "cashless_proof_required" => true,
            "cashless_proof_requirement" => "mandatory",
            "reasons" => [],
            "warnings" => []
          }
        else
          return {
            "decision" => "HOLD",
            "threshold_vnd" => threshold,
            "legal_basis" => legal_basis,
            "cashless_proof_required" => true,
            "cashless_proof_requirement" => "mandatory",
            "reasons" => ["UNVERIFIED_CASHLESS_PAYMENT_METHOD"],
            "warnings" => [
              "Invoice/same-day total (#{amount_label}) requires cashless proof under Law #{legal_basis}, and payment method '#{payment_method}' is not an allowlisted non-cash method; fail-closed HOLD."
            ]
          }
        end
      end

      {
        "decision" => "ALLOW",
        "threshold_vnd" => threshold,
        "legal_basis" => legal_basis,
        "cashless_proof_required" => false,
        "cashless_proof_requirement" => "conditional_on_same_day_total",
        "reasons" => [],
        "warnings" => [
          "Single invoice below #{threshold} VND under Law #{legal_basis}; verify same-day cumulative invoices from the same supplier do not reach #{threshold} VND."
        ]
      }
    end

    def hold_invoice_result(tax_code:, invoice_date:, execution_gate_blocked:, reasons:, warnings:)
      {
        "decision" => "HOLD",
        "payment_action" => "HOLD_PAYMENT",
        "fail_closed" => true,
        "human_review_required" => true,
        "execution_gate_blocked" => execution_gate_blocked,
        "tax_code" => tax_code,
        "invoice_date" => invoice_date,
        "cashless_gate" => nil,
        "reasons" => reasons,
        "warnings" => warnings,
        "disclaimer" => DosLawRails::BILINGUAL_DISCLAIMER
      }
    end
  end
end
