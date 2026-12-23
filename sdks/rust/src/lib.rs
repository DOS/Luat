//! Official zero-dependency Rust SDK for the DOS Legal Core REST v1 API
//! (`https://api.dos.ai/v1/law`) and Streamable HTTP MCP 2025-03-26 server
//! (`https://api.dos.ai/mcp/law`).

#![forbid(unsafe_code)]

pub mod client;
pub mod constants;
pub mod crypto;
pub mod error;
pub mod json;
pub mod mcp;
pub mod tax_code;
pub mod transport;
pub mod uri;
pub mod webhooks;

pub use client::{
    CuratedContractSection, CuratedLegalBasis, DosLawClient, DosLawClientConfig, GetHsTariffInput,
    GetProcedureInput, GetTemplateInput, HsCodeDetailOptions, HsCodeSearchQuery,
    HsTariffCalculateRequest, ProcedureAttachment, ProcedureDetail, ProcedureExecutionCase,
    ProcedureExecutionMethod, ProcedureExecutionStep, ProcedureFee, ProcedureLegalBasis,
    ProcedureNamedRef, ProcedurePagination, ProcedureProfileAttachmentRef,
    ProcedureProfileComponent, ProcedureSearchFilters, ProcedureSearchQuery,
    ProcedureSearchResponse, ProcedureSummary, TemplateCountsBySource, TemplateDetail,
    TemplateDocxDownload, TemplateFilters, TemplateItem, TemplateLegalBasis, TemplatePagination,
    TemplatesListQuery, TemplatesListResponse,
};
pub use constants::{
    ANLE_SOURCE_URL_PREFIX, BROWSE_CATALOG_SORTS, CANONICAL_MCP_TOOLS, CASE_LAW_DOMAINS,
    CASE_LAW_STATUSES, CATALOG_DOC_TYPE_INPUTS, CATALOG_QUERY_MAX_LENGTH,
    CURATED_CONTRACT_CATEGORIES, DEFAULT_BASE_URL, DEFAULT_MCP_URL, DEFAULT_USER_AGENT,
    DEFAULT_WEBHOOK_TOLERANCE_SECONDS, DVCQG_SOURCE_URL_PREFIX, EFFECTIVENESS_STATUSES,
    ENTITY_TYPES, HEADER_WEBHOOK_DELIVERY_ID, HEADER_WEBHOOK_SIGNATURE, HEADER_WEBHOOK_TIMESTAMP,
    HS_CODE_LEVELS, HS_FTA_REGIMES, HS_MCP_TOOL_NAMES, HS_TARIFF_CURRENCIES, HS_TARIFF_REGIMES,
    INVOICE_TYPES, JURISDICTION_SCOPES, LAW_ERROR_CODES, LEGAL_DOC_TYPES, LEGAL_LOCALES,
    MCP_PROTOCOL_VERSION, MIN_WEBHOOK_SECRET_LENGTH, PROCEDURE_DRIFT_SEVERITIES, PROCEDURE_LEVELS,
    PROCEDURE_MCP_TOOL_NAMES, REGULATORY_IMPACT_BASES, SDK_VERSION, SEARCH_IN_SCOPES, TAX_METHODS,
    TEMPLATE_EFFECTIVENESS_STATUSES, TEMPLATE_FILE_TYPES, TEMPLATE_LANGUAGES,
    TEMPLATE_SOURCE_FILTERS, TEMPLATE_SOURCE_TYPES, TEMPLATE_STATUS_FILTERS,
    VIETNAM_PROVINCE_CODES, WATCH_DELIVERY_MODES, WATCH_SUBSCRIPTION_SCOPES, WEBHOOK_EVENT_TYPES,
};
pub use crypto::{ct_eq, generate_uuid_v4, hex_decode_lower, hex_encode, hmac_sha256, sha256};
pub use error::{ApiError, DosLawError, McpError, Result, WebhookVerificationError};
pub use json::JsonValue;
pub use mcp::{DosLawMcpClient, DosLawMcpClientConfig};
pub use tax_code::{classify_tax_code_kind, is_valid_tax_code, normalize_tax_code};
pub use transport::{
    encode_query, is_loopback_host, percent_encode, validate_endpoint_url, HttpRequest,
    HttpResponse, HttpTransport, StdHttpTransport,
};
pub use uri::{
    build_document_uri, build_node_uri, extract_document_uri, is_consolidated_legal_doc_ref,
    is_hs_fta_regime, is_safe_hs_source_url, is_valid_canonical_uri, is_valid_case_law_slug,
    is_valid_curated_template_id, is_valid_document_uri, is_valid_docx_download_path,
    is_valid_dvcqg_source_url, is_valid_hs_chapter, is_valid_hs_code, is_valid_node_uri,
    is_valid_procedure_code_or_slug, is_valid_template_id, normalize_doc_number,
    normalize_hs_code_input, parse_canonical_uri, sanitize_official_gov_download_url,
    validate_canonical_uri, CanonicalUri, StructuralSegment,
};
pub use webhooks::{
    compute_webhook_signature, headers_map_to_pairs, is_valid_uuid, parse_webhook_event,
    sign_webhook_payload, verify_webhook_signature, SignWebhookOptions, SignedWebhookPayload,
    VerifyWebhookOptions, WebhookEvent, WebhookVerificationResult,
};
