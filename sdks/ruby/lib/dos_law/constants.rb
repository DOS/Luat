# frozen_string_literal: true

module DosLaw
  # Canonical DOS Legal Core API schema constants synchronized with
  # specs/evidence-pack.schema.json, docs/openapi-v1.yaml, and mcp/tools.json.
  module Constants
    ERR_CODE_INVALID_URI = "INVALID_URI"
    ERR_CODE_INVALID_DATE_RANGE = "INVALID_DATE_RANGE"
    ERR_CODE_NOT_FOUND = "NOT_FOUND"
    ERR_CODE_INSUFFICIENT_EVIDENCE = "INSUFFICIENT_EVIDENCE"
    ERR_CODE_EXECUTION_GATE_BLOCKED = "EXECUTION_GATE_BLOCKED"
    ERR_CODE_UNAUTHORIZED = "UNAUTHORIZED"
    ERR_CODE_FORBIDDEN_REVIEWER_ROLE = "FORBIDDEN_REVIEWER_ROLE"
    ERR_CODE_SSRF_BLOCKED = "SSRF_BLOCKED"
    ERR_CODE_WEBHOOK_REPLAY_EXPIRED = "WEBHOOK_REPLAY_EXPIRED"
    ERR_CODE_WEBHOOK_SIGNATURE_INVALID = "WEBHOOK_SIGNATURE_INVALID"
    ERR_CODE_RATE_LIMITED = "RATE_LIMITED"
    ERR_CODE_AI_DISABLED = "AI_DISABLED"
    ERR_CODE_INTERNAL_ERROR = "INTERNAL_ERROR"

    # All 13 canonical DOS Legal API error codes.
    LAW_ERROR_CODES = [
      ERR_CODE_INVALID_URI,
      ERR_CODE_INVALID_DATE_RANGE,
      ERR_CODE_NOT_FOUND,
      ERR_CODE_INSUFFICIENT_EVIDENCE,
      ERR_CODE_EXECUTION_GATE_BLOCKED,
      ERR_CODE_UNAUTHORIZED,
      ERR_CODE_FORBIDDEN_REVIEWER_ROLE,
      ERR_CODE_SSRF_BLOCKED,
      ERR_CODE_WEBHOOK_REPLAY_EXPIRED,
      ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
      ERR_CODE_RATE_LIMITED,
      ERR_CODE_AI_DISABLED,
      ERR_CODE_INTERNAL_ERROR,
    ].freeze

    # All 15 canonical Vietnamese legal document type codes.
    DOC_TYPES = %w[
      hp
      bl
      luat
      nq
      pl
      l
      nd
      qd
      tt
      ttlt
      ct
      vbhn
      cv
      tb
      khac
    ].freeze

    # All 28 accepted catalog/search doc_type values (15 canonical + 13 Vietnamese snake_case aliases).
    CATALOG_DOC_TYPE_INPUTS = %w[
      hp
      bl
      luat
      nq
      pl
      l
      nd
      qd
      tt
      ttlt
      ct
      vbhn
      cv
      tb
      khac
      hien_phap
      bo_luat
      nghi_quyet
      phap_lenh
      lenh
      nghi_dinh
      quyet_dinh
      thong_tu
      thong_tu_lien_tich
      chi_thi
      van_ban_hop_nhat
      cong_van
      thong_bao
    ].freeze

    # Canonical search_laws target field scopes.
    SEARCH_IN_SCOPES = %w[all number title content].freeze

    # Canonical query-level territorial jurisdiction scopes.
    JURISDICTION_SCOPES = %w[central provincial all].freeze

    # Canonical document-level territorial jurisdiction scopes.
    DOCUMENT_JURISDICTION_SCOPES = %w[central provincial].freeze

    # Canonical point-in-time legal effectiveness statuses.
    EFFECTIVENESS_STATUSES = %w[effective amended expired not_yet_effective].freeze

    # Canonical browse_catalog sort orders.
    BROWSE_CATALOG_SORTS = %w[issued_desc effective_desc doc_number_asc].freeze

    # Maximum allowed Unicode character length for GET /catalog `q` parameter.
    CATALOG_QUERY_MAX_LENGTH = 160

    # Canonical get_law_as_of locales.
    LEGAL_LOCALES = %w[vi en].freeze

    # Canonical medallion quality tiers.
    QUALITY_TIERS = %w[bronze silver gold].freeze

    # Canonical core relation types.
    CORE_RELATION_TYPES = %w[
      amends
      replaces
      repeals
      partially_repeals
      guides
      implements
      cites
      exception_to
      suspends
    ].freeze

    # Canonical Legal Watch legal webhook event types.
    LEGAL_WEBHOOK_EVENT_TYPES = %w[
      legal.document.published
      legal.document.amended
      legal.document.repealed
      legal.wiki.stale
      legal.obligation.impacted
    ].freeze

    # Canonical Business Risk webhook event types.
    BUSINESS_RISK_WEBHOOK_EVENT_TYPES = %w[
      business.risk.detected
      business.status.changed
    ].freeze

    # All canonical Legal Watch & Business Risk webhook event types (4 discriminated schema branches).
    WEBHOOK_EVENT_TYPES = (LEGAL_WEBHOOK_EVENT_TYPES + BUSINESS_RISK_WEBHOOK_EVENT_TYPES).freeze

    # Canonical Business Risk entity kinds.
    BUSINESS_ENTITY_KINDS = %w[enterprise branch household not_found].freeze

    # Canonical Vietnamese taxpayer status codes.
    TAX_STATUS_CODES = %w[00 01 03 04 05 06 unknown].freeze

    # Canonical Business Risk public bulletin notice types.
    BUSINESS_RISK_NOTICE_TYPES = %w[
      tax_high_risk_invoice
      tax_abandoned_address
      tax_status_03_ceased
      tax_invoice_suspension
      tax_invoice_suspension_lifted
      tax_debt_public
      tax_exit_ban
      bhxh_delinquent
      procurement_ban
      food_safety_violation
      securities_sanction
      ecommerce_violation
    ].freeze

    # Canonical Business Risk overall lookup statuses.
    BUSINESS_RISK_OVERALL_STATUSES = %w[
      no_adverse_record
      tax_status_abnormal
      status_unverified
      adverse_bulletin_recorded
      not_found
    ].freeze

    # Canonical Vietnamese e-invoice types.
    INVOICE_TYPES = %w[vat_einvoice sales_einvoice pos_cash_register].freeze

    # Canonical point-in-time invoice vendor risk verdicts.
    INVOICE_TEMPORAL_VERDICTS = %w[
      no_notice_recorded_verify_directly
      issued_before_notice
      issued_during_adverse_notice_window
      seller_status_abnormal_date_unknown
      seller_status_unverified
      seller_not_found
      verification_required_unapproved_rule
    ].freeze

    # Canonical cashless payment proof requirement levels.
    CASHLESS_PROOF_REQUIREMENTS = %w[
      mandatory
      conditional_on_same_day_total
      recommended
      unknown_amount
    ].freeze

    # Canonical commercial API Gateway tiers.
    LAW_COMMERCIAL_TIERS = %w[free usage_based_cloud enterprise private_deployment].freeze

    # Canonical MST Watchlist subscription plans.
    WATCHLIST_PLANS = %w[free starter business enterprise].freeze

    # Canonical Legal Watch subscription scopes.
    WATCH_SUBSCRIPTION_SCOPES = %w[legal business_risk_mst both].freeze

    # Canonical Legal Watch delivery modes.
    WATCH_DELIVERY_MODES = %w[in_app_only webhook].freeze

    # Canonical Business Risk correction request statuses.
    BUSINESS_RISK_CORRECTION_STATUSES = %w[open in_review approved rejected].freeze

    # Canonical compare_versions word-level diff op types.
    WORD_DIFF_OPS = %w[equal delete insert].freeze

    # Canonical Regulatory Impact Assessment severity levels.
    REGULATORY_IMPACT_LEVELS = %w[none low medium high critical].freeze

    # Canonical Regulatory Impact Assessment impact basis values.
    REGULATORY_IMPACT_BASES = %w[mapped_obligations unmapped_text_change no_change].freeze

    # Canonical compliance entity_profile entity_type values.
    ENTITY_TYPES = %w[sme hkd llc jsc fdi individual other].freeze

    # Canonical compliance entity_profile tax_method values.
    TAX_METHODS = %w[deduction direct presumptive].freeze

    # Canonical Supreme Court Precedents (Án lệ) status values.
    CASE_LAW_STATUSES = %w[active superseded revoked].freeze

    # Canonical Supreme Court Precedents (Án lệ) domain slugs.
    CASE_LAW_DOMAINS = %w[
      dan-su
      hinh-su
      hanh-chinh
      kinh-doanh-thuong-mai
      lao-dong
      hon-nhan-gia-dinh
      dat-dai
      thue-tai-chinh
      khac
    ].freeze

    # Canonical origin prefix for official TANDTC Án lệ portal source URLs.
    ANLE_SOURCE_URL_PREFIX = "https://anle.toaan.gov.vn/"

    # Canonical Official Legal Templates source types.
    TEMPLATE_SOURCE_TYPES = %w[procedure_attachment statutory_appendix curated_contract].freeze

    # Canonical Official Legal Templates source_type query filters.
    TEMPLATE_SOURCE_FILTERS = %w[all curated_contract procedure appendix].freeze

    # Canonical Curated Contract Templates language codes.
    TEMPLATE_LANGUAGES = %w[vi vi-en].freeze

    # Canonical Curated Contract Templates category slugs.
    CURATED_CONTRACT_CATEGORIES = %w[
      lao-dong-nhan-su
      thuong-mai-dich-vu
      bat-dong-san-thue
      doanh-nghiep-dau-tu
      dan-su
    ].freeze

    # Canonical Official Legal Templates effectiveness statuses.
    TEMPLATE_EFFECTIVENESS_STATUSES = %w[valid amended expired not_yet_effective unknown].freeze

    # Canonical Official Legal Templates status query filters.
    TEMPLATE_STATUS_FILTERS = %w[all valid amended expired].freeze

    # Canonical Official Legal Templates file types.
    TEMPLATE_FILE_TYPES = %w[docx doc pdf html].freeze

    # All 21 canonical Vietnam HS tariff regimes in schema order.
    HS_TARIFF_REGIMES = %w[
      MFN
      NORMAL
      EXPORT
      VAT
      SCT
      ATIGA
      ACFTA
      AJCEP
      VJEPA
      AKFTA
      AANZFTA
      AIFTA
      VKFTA
      VCFTA
      VN_EAEU
      CPTPP
      EVFTA
      UKVFTA
      RCEP
      AHKFTA
      VIFTA
    ].freeze

    # All 16 canonical preferential FTA tariff regimes in schema order.
    HS_FTA_REGIMES = %w[
      ATIGA
      ACFTA
      AJCEP
      VJEPA
      AKFTA
      AANZFTA
      AIFTA
      VKFTA
      VCFTA
      VN_EAEU
      CPTPP
      EVFTA
      UKVFTA
      RCEP
      AHKFTA
      VIFTA
    ].freeze

    # All 4 canonical Vietnam HS nomenclature hierarchy digit levels.
    HS_CODE_LEVELS = [2, 4, 6, 8].freeze

    # All 2 canonical HS tariff calculation CIF currencies.
    HS_TARIFF_CURRENCIES = %w[VND USD].freeze

    # Canonical HS Code & FTA Tariff MCP tool names.
    HS_MCP_TOOL_NAMES = %w[search_hs_codes get_hs_tariff].freeze

    # Canonical DVCQG administrative procedure (TTHC) execution levels.
    PROCEDURE_LEVELS = %w[ministry province ward].freeze

    # Canonical DVCQG administrative procedure legal-basis drift severities.
    PROCEDURE_DRIFT_SEVERITIES = %w[expired partially_repealed amended not_yet_effective].freeze

    # Canonical origin prefix for official Vietnam DVCQG administrative procedure URLs.
    DVCQG_SOURCE_URL_PREFIX = "https://dichvucong.gov.vn/"

    # Canonical Administrative Procedures (TTHC) MCP tool names.
    PROCEDURE_MCP_TOOL_NAMES = %w[search_procedures get_procedure].freeze

    # All 22 canonical MCP 2025-03-26 tool names (17 Free + 5 Paid).
    MCP_TOOL_NAMES = %w[
      search_laws
      get_article
      get_law_as_of
      check_effectiveness
      compare_versions
      get_related_laws
      get_recent_changes
      get_wiki_topic
      verify_citation
      check_obligations
      subscribe_changes
      assess_regulatory_impact
      search_precedents
      get_precedent
      search_templates
      get_template
      check_business_risk
      check_invoice_vendor_risk
      search_hs_codes
      get_hs_tariff
      search_procedures
      get_procedure
    ].freeze

    # Exact 64 canonical lowercase Vietnamese province/municipality slugs
    # (63 current provinces/municipalities plus historical 'ha-tay') in schema order.
    VIETNAM_PROVINCE_CODES = %w[
      ha-noi
      ho-chi-minh
      hai-phong
      da-nang
      can-tho
      thua-thien-hue
      an-giang
      ba-ria-vung-tau
      bac-giang
      bac-kan
      bac-lieu
      bac-ninh
      ben-tre
      binh-dinh
      binh-duong
      binh-phuoc
      binh-thuan
      ca-mau
      cao-bang
      dak-lak
      dak-nong
      dien-bien
      dong-nai
      dong-thap
      gia-lai
      ha-giang
      ha-nam
      ha-tinh
      hai-duong
      hau-giang
      hoa-binh
      hung-yen
      khanh-hoa
      kien-giang
      kon-tum
      lai-chau
      lam-dong
      lang-son
      lao-cai
      long-an
      nam-dinh
      nghe-an
      ninh-binh
      ninh-thuan
      phu-tho
      phu-yen
      quang-binh
      quang-nam
      quang-ngai
      quang-ninh
      quang-tri
      soc-trang
      son-la
      tay-ninh
      thai-binh
      thai-nguyen
      thanh-hoa
      tien-giang
      tra-vinh
      tuyen-quang
      vinh-long
      vinh-phuc
      yen-bai
      ha-tay
    ].freeze
  end
end
