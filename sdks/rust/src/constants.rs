//! Canonical constants, endpoints, headers, and enumerated values for DOS Legal Core.

/// Production unified DOS Legal REST v1 gateway URL.
pub const DEFAULT_BASE_URL: &str = "https://api.dos.ai/v1/law";

/// Production unified Streamable HTTP MCP 2025-03-26 endpoint.
pub const DEFAULT_MCP_URL: &str = "https://api.dos.ai/mcp/law";

/// Streamable HTTP MCP protocol version supported by `https://api.dos.ai/mcp/law`.
pub const MCP_PROTOCOL_VERSION: &str = "2025-03-26";

/// Semantic version of the `dos-law` Rust SDK.
pub const SDK_VERSION: &str = "0.46.0";

/// Default `User-Agent` header value sent by REST and MCP clients.
pub const DEFAULT_USER_AGENT: &str = "dos-law-rust/0.46.0";

/// HTTP header carrying the Unix timestamp (seconds) for Legal Watch webhook deliveries.
pub const HEADER_WEBHOOK_TIMESTAMP: &str = "X-DOS-Legal-Timestamp";

/// HTTP header carrying the unique delivery UUID for idempotent webhook processing.
pub const HEADER_WEBHOOK_DELIVERY_ID: &str = "X-DOS-Legal-Delivery-Id";

/// HTTP header carrying the v1 HMAC-SHA256 signature (`v1=<hex>`).
pub const HEADER_WEBHOOK_SIGNATURE: &str = "X-DOS-Legal-Signature";

/// Default replay tolerance window for webhook verification (±300 seconds / 5 minutes).
pub const DEFAULT_WEBHOOK_TOLERANCE_SECONDS: i64 = 300;

/// Minimum accepted length in bytes for a Legal Watch webhook signing secret.
pub const MIN_WEBHOOK_SECRET_LENGTH: usize = 16;

/// All 15 canonical Vietnamese legal document type codes (`specs/canonical-uri.md`).
pub const LEGAL_DOC_TYPES: [&str; 15] = [
    "hp", "bl", "luat", "nq", "pl", "l", "nd", "qd", "tt", "ttlt", "ct", "vbhn", "cv", "tb", "khac",
];

/// All 28 accepted `doc_type` filter values (15 canonical codes + 13 snake_case Vietnamese aliases).
pub const CATALOG_DOC_TYPE_INPUTS: [&str; 28] = [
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
    "thong_bao",
];

/// All 4 canonical point-in-time effectiveness status values.
pub const EFFECTIVENESS_STATUSES: [&str; 4] =
    ["effective", "amended", "expired", "not_yet_effective"];

/// All 4 canonical `search_in` scope values.
pub const SEARCH_IN_SCOPES: [&str; 4] = ["all", "number", "title", "content"];

/// All 3 query-level territorial jurisdiction scopes.
pub const JURISDICTION_SCOPES: [&str; 3] = ["central", "provincial", "all"];

/// All 3 catalog sort orders.
pub const BROWSE_CATALOG_SORTS: [&str; 3] = ["issued_desc", "effective_desc", "doc_number_asc"];

/// Maximum allowed length (in Unicode scalar values) for the optional `GET /v1/law/catalog` `q`
/// keyword search query parameter (`DOS/DOS.AI#11405`).
pub const CATALOG_QUERY_MAX_LENGTH: usize = 160;

/// All 2 localization preferences for `get_law_as_of`.
pub const LEGAL_LOCALES: [&str; 2] = ["vi", "en"];

/// All 3 Legal Watch subscription scopes.
pub const WATCH_SUBSCRIPTION_SCOPES: [&str; 3] = ["legal", "business_risk_mst", "both"];

/// All 2 Legal Watch delivery modes.
pub const WATCH_DELIVERY_MODES: [&str; 2] = ["in_app_only", "webhook"];

/// All 7 compliance entity types.
pub const ENTITY_TYPES: [&str; 7] = ["sme", "hkd", "llc", "jsc", "fdi", "individual", "other"];

/// All 3 compliance tax methods.
pub const TAX_METHODS: [&str; 3] = ["deduction", "direct", "presumptive"];

/// All 3 e-invoice types.
pub const INVOICE_TYPES: [&str; 3] = ["vat_einvoice", "sales_einvoice", "pos_cash_register"];

/// All 3 canonical regulatory impact basis values (`assess_regulatory_impact`).
pub const REGULATORY_IMPACT_BASES: &[&str] =
    &["mapped_obligations", "unmapped_text_change", "no_change"];

/// All 3 canonical Supreme Court Precedent (Án lệ TANDTC) lifecycle status values.
pub const CASE_LAW_STATUSES: &[&str] = &["active", "superseded", "revoked"];

/// All 9 canonical Supreme Court Precedent (Án lệ TANDTC) legal domain slugs.
pub const CASE_LAW_DOMAINS: &[&str] = &[
    "dan-su",
    "hinh-su",
    "hanh-chinh",
    "kinh-doanh-thuong-mai",
    "lao-dong",
    "hon-nhan-gia-dinh",
    "dat-dai",
    "thue-tai-chinh",
    "khac",
];

/// Official Supreme People's Court (TANDTC) Án lệ portal URL prefix.
pub const ANLE_SOURCE_URL_PREFIX: &str = "https://anle.toaan.gov.vn/";

/// All 3 canonical Official & Curated Legal Template source types (`DOS/DOS.AI#11333`, `DOS/DOS.AI#11357`).
pub const TEMPLATE_SOURCE_TYPES: &[&str] = &[
    "procedure_attachment",
    "statutory_appendix",
    "curated_contract",
];

/// All 4 canonical Official & Curated Legal Template `source_type` filter values.
pub const TEMPLATE_SOURCE_FILTERS: &[&str] = &["all", "curated_contract", "procedure", "appendix"];

/// All 2 canonical Curated Contract Template language codes (`DOS/DOS.AI#11357`).
pub const TEMPLATE_LANGUAGES: &[&str] = &["vi", "vi-en"];

/// All 5 canonical Curated Contract Template category slugs (`DOS/DOS.AI#11357`).
pub const CURATED_CONTRACT_CATEGORIES: &[&str] = &[
    "lao-dong-nhan-su",
    "thuong-mai-dich-vu",
    "bat-dong-san-thue",
    "doanh-nghiep-dau-tu",
    "dan-su",
];

/// All 5 canonical Official Legal Template effectiveness status values.
pub const TEMPLATE_EFFECTIVENESS_STATUSES: &[&str] = &[
    "valid",
    "amended",
    "expired",
    "not_yet_effective",
    "unknown",
];

/// All 4 canonical Official Legal Template `status` filter values.
pub const TEMPLATE_STATUS_FILTERS: &[&str] = &["all", "valid", "amended", "expired"];

/// All 4 canonical Official Legal Template downloadable file types.
pub const TEMPLATE_FILE_TYPES: &[&str] = &["docx", "doc", "pdf", "html"];

/// All 21 canonical Vietnam HS Tariff & Customs Duty regimes (`DOS/DOS.AI#11576`).
pub const HS_TARIFF_REGIMES: [&str; 21] = [
    "MFN", "NORMAL", "EXPORT", "VAT", "SCT", "ATIGA", "ACFTA", "AJCEP", "VJEPA", "AKFTA",
    "AANZFTA", "AIFTA", "VKFTA", "VCFTA", "VN_EAEU", "CPTPP", "EVFTA", "UKVFTA", "RCEP", "AHKFTA",
    "VIFTA",
];

/// All 16 preferential Free Trade Agreement (FTA) regimes in Vietnam's HS Tariff schedule
/// (every regime in [`HS_TARIFF_REGIMES`] except `MFN`, `NORMAL`, `EXPORT`, `VAT`, and `SCT`).
pub const HS_FTA_REGIMES: [&str; 16] = [
    "ATIGA", "ACFTA", "AJCEP", "VJEPA", "AKFTA", "AANZFTA", "AIFTA", "VKFTA", "VCFTA", "VN_EAEU",
    "CPTPP", "EVFTA", "UKVFTA", "RCEP", "AHKFTA", "VIFTA",
];

/// All 4 valid HS code hierarchy levels (2-digit chapter, 4-digit heading, 6-digit subheading, 8-digit AHTN).
pub const HS_CODE_LEVELS: [u8; 4] = [2, 4, 6, 8];

/// All 2 supported CIF valuation currencies for HS tariff calculation.
pub const HS_TARIFF_CURRENCIES: [&str; 2] = ["VND", "USD"];

/// The 2 HS Tariff MCP tool names (`search_hs_codes`, `get_hs_tariff`).
pub const HS_MCP_TOOL_NAMES: [&str; 2] = ["search_hs_codes", "get_hs_tariff"];

/// All 3 canonical Administrative Procedure (TTHC) implementation levels (`DOS/DOS.AI#11643`).
pub const PROCEDURE_LEVELS: [&str; 3] = ["ministry", "province", "ward"];

/// All 4 canonical Administrative Procedure Legal-Basis Drift Alert severities (`DOS/DOS.AI#11643`).
pub const PROCEDURE_DRIFT_SEVERITIES: [&str; 4] = [
    "expired",
    "partially_repealed",
    "amended",
    "not_yet_effective",
];

/// Canonical National Public Service Portal (DVCQG) source URL prefix (`DOS/DOS.AI#11643`).
pub const DVCQG_SOURCE_URL_PREFIX: &str = "https://dichvucong.gov.vn/";

/// The 2 Administrative Procedure (TTHC) MCP tool names (`search_procedures`, `get_procedure`).
pub const PROCEDURE_MCP_TOOL_NAMES: [&str; 2] = ["search_procedures", "get_procedure"];

/// All 13 canonical DOS Legal API error codes (`specs/evidence-pack.schema.json`).
pub const LAW_ERROR_CODES: [&str; 13] = [
    "INVALID_URI",
    "INVALID_DATE_RANGE",
    "NOT_FOUND",
    "INSUFFICIENT_EVIDENCE",
    "EXECUTION_GATE_BLOCKED",
    "AI_DISABLED",
    "UNAUTHORIZED",
    "FORBIDDEN_REVIEWER_ROLE",
    "SSRF_BLOCKED",
    "WEBHOOK_REPLAY_EXPIRED",
    "WEBHOOK_SIGNATURE_INVALID",
    "RATE_LIMITED",
    "INTERNAL_ERROR",
];

/// All 7 canonical webhook event types (`specs/webhook-events.schema.json`).
pub const WEBHOOK_EVENT_TYPES: [&str; 7] = [
    "legal.document.published",
    "legal.document.amended",
    "legal.document.repealed",
    "legal.wiki.stale",
    "legal.obligation.impacted",
    "business.risk.detected",
    "business.status.changed",
];

/// All 22 canonical MCP tool names in exact manifest order (`mcp/tools.json`).
pub const CANONICAL_MCP_TOOLS: [&str; 22] = [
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
    "get_procedure",
];

/// All 64 canonical Vietnamese province and municipality slugs
/// (63 current provinces/municipalities plus historical `"ha-tay"`) in exact schema order.
pub const VIETNAM_PROVINCE_CODES: [&str; 64] = [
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
    "ha-tay",
];
