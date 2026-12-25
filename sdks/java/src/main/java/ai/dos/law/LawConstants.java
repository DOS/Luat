package ai.dos.law;

import java.util.List;
import java.util.Set;

/**
 * Canonical constants, error codes, enumerations, and schema-aligned lists for the
 * DOS Legal Core Java / Kotlin SDK ({@code ai.dos:dos-law}).
 */
public final class LawConstants {

    private LawConstants() {
    }

    /** Semantic version of the {@code ai.dos:dos-law} Java / Kotlin SDK. */
    public static final String SDK_VERSION = "0.47.0";

    /** Production unified DOS Legal REST v1 gateway base URL. */
    public static final String DEFAULT_BASE_URL = "https://api.dos.ai/v1/law";

    /** Production unified Streamable HTTP MCP 2025-03-26 endpoint. */
    public static final String DEFAULT_MCP_URL = "https://api.dos.ai/mcp/law";

    /** Alias for {@link #DEFAULT_MCP_URL}. */
    public static final String DEFAULT_MCP_ENDPOINT = DEFAULT_MCP_URL;

    /** Streamable HTTP MCP protocol version supported by {@code api.dos.ai/mcp/law}. */
    public static final String MCP_PROTOCOL_VERSION = "2025-03-26";

    /** Default {@code User-Agent} header sent on outbound REST and MCP requests. */
    public static final String DEFAULT_USER_AGENT = "dos-law-java/" + SDK_VERSION;

    /** Default webhook timestamp replay tolerance in seconds (+/-5 minutes). */
    public static final int DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300;

    /** Minimum accepted length for a Legal Watch webhook signing secret. */
    public static final int MIN_WEBHOOK_SECRET_LENGTH = 16;

    /** Canonical official Supreme People's Court Án lệ portal URL prefix. */
    public static final String ANLE_SOURCE_URL_PREFIX = "https://anle.toaan.gov.vn/";

    /** Canonical official National Public Service Portal (DVCQG) URL prefix. */
    public static final String DVCQG_SOURCE_URL_PREFIX = "https://dichvucong.gov.vn/";

    /** Maximum allowed trimmed length for the optional {@code q} search parameter on {@code GET /catalog}. */
    public static final int CATALOG_QUERY_MAX_LENGTH = 160;

    // -------------------------------------------------------------------------
    // Canonical Error Codes (13 values matching specs/evidence-pack.schema.json)
    // -------------------------------------------------------------------------
    public static final String ERR_INVALID_URI = "INVALID_URI";
    public static final String ERR_INVALID_DATE_RANGE = "INVALID_DATE_RANGE";
    public static final String ERR_NOT_FOUND = "NOT_FOUND";
    public static final String ERR_INSUFFICIENT_EVIDENCE = "INSUFFICIENT_EVIDENCE";
    public static final String ERR_EXECUTION_GATE_BLOCKED = "EXECUTION_GATE_BLOCKED";
    public static final String ERR_UNAUTHORIZED = "UNAUTHORIZED";
    public static final String ERR_FORBIDDEN_REVIEWER_ROLE = "FORBIDDEN_REVIEWER_ROLE";
    public static final String ERR_SSRF_BLOCKED = "SSRF_BLOCKED";
    public static final String ERR_WEBHOOK_REPLAY_EXPIRED = "WEBHOOK_REPLAY_EXPIRED";
    public static final String ERR_WEBHOOK_SIGNATURE_INVALID = "WEBHOOK_SIGNATURE_INVALID";
    public static final String ERR_RATE_LIMITED = "RATE_LIMITED";
    public static final String ERR_AI_DISABLED = "AI_DISABLED";
    public static final String ERR_INTERNAL_ERROR = "INTERNAL_ERROR";

    /** All 13 canonical DOS Legal API error codes in schema order. */
    public static final List<String> LAW_ERROR_CODES = List.of(
        ERR_INVALID_URI,
        ERR_INVALID_DATE_RANGE,
        ERR_NOT_FOUND,
        ERR_INSUFFICIENT_EVIDENCE,
        ERR_EXECUTION_GATE_BLOCKED,
        ERR_UNAUTHORIZED,
        ERR_FORBIDDEN_REVIEWER_ROLE,
        ERR_SSRF_BLOCKED,
        ERR_WEBHOOK_REPLAY_EXPIRED,
        ERR_WEBHOOK_SIGNATURE_INVALID,
        ERR_RATE_LIMITED,
        ERR_AI_DISABLED,
        ERR_INTERNAL_ERROR
    );

    /** All 15 canonical Vietnamese legal document type codes. */
    public static final List<String> DOC_TYPES = List.of(
        "hp",
        "bl",
        "luat",
        "nq",
        "pl",
        "l",
        "nd",
        "qd",
        "tt",
        "ttlt",
        "ct",
        "vbhn",
        "cv",
        "tb",
        "khac"
    );

    /** All 28 accepted document type filter values (15 canonical codes + 13 snake_case aliases). */
    public static final List<String> CATALOG_DOC_TYPE_INPUTS = List.of(
        "hp",
        "bl",
        "luat",
        "nq",
        "pl",
        "l",
        "nd",
        "qd",
        "tt",
        "ttlt",
        "ct",
        "vbhn",
        "cv",
        "tb",
        "khac",
        "hien_phap",
        "bo_luat",
        "nghi_quyet",
        "phap_lenh",
        "lenh",
        "nghi_dinh",
        "quyet_dinh",
        "thong_tu",
        "thong_tu_lien_tich",
        "chi_thi",
        "van_ban_hop_nhat",
        "cong_van",
        "thong_bao"
    );

    /** All canonical {@code search_in} target scope values. */
    public static final List<String> SEARCH_IN_SCOPES = List.of(
        "all",
        "number",
        "title",
        "content"
    );

    /** All query-level territorial jurisdiction scope values. */
    public static final List<String> JURISDICTION_SCOPES = List.of(
        "central",
        "provincial",
        "all"
    );

    /** All document-level territorial jurisdiction scope values. */
    public static final List<String> DOCUMENT_JURISDICTION_SCOPES = List.of(
        "central",
        "provincial"
    );

    /** All canonical point-in-time effectiveness status values. */
    public static final List<String> EFFECTIVENESS_STATUSES = List.of(
        "effective",
        "amended",
        "expired",
        "not_yet_effective"
    );

    /** All 64 canonical Vietnamese province/municipality slugs in exact schema order. */
    public static final List<String> VIETNAM_PROVINCE_CODES = List.of(
        "ha-noi",
        "ho-chi-minh",
        "hai-phong",
        "da-nang",
        "can-tho",
        "thua-thien-hue",
        "an-giang",
        "ba-ria-vung-tau",
        "bac-giang",
        "bac-kan",
        "bac-lieu",
        "bac-ninh",
        "ben-tre",
        "binh-dinh",
        "binh-duong",
        "binh-phuoc",
        "binh-thuan",
        "ca-mau",
        "cao-bang",
        "dak-lak",
        "dak-nong",
        "dien-bien",
        "dong-nai",
        "dong-thap",
        "gia-lai",
        "ha-giang",
        "ha-nam",
        "ha-tinh",
        "hai-duong",
        "hau-giang",
        "hoa-binh",
        "hung-yen",
        "khanh-hoa",
        "kien-giang",
        "kon-tum",
        "lai-chau",
        "lam-dong",
        "lang-son",
        "lao-cai",
        "long-an",
        "nam-dinh",
        "nghe-an",
        "ninh-binh",
        "ninh-thuan",
        "phu-tho",
        "phu-yen",
        "quang-binh",
        "quang-nam",
        "quang-ngai",
        "quang-ninh",
        "quang-tri",
        "soc-trang",
        "son-la",
        "tay-ninh",
        "thai-binh",
        "thai-nguyen",
        "thanh-hoa",
        "tien-giang",
        "tra-vinh",
        "tuyen-quang",
        "vinh-long",
        "vinh-phuc",
        "yen-bai",
        "ha-tay"
    );

    /** Data quality medallion tier values. */
    public static final List<String> QUALITY_TIERS = List.of(
        "bronze",
        "silver",
        "gold"
    );

    /** Catalog sort order values. */
    public static final List<String> BROWSE_CATALOG_SORTS = List.of(
        "issued_desc",
        "effective_desc",
        "doc_number_asc"
    );

    /** Supported localization values for {@code GET /as-of}. */
    public static final List<String> LEGAL_LOCALES = List.of(
        "vi",
        "en"
    );

    /** All 7 Legal Watch and Business Risk webhook event type discriminators. */
    public static final List<String> WEBHOOK_EVENT_TYPES = List.of(
        "legal.document.published",
        "legal.document.amended",
        "legal.document.repealed",
        "legal.wiki.stale",
        "legal.obligation.impacted",
        "business.risk.detected",
        "business.status.changed"
    );

    /** All canonical regulatory impact basis classifications for {@code POST /compliance/impact}. */
    public static final List<String> REGULATORY_IMPACT_BASES = List.of(
        "mapped_obligations",
        "unmapped_text_change",
        "no_change"
    );

    /** All 3 canonical Supreme People's Court precedent (Án lệ) lifecycle statuses. */
    public static final List<String> CASE_LAW_STATUSES = List.of(
        "active",
        "superseded",
        "revoked"
    );

    /** All 9 canonical Supreme People's Court precedent (Án lệ) legal domain slugs. */
    public static final List<String> CASE_LAW_DOMAINS = List.of(
        "dan-su",
        "hinh-su",
        "hanh-chinh",
        "kinh-doanh-thuong-mai",
        "lao-dong",
        "hon-nhan-gia-dinh",
        "dat-dai",
        "thue-tai-chinh",
        "khac"
    );

    /** All 3 canonical Official Legal Template source type values. */
    public static final List<String> TEMPLATE_SOURCE_TYPES = List.of(
        "procedure_attachment",
        "statutory_appendix",
        "curated_contract"
    );

    /** All 4 canonical Official Legal Template {@code source_type} filter values. */
    public static final List<String> TEMPLATE_SOURCE_FILTERS = List.of(
        "all",
        "curated_contract",
        "procedure",
        "appendix"
    );

    /** All 2 canonical Legal Template language codes. */
    public static final List<String> TEMPLATE_LANGUAGES = List.of(
        "vi",
        "vi-en"
    );

    /** All 5 canonical Curated Contract Template category slugs. */
    public static final List<String> CURATED_CONTRACT_CATEGORIES = List.of(
        "lao-dong-nhan-su",
        "thuong-mai-dich-vu",
        "bat-dong-san-thue",
        "doanh-nghiep-dau-tu",
        "dan-su"
    );

    /** All 5 canonical Official Legal Template effectiveness status values. */
    public static final List<String> TEMPLATE_EFFECTIVENESS_STATUSES = List.of(
        "valid",
        "amended",
        "expired",
        "not_yet_effective",
        "unknown"
    );

    /** All 4 canonical Official Legal Template {@code status} filter values. */
    public static final List<String> TEMPLATE_STATUS_FILTERS = List.of(
        "all",
        "valid",
        "amended",
        "expired"
    );

    /** All 4 canonical Official Legal Template file type values. */
    public static final List<String> TEMPLATE_FILE_TYPES = List.of(
        "docx",
        "doc",
        "pdf",
        "html"
    );

    /** All 21 canonical Vietnam HS tariff regime codes in exact schema order. */
    public static final List<String> HS_TARIFF_REGIMES = List.of(
        "MFN",
        "NORMAL",
        "EXPORT",
        "VAT",
        "SCT",
        "ATIGA",
        "ACFTA",
        "AJCEP",
        "VJEPA",
        "AKFTA",
        "AANZFTA",
        "AIFTA",
        "VKFTA",
        "VCFTA",
        "VN_EAEU",
        "CPTPP",
        "EVFTA",
        "UKVFTA",
        "RCEP",
        "AHKFTA",
        "VIFTA"
    );

    /** All 16 preferential FTA tariff regime codes (excludes MFN, NORMAL, EXPORT, VAT, SCT). */
    public static final List<String> HS_FTA_REGIMES = List.of(
        "ATIGA",
        "ACFTA",
        "AJCEP",
        "VJEPA",
        "AKFTA",
        "AANZFTA",
        "AIFTA",
        "VKFTA",
        "VCFTA",
        "VN_EAEU",
        "CPTPP",
        "EVFTA",
        "UKVFTA",
        "RCEP",
        "AHKFTA",
        "VIFTA"
    );

    /** All 4 canonical Vietnam HS nomenclature hierarchy levels (2, 4, 6, 8 digits). */
    public static final List<Integer> HS_CODE_LEVELS = List.of(2, 4, 6, 8);

    /** All 2 supported CIF valuation currencies for HS tariff calculation. */
    public static final List<String> HS_TARIFF_CURRENCIES = List.of("VND", "USD");

    /** Canonical MCP tool names for HS code &amp; FTA tariff lookups. */
    public static final List<String> HS_MCP_TOOL_NAMES = List.of(
        "search_hs_codes",
        "get_hs_tariff"
    );

    /** All 3 canonical Vietnamese Administrative Procedure (TTHC) execution level values. */
    public static final List<String> PROCEDURE_LEVELS = List.of(
        "ministry",
        "province",
        "ward"
    );

    /** All 4 canonical Administrative Procedure legal-basis drift alert severity values. */
    public static final List<String> PROCEDURE_DRIFT_SEVERITIES = List.of(
        "expired",
        "partially_repealed",
        "amended",
        "not_yet_effective"
    );

    /** Canonical MCP tool names for Administrative Procedures (TTHC) lookups. */
    public static final List<String> PROCEDURE_MCP_TOOL_NAMES = List.of(
        "search_procedures",
        "get_procedure"
    );

    /** All 22 canonical MCP tool names in exact {@code mcp/tools.json} order. */
    public static final List<String> CANONICAL_MCP_TOOLS = List.of(
        "search_laws",
        "get_article",
        "get_law_as_of",
        "check_effectiveness",
        "compare_versions",
        "get_related_laws",
        "get_recent_changes",
        "get_wiki_topic",
        "verify_citation",
        "check_obligations",
        "subscribe_changes",
        "assess_regulatory_impact",
        "search_precedents",
        "get_precedent",
        "search_templates",
        "get_template",
        "check_business_risk",
        "check_invoice_vendor_risk",
        "search_hs_codes",
        "get_hs_tariff",
        "search_procedures",
        "get_procedure"
    );

    /** Fast lookup sets for client-side input validation. */
    public static final Set<String> DOC_TYPE_SET = Set.copyOf(DOC_TYPES);
    public static final Set<String> CATALOG_DOC_TYPE_SET = Set.copyOf(CATALOG_DOC_TYPE_INPUTS);
    public static final Set<String> SEARCH_IN_SCOPE_SET = Set.copyOf(SEARCH_IN_SCOPES);
    public static final Set<String> JURISDICTION_SCOPE_SET = Set.copyOf(JURISDICTION_SCOPES);
    public static final Set<String> EFFECTIVENESS_STATUS_SET = Set.copyOf(EFFECTIVENESS_STATUSES);
    public static final Set<String> BROWSE_CATALOG_SORT_SET = Set.copyOf(BROWSE_CATALOG_SORTS);
    public static final Set<String> LEGAL_LOCALE_SET = Set.copyOf(LEGAL_LOCALES);
    public static final Set<String> REGULATORY_IMPACT_BASIS_SET = Set.copyOf(REGULATORY_IMPACT_BASES);
    public static final Set<String> CASE_LAW_STATUS_SET = Set.copyOf(CASE_LAW_STATUSES);
    public static final Set<String> CASE_LAW_DOMAIN_SET = Set.copyOf(CASE_LAW_DOMAINS);
    public static final Set<String> TEMPLATE_SOURCE_TYPE_SET = Set.copyOf(TEMPLATE_SOURCE_TYPES);
    public static final Set<String> TEMPLATE_SOURCE_FILTER_SET = Set.copyOf(TEMPLATE_SOURCE_FILTERS);
    public static final Set<String> TEMPLATE_EFFECTIVENESS_STATUS_SET = Set.copyOf(TEMPLATE_EFFECTIVENESS_STATUSES);
    public static final Set<String> TEMPLATE_STATUS_FILTER_SET = Set.copyOf(TEMPLATE_STATUS_FILTERS);
    public static final Set<String> TEMPLATE_FILE_TYPE_SET = Set.copyOf(TEMPLATE_FILE_TYPES);
    public static final Set<String> TEMPLATE_LANGUAGE_SET = Set.copyOf(TEMPLATE_LANGUAGES);
    public static final Set<String> CURATED_CONTRACT_CATEGORY_SET = Set.copyOf(CURATED_CONTRACT_CATEGORIES);
    public static final Set<String> HS_TARIFF_REGIME_SET = Set.copyOf(HS_TARIFF_REGIMES);
    public static final Set<String> HS_FTA_REGIME_SET = Set.copyOf(HS_FTA_REGIMES);
    public static final Set<Integer> HS_CODE_LEVEL_SET = Set.copyOf(HS_CODE_LEVELS);
    public static final Set<String> HS_TARIFF_CURRENCY_SET = Set.copyOf(HS_TARIFF_CURRENCIES);
    public static final Set<String> PROCEDURE_LEVEL_SET = Set.copyOf(PROCEDURE_LEVELS);
    public static final Set<String> PROCEDURE_DRIFT_SEVERITY_SET = Set.copyOf(PROCEDURE_DRIFT_SEVERITIES);
}
