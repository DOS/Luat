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

    /** @var list<string> Canonical Legal Watch webhook event types. */
    public const WEBHOOK_EVENT_TYPES = [
        'legal.document.published',
        'legal.document.amended',
        'legal.document.repealed',
        'legal.wiki.stale',
        'legal.obligation.impacted',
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
    define('Dos\\Law\\LEGAL_LOCALES', Constants::LEGAL_LOCALES);
    define('Dos\\Law\\QUALITY_TIERS', Constants::QUALITY_TIERS);
    define('Dos\\Law\\CORE_RELATION_TYPES', Constants::CORE_RELATION_TYPES);
    define('Dos\\Law\\WEBHOOK_EVENT_TYPES', Constants::WEBHOOK_EVENT_TYPES);
    define('Dos\\Law\\VIETNAM_PROVINCE_CODES', Constants::VIETNAM_PROVINCE_CODES);
}
