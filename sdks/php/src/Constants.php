<?php

declare(strict_types=1);

namespace Dos\Law;

/**
 * Canonical DOS Legal Core API schema constants synchronized with
 * specs/evidence-pack.schema.json and docs/openapi-v1.yaml.
 */
if (!class_exists(Constants::class, false)) {
    final class Constants
    {
    public const ERR_CODE_INVALID_URI = 'INVALID_URI';
    public const ERR_CODE_INVALID_DATE_RANGE = 'INVALID_DATE_RANGE';
    public const ERR_CODE_NOT_FOUND = 'NOT_FOUND';
    public const ERR_CODE_INSUFFICIENT_EVIDENCE = 'INSUFFICIENT_EVIDENCE';
    public const ERR_CODE_EXECUTION_GATE_BLOCKED = 'EXECUTION_GATE_BLOCKED';
    public const ERR_CODE_UNAUTHORIZED = 'UNAUTHORIZED';
    public const ERR_CODE_FORBIDDEN_REVIEWER_ROLE = 'FORBIDDEN_REVIEWER_ROLE';
    public const ERR_CODE_SSRF_BLOCKED = 'SSRF_BLOCKED';
    public const ERR_CODE_WEBHOOK_REPLAY_EXPIRED = 'WEBHOOK_REPLAY_EXPIRED';
    public const ERR_CODE_WEBHOOK_SIGNATURE_INVALID = 'WEBHOOK_SIGNATURE_INVALID';
    public const ERR_CODE_RATE_LIMITED = 'RATE_LIMITED';
    public const ERR_CODE_AI_DISABLED = 'AI_DISABLED';
    public const ERR_CODE_INTERNAL_ERROR = 'INTERNAL_ERROR';

    /** @var list<string> All 13 canonical DOS Legal API error codes. */
    public const LAW_ERROR_CODES = [
        self::ERR_CODE_INVALID_URI,
        self::ERR_CODE_INVALID_DATE_RANGE,
        self::ERR_CODE_NOT_FOUND,
        self::ERR_CODE_INSUFFICIENT_EVIDENCE,
        self::ERR_CODE_EXECUTION_GATE_BLOCKED,
        self::ERR_CODE_UNAUTHORIZED,
        self::ERR_CODE_FORBIDDEN_REVIEWER_ROLE,
        self::ERR_CODE_SSRF_BLOCKED,
        self::ERR_CODE_WEBHOOK_REPLAY_EXPIRED,
        self::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
        self::ERR_CODE_RATE_LIMITED,
        self::ERR_CODE_AI_DISABLED,
        self::ERR_CODE_INTERNAL_ERROR,
    ];

    /** @var list<string> All 15 canonical Vietnamese legal document type codes. */
    public const DOC_TYPES = [
        'hp',
        'bl',
        'luat',
        'nq',
        'pl',
        'l',
        'nd',
        'qd',
        'tt',
        'ttlt',
        'ct',
        'vbhn',
        'cv',
        'tb',
        'khac',
    ];

    /** @var list<string> All 28 accepted catalog/search doc_type values (15 canonical + 13 aliases). */
    public const CATALOG_DOC_TYPE_INPUTS = [
        'hp',
        'bl',
        'luat',
        'nq',
        'pl',
        'l',
        'nd',
        'qd',
        'tt',
        'ttlt',
        'ct',
        'vbhn',
        'cv',
        'tb',
        'khac',
        'hien_phap',
        'bo_luat',
        'nghi_quyet',
        'phap_lenh',
        'lenh',
        'nghi_dinh',
        'quyet_dinh',
        'thong_tu',
        'thong_tu_lien_tich',
        'chi_thi',
        'van_ban_hop_nhat',
        'cong_van',
        'thong_bao',
    ];

    /** @var list<string> Canonical SearchLaws target field scopes. */
    public const SEARCH_IN_SCOPES = [
        'all',
        'number',
        'title',
        'content',
    ];

    /** @var list<string> Canonical query-level territorial jurisdiction scopes. */
    public const JURISDICTION_SCOPES = [
        'central',
        'provincial',
        'all',
    ];

    /** @var list<string> Canonical document-level territorial jurisdiction scopes. */
    public const DOCUMENT_JURISDICTION_SCOPES = [
        'central',
        'provincial',
    ];

    /** @var list<string> Canonical point-in-time legal effectiveness statuses. */
    public const EFFECTIVENESS_STATUSES = [
        'effective',
        'amended',
        'expired',
        'not_yet_effective',
    ];

    /** @var list<string> Canonical BrowseCatalog sort orders. */
    public const BROWSE_CATALOG_SORTS = [
        'issued_desc',
        'effective_desc',
        'doc_number_asc',
    ];

    /** Maximum allowed Unicode character length for the GET /catalog q search parameter. */
    public const CATALOG_QUERY_MAX_LENGTH = 160;

    /** @var list<string> Canonical GetLawAsOf locales. */
    public const LEGAL_LOCALES = [
        'vi',
        'en',
    ];

    /** @var list<string> Canonical medallion quality tiers. */
    public const QUALITY_TIERS = [
        'bronze',
        'silver',
        'gold',
    ];

    /** @var list<string> Canonical core relation types. */
    public const CORE_RELATION_TYPES = [
        'amends',
        'replaces',
        'repeals',
        'partially_repeals',
        'guides',
        'implements',
        'cites',
        'exception_to',
        'suspends',
    ];

    /** @var list<string> Canonical Legal Watch legal webhook event types. */
    public const LEGAL_WEBHOOK_EVENT_TYPES = [
        'legal.document.published',
        'legal.document.amended',
        'legal.document.repealed',
        'legal.wiki.stale',
        'legal.obligation.impacted',
    ];

    /** @var list<string> Canonical Business Risk webhook event types. */
    public const BUSINESS_RISK_WEBHOOK_EVENT_TYPES = [
        'business.risk.detected',
        'business.status.changed',
    ];

    /** @var list<string> All canonical Legal Watch & Business Risk webhook event types. */
    public const WEBHOOK_EVENT_TYPES = [
        'legal.document.published',
        'legal.document.amended',
        'legal.document.repealed',
        'legal.wiki.stale',
        'legal.obligation.impacted',
        'business.risk.detected',
        'business.status.changed',
    ];

    /** @var list<string> Canonical Business Risk entity kinds. */
    public const BUSINESS_ENTITY_KINDS = [
        'enterprise',
        'branch',
        'household',
        'not_found',
    ];

    /** @var list<string> Canonical Vietnamese taxpayer status codes. */
    public const TAX_STATUS_CODES = [
        '00',
        '01',
        '03',
        '04',
        '05',
        '06',
        'unknown',
    ];

    /** @var list<string> Canonical Business Risk public bulletin notice types. */
    public const BUSINESS_RISK_NOTICE_TYPES = [
        'tax_high_risk_invoice',
        'tax_abandoned_address',
        'tax_status_03_ceased',
        'tax_invoice_suspension',
        'tax_invoice_suspension_lifted',
        'tax_debt_public',
        'tax_exit_ban',
        'bhxh_delinquent',
        'procurement_ban',
        'food_safety_violation',
        'securities_sanction',
        'ecommerce_violation',
    ];

    /** @var list<string> Canonical Business Risk overall lookup statuses. */
    public const BUSINESS_RISK_OVERALL_STATUSES = [
        'no_adverse_record',
        'tax_status_abnormal',
        'status_unverified',
        'adverse_bulletin_recorded',
        'not_found',
    ];

    /** @var list<string> Canonical Vietnamese e-invoice types. */
    public const INVOICE_TYPES = [
        'vat_einvoice',
        'sales_einvoice',
        'pos_cash_register',
    ];

    /** @var list<string> Canonical point-in-time invoice vendor risk verdicts. */
    public const INVOICE_TEMPORAL_VERDICTS = [
        'no_notice_recorded_verify_directly',
        'issued_before_notice',
        'issued_during_adverse_notice_window',
        'seller_status_abnormal_date_unknown',
        'seller_status_unverified',
        'seller_not_found',
        'verification_required_unapproved_rule',
    ];

    /** @var list<string> Canonical cashless payment proof requirement levels. */
    public const CASHLESS_PROOF_REQUIREMENTS = [
        'mandatory',
        'conditional_on_same_day_total',
        'recommended',
        'unknown_amount',
    ];

    /** @var list<string> Canonical commercial API Gateway tiers. */
    public const LAW_COMMERCIAL_TIERS = [
        'free',
        'usage_based_cloud',
        'enterprise',
        'private_deployment',
    ];

    /** @var list<string> Canonical MST Watchlist subscription plans. */
    public const WATCHLIST_PLANS = [
        'free',
        'starter',
        'business',
        'enterprise',
    ];

    /** @var list<string> Canonical Legal Watch subscription scopes. */
    public const WATCH_SUBSCRIPTION_SCOPES = [
        'legal',
        'business_risk_mst',
        'both',
    ];

    /** @var list<string> Canonical Legal Watch delivery modes. */
    public const WATCH_DELIVERY_MODES = [
        'in_app_only',
        'webhook',
    ];

    /** @var list<string> Canonical Business Risk correction request statuses. */
    public const BUSINESS_RISK_CORRECTION_STATUSES = [
        'open',
        'in_review',
        'approved',
        'rejected',
    ];

    /** @var list<string> Canonical compare_versions word-level diff op types. */
    public const WORD_DIFF_OPS = [
        'equal',
        'delete',
        'insert',
    ];

    /** @var list<string> Canonical Regulatory Impact Assessment severity levels. */
    public const REGULATORY_IMPACT_LEVELS = [
        'none',
        'low',
        'medium',
        'high',
        'critical',
    ];

    /** @var list<string> Canonical Regulatory Impact Assessment impact basis values. */
    public const REGULATORY_IMPACT_BASES = [
        'mapped_obligations',
        'unmapped_text_change',
        'no_change',
    ];

    /** @var list<string> Canonical compliance entity_profile entity_type values. */
    public const ENTITY_TYPES = [
        'sme',
        'hkd',
        'llc',
        'jsc',
        'fdi',
        'individual',
        'other',
    ];

    /** @var list<string> Canonical compliance entity_profile tax_method values. */
    public const TAX_METHODS = [
        'deduction',
        'direct',
        'presumptive',
    ];

    /** @var list<string> Canonical Supreme Court Precedents (Án lệ) status values. */
    public const CASE_LAW_STATUSES = [
        'active',
        'superseded',
        'revoked',
    ];

    /** @var list<string> Canonical Supreme Court Precedents (Án lệ) domain slugs. */
    public const CASE_LAW_DOMAINS = [
        'dan-su',
        'hinh-su',
        'hanh-chinh',
        'kinh-doanh-thuong-mai',
        'lao-dong',
        'hon-nhan-gia-dinh',
        'dat-dai',
        'thue-tai-chinh',
        'khac',
    ];

    /** Canonical origin prefix for official TANDTC Án lệ portal source URLs. */
    public const ANLE_SOURCE_URL_PREFIX = 'https://anle.toaan.gov.vn/';

    /** @var list<string> Canonical Official Legal Templates source types. */
    public const TEMPLATE_SOURCE_TYPES = [
        'procedure_attachment',
        'statutory_appendix',
        'curated_contract',
    ];

    /** @var list<string> Canonical Official Legal Templates source_type query filters. */
    public const TEMPLATE_SOURCE_FILTERS = [
        'all',
        'curated_contract',
        'procedure',
        'appendix',
    ];

    /** @var list<string> Canonical Curated Contract Templates language codes. */
    public const TEMPLATE_LANGUAGES = [
        'vi',
        'vi-en',
    ];

    /** @var list<string> Canonical Curated Contract Templates category slugs. */
    public const CURATED_CONTRACT_CATEGORIES = [
        'lao-dong-nhan-su',
        'thuong-mai-dich-vu',
        'bat-dong-san-thue',
        'doanh-nghiep-dau-tu',
        'dan-su',
    ];

    /** @var list<string> Canonical Official Legal Templates effectiveness statuses. */
    public const TEMPLATE_EFFECTIVENESS_STATUSES = [
        'valid',
        'amended',
        'expired',
        'not_yet_effective',
        'unknown',
    ];

    /** @var list<string> Canonical Official Legal Templates status query filters. */
    public const TEMPLATE_STATUS_FILTERS = [
        'all',
        'valid',
        'amended',
        'expired',
    ];

    /** @var list<string> Canonical Official Legal Templates file types. */
    public const TEMPLATE_FILE_TYPES = [
        'docx',
        'doc',
        'pdf',
        'html',
    ];

    /** @var list<string> All 21 canonical Vietnam HS tariff regimes in schema order. */
    public const HS_TARIFF_REGIMES = [
        'MFN',
        'NORMAL',
        'EXPORT',
        'VAT',
        'SCT',
        'ATIGA',
        'ACFTA',
        'AJCEP',
        'VJEPA',
        'AKFTA',
        'AANZFTA',
        'AIFTA',
        'VKFTA',
        'VCFTA',
        'VN_EAEU',
        'CPTPP',
        'EVFTA',
        'UKVFTA',
        'RCEP',
        'AHKFTA',
        'VIFTA',
    ];

    /** @var list<string> All 16 canonical preferential FTA tariff regimes in schema order. */
    public const HS_FTA_REGIMES = [
        'ATIGA',
        'ACFTA',
        'AJCEP',
        'VJEPA',
        'AKFTA',
        'AANZFTA',
        'AIFTA',
        'VKFTA',
        'VCFTA',
        'VN_EAEU',
        'CPTPP',
        'EVFTA',
        'UKVFTA',
        'RCEP',
        'AHKFTA',
        'VIFTA',
    ];

    /** @var list<int> All 4 canonical Vietnam HS nomenclature hierarchy digit levels. */
    public const HS_CODE_LEVELS = [2, 4, 6, 8];

    /** @var list<string> All 2 canonical HS tariff calculation CIF currencies. */
    public const HS_TARIFF_CURRENCIES = [
        'VND',
        'USD',
    ];

    /** @var list<string> Canonical HS Code & FTA Tariff MCP tool names. */
    public const HS_MCP_TOOL_NAMES = [
        'search_hs_codes',
        'get_hs_tariff',
    ];

    /** @var list<string> Canonical DVCQG administrative procedure (TTHC) execution levels. */
    public const PROCEDURE_LEVELS = [
        'ministry',
        'province',
        'ward',
    ];

    /** @var list<string> Canonical DVCQG administrative procedure legal-basis drift severities. */
    public const PROCEDURE_DRIFT_SEVERITIES = [
        'expired',
        'partially_repealed',
        'amended',
        'not_yet_effective',
    ];

    /** Canonical origin prefix for official Vietnam DVCQG administrative procedure URLs. */
    public const DVCQG_SOURCE_URL_PREFIX = 'https://dichvucong.gov.vn/';

    /** @var list<string> Canonical Administrative Procedures (TTHC) MCP tool names. */
    public const PROCEDURE_MCP_TOOL_NAMES = [
        'search_procedures',
        'get_procedure',
    ];

    /**
     * Exact 64 canonical lowercase Vietnamese province/municipality slugs
     * (63 current provinces/municipalities plus historical 'ha-tay') in schema order.
     *
     * @var list<string>
     */
    public const VIETNAM_PROVINCE_CODES = [
        'ha-noi',
        'ho-chi-minh',
        'hai-phong',
        'da-nang',
        'can-tho',
        'thua-thien-hue',
        'an-giang',
        'ba-ria-vung-tau',
        'bac-giang',
        'bac-kan',
        'bac-lieu',
        'bac-ninh',
        'ben-tre',
        'binh-dinh',
        'binh-duong',
        'binh-phuoc',
        'binh-thuan',
        'ca-mau',
        'cao-bang',
        'dak-lak',
        'dak-nong',
        'dien-bien',
        'dong-nai',
        'dong-thap',
        'gia-lai',
        'ha-giang',
        'ha-nam',
        'ha-tinh',
        'hai-duong',
        'hau-giang',
        'hoa-binh',
        'hung-yen',
        'khanh-hoa',
        'kien-giang',
        'kon-tum',
        'lai-chau',
        'lam-dong',
        'lang-son',
        'lao-cai',
        'long-an',
        'nam-dinh',
        'nghe-an',
        'ninh-binh',
        'ninh-thuan',
        'phu-tho',
        'phu-yen',
        'quang-binh',
        'quang-nam',
        'quang-ngai',
        'quang-ninh',
        'quang-tri',
        'soc-trang',
        'son-la',
        'tay-ninh',
        'thai-binh',
        'thai-nguyen',
        'thanh-hoa',
        'tien-giang',
        'tra-vinh',
        'tuyen-quang',
        'vinh-long',
        'vinh-phuc',
        'yen-bai',
        'ha-tay',
    ];
    }
}

if (!defined('Dos\\Law\\LAW_ERROR_CODES')) {
    define('Dos\\Law\\LAW_ERROR_CODES', Constants::LAW_ERROR_CODES);
    define('Dos\\Law\\DOC_TYPES', Constants::DOC_TYPES);
    define('Dos\\Law\\CATALOG_DOC_TYPE_INPUTS', Constants::CATALOG_DOC_TYPE_INPUTS);
    define('Dos\\Law\\SEARCH_IN_SCOPES', Constants::SEARCH_IN_SCOPES);
    define('Dos\\Law\\JURISDICTION_SCOPES', Constants::JURISDICTION_SCOPES);
    define('Dos\\Law\\DOCUMENT_JURISDICTION_SCOPES', Constants::DOCUMENT_JURISDICTION_SCOPES);
    define('Dos\\Law\\EFFECTIVENESS_STATUSES', Constants::EFFECTIVENESS_STATUSES);
    define('Dos\\Law\\BROWSE_CATALOG_SORTS', Constants::BROWSE_CATALOG_SORTS);
    define('Dos\\Law\\CATALOG_QUERY_MAX_LENGTH', Constants::CATALOG_QUERY_MAX_LENGTH);
    define('Dos\\Law\\LEGAL_LOCALES', Constants::LEGAL_LOCALES);
    define('Dos\\Law\\QUALITY_TIERS', Constants::QUALITY_TIERS);
    define('Dos\\Law\\CORE_RELATION_TYPES', Constants::CORE_RELATION_TYPES);
    define('Dos\\Law\\LEGAL_WEBHOOK_EVENT_TYPES', Constants::LEGAL_WEBHOOK_EVENT_TYPES);
    define('Dos\\Law\\BUSINESS_RISK_WEBHOOK_EVENT_TYPES', Constants::BUSINESS_RISK_WEBHOOK_EVENT_TYPES);
    define('Dos\\Law\\WEBHOOK_EVENT_TYPES', Constants::WEBHOOK_EVENT_TYPES);
    define('Dos\\Law\\BUSINESS_ENTITY_KINDS', Constants::BUSINESS_ENTITY_KINDS);
    define('Dos\\Law\\TAX_STATUS_CODES', Constants::TAX_STATUS_CODES);
    define('Dos\\Law\\BUSINESS_RISK_NOTICE_TYPES', Constants::BUSINESS_RISK_NOTICE_TYPES);
    define('Dos\\Law\\BUSINESS_RISK_OVERALL_STATUSES', Constants::BUSINESS_RISK_OVERALL_STATUSES);
    define('Dos\\Law\\INVOICE_TYPES', Constants::INVOICE_TYPES);
    define('Dos\\Law\\INVOICE_TEMPORAL_VERDICTS', Constants::INVOICE_TEMPORAL_VERDICTS);
    define('Dos\\Law\\CASHLESS_PROOF_REQUIREMENTS', Constants::CASHLESS_PROOF_REQUIREMENTS);
    define('Dos\\Law\\LAW_COMMERCIAL_TIERS', Constants::LAW_COMMERCIAL_TIERS);
    define('Dos\\Law\\WATCHLIST_PLANS', Constants::WATCHLIST_PLANS);
    define('Dos\\Law\\WATCH_SUBSCRIPTION_SCOPES', Constants::WATCH_SUBSCRIPTION_SCOPES);
    define('Dos\\Law\\WATCH_DELIVERY_MODES', Constants::WATCH_DELIVERY_MODES);
    define('Dos\\Law\\BUSINESS_RISK_CORRECTION_STATUSES', Constants::BUSINESS_RISK_CORRECTION_STATUSES);
    define('Dos\\Law\\WORD_DIFF_OPS', Constants::WORD_DIFF_OPS);
    define('Dos\\Law\\REGULATORY_IMPACT_LEVELS', Constants::REGULATORY_IMPACT_LEVELS);
    define('Dos\\Law\\REGULATORY_IMPACT_BASES', Constants::REGULATORY_IMPACT_BASES);
    define('Dos\\Law\\ENTITY_TYPES', Constants::ENTITY_TYPES);
    define('Dos\\Law\\TAX_METHODS', Constants::TAX_METHODS);
    define('Dos\\Law\\CASE_LAW_STATUSES', Constants::CASE_LAW_STATUSES);
    define('Dos\\Law\\CASE_LAW_DOMAINS', Constants::CASE_LAW_DOMAINS);
    define('Dos\\Law\\ANLE_SOURCE_URL_PREFIX', Constants::ANLE_SOURCE_URL_PREFIX);
    define('Dos\\Law\\TEMPLATE_SOURCE_TYPES', Constants::TEMPLATE_SOURCE_TYPES);
    define('Dos\\Law\\TEMPLATE_SOURCE_FILTERS', Constants::TEMPLATE_SOURCE_FILTERS);
    define('Dos\\Law\\TEMPLATE_LANGUAGES', Constants::TEMPLATE_LANGUAGES);
    define('Dos\\Law\\CURATED_CONTRACT_CATEGORIES', Constants::CURATED_CONTRACT_CATEGORIES);
    define('Dos\\Law\\TEMPLATE_EFFECTIVENESS_STATUSES', Constants::TEMPLATE_EFFECTIVENESS_STATUSES);
    define('Dos\\Law\\TEMPLATE_STATUS_FILTERS', Constants::TEMPLATE_STATUS_FILTERS);
    define('Dos\\Law\\TEMPLATE_FILE_TYPES', Constants::TEMPLATE_FILE_TYPES);
    define('Dos\\Law\\HS_TARIFF_REGIMES', Constants::HS_TARIFF_REGIMES);
    define('Dos\\Law\\HS_FTA_REGIMES', Constants::HS_FTA_REGIMES);
    define('Dos\\Law\\HS_CODE_LEVELS', Constants::HS_CODE_LEVELS);
    define('Dos\\Law\\HS_TARIFF_CURRENCIES', Constants::HS_TARIFF_CURRENCIES);
    define('Dos\\Law\\HS_MCP_TOOL_NAMES', Constants::HS_MCP_TOOL_NAMES);
    define('Dos\\Law\\PROCEDURE_LEVELS', Constants::PROCEDURE_LEVELS);
    define('Dos\\Law\\PROCEDURE_DRIFT_SEVERITIES', Constants::PROCEDURE_DRIFT_SEVERITIES);
    define('Dos\\Law\\DVCQG_SOURCE_URL_PREFIX', Constants::DVCQG_SOURCE_URL_PREFIX);
    define('Dos\\Law\\PROCEDURE_MCP_TOOL_NAMES', Constants::PROCEDURE_MCP_TOOL_NAMES);
    define('Dos\\Law\\VIETNAM_PROVINCE_CODES', Constants::VIETNAM_PROVINCE_CODES);
}
