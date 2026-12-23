//! Zero-dependency REST v1 client (`DosLawClient`) covering all 27 DOS Legal Core operations.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use crate::constants::{
    BROWSE_CATALOG_SORTS, CASE_LAW_DOMAINS, CASE_LAW_STATUSES, CATALOG_DOC_TYPE_INPUTS,
    CATALOG_QUERY_MAX_LENGTH, DEFAULT_BASE_URL, DEFAULT_USER_AGENT, EFFECTIVENESS_STATUSES,
    ENTITY_TYPES, HS_CODE_LEVELS, HS_TARIFF_CURRENCIES, HS_TARIFF_REGIMES, INVOICE_TYPES,
    JURISDICTION_SCOPES, LEGAL_LOCALES, PROCEDURE_LEVELS, SEARCH_IN_SCOPES, TAX_METHODS,
    TEMPLATE_SOURCE_FILTERS, TEMPLATE_STATUS_FILTERS, WATCH_DELIVERY_MODES,
    WATCH_SUBSCRIPTION_SCOPES,
};
use crate::error::{ApiError, DosLawError, Result};
use crate::json::JsonValue;
use crate::tax_code::normalize_tax_code;
use crate::transport::{
    encode_query, parse_url, percent_encode, validate_endpoint_url, HttpRequest, HttpTransport,
    StdHttpTransport,
};
use crate::uri::{
    is_valid_case_law_slug, is_valid_curated_template_id, is_valid_hs_chapter,
    is_valid_procedure_code_or_slug, is_valid_template_id, normalize_hs_code_input,
    validate_canonical_uri,
};
use crate::webhooks::is_valid_uuid;

const DEFAULT_MAX_RETRIES: u32 = 2;
const MAX_ALLOWED_RETRIES: u32 = 5;
const DEFAULT_TIMEOUT_SECS: u64 = 30;
const DEFAULT_RETRY_BASE_MS: u64 = 250;
const DEFAULT_RETRY_MAX_SECS: u64 = 10;
const MAX_ISSUER_CHARS: usize = 120;
const MIN_LEGAL_YEAR: i64 = 1945;
const MAX_LEGAL_YEAR: i64 = 2100;
const MIN_LEGAL_URI_CHARS: usize = 8;
const MAX_LEGAL_URI_CHARS: usize = 256;
const MAX_IMPACT_DOMAINS: usize = 20;
const MAX_WATCHLIST_LIMIT: i64 = 200;
const MAX_WATCHLIST_OFFSET: i64 = 100_000;
const MAX_WATCHLIST_ITEMS: usize = 50;
const MAX_WATCHLIST_LABEL_CHARS: usize = 120;
const MAX_REINSTATEMENT_NOTICE_CHARS: usize = 120;
const MAX_CORRECTION_EVIDENCE_CHARS: usize = 2000;
const MAX_CASE_LAW_QUERY_CHARS: usize = 300;
const MIN_CASE_LAW_YEAR: i64 = 2000;
const MAX_CASE_LAW_YEAR: i64 = 2100;
const MIN_CASE_LAW_PAGE: i64 = 1;
const MAX_CASE_LAW_PAGE: i64 = 200;
const MIN_CASE_LAW_LIMIT: i64 = 1;
const MAX_CASE_LAW_LIMIT: i64 = 50;
const MAX_TEMPLATE_QUERY_CHARS: usize = 200;
const MAX_TEMPLATE_DOMAIN_CHARS: usize = 160;
const MIN_TEMPLATE_PAGE: i64 = 1;
const MAX_TEMPLATE_PAGE: i64 = 1000;
const MIN_TEMPLATE_LIMIT: i64 = 1;
const MAX_TEMPLATE_LIMIT: i64 = 100;
const MAX_HS_QUERY_CHARS: usize = 200;
const MIN_HS_PAGE: i64 = 1;
const MAX_HS_PAGE: i64 = 200;
const MIN_HS_LIMIT: i64 = 1;
const MAX_HS_LIMIT: i64 = 50;
const MAX_HS_CIF_VALUE: f64 = 1e15;
const MAX_HS_EXCHANGE_RATE_VND: f64 = 1e9;
const MAX_HS_VAT_RATE_PCT: f64 = 100.0;
const MAX_HS_SCT_RATE_PCT: f64 = 500.0;
const MAX_PROCEDURE_QUERY_CHARS: usize = 200;
const MAX_PROCEDURE_AGENCY_CODE_CHARS: usize = 64;
const MAX_PROCEDURE_CATEGORY_CHARS: usize = 200;
const MIN_PROCEDURE_PAGE: i64 = 1;
const MAX_PROCEDURE_PAGE: i64 = 1000;
const MIN_PROCEDURE_PAGE_SIZE: i64 = 1;
const MAX_PROCEDURE_PAGE_SIZE: i64 = 50;

/// Query parameters for `GET /v1/law/procedures` and MCP `search_procedures` (`DOS/DOS.AI#11643`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ProcedureSearchQuery {
    pub q: Option<String>,
    pub level: Option<String>,
    pub agency_code: Option<String>,
    pub category: Option<String>,
    pub full_process: Option<bool>,
    pub page: Option<u32>,
    pub page_size: Option<u32>,
}

impl ProcedureSearchQuery {
    /// Serializes populated query fields into a [`JsonValue`] object suitable for
    /// [`DosLawClient::search_procedures`] or [`crate::DosLawMcpClient::search_procedures`].
    pub fn to_json_value(&self) -> JsonValue {
        let mut out = BTreeMap::new();
        if let Some(ref v) = self.q {
            out.insert("q".to_string(), JsonValue::String(v.clone()));
        }
        if let Some(ref v) = self.level {
            out.insert("level".to_string(), JsonValue::String(v.clone()));
        }
        if let Some(ref v) = self.agency_code {
            out.insert("agency_code".to_string(), JsonValue::String(v.clone()));
        }
        if let Some(ref v) = self.category {
            out.insert("category".to_string(), JsonValue::String(v.clone()));
        }
        if let Some(v) = self.full_process {
            out.insert("full_process".to_string(), JsonValue::Bool(v));
        }
        if let Some(v) = self.page {
            out.insert("page".to_string(), JsonValue::from(i64::from(v)));
        }
        if let Some(v) = self.page_size {
            out.insert("page_size".to_string(), JsonValue::from(i64::from(v)));
        }
        JsonValue::Object(out)
    }
}

/// Input parameters for `GET /v1/law/procedures/{code_or_slug}` and MCP `get_procedure`
/// (`DOS/DOS.AI#11643`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GetProcedureInput {
    pub code_or_slug: String,
    pub as_of_date: Option<String>,
}

impl GetProcedureInput {
    /// Creates a new procedure detail input with the required `code_or_slug`.
    pub fn new(code_or_slug: impl Into<String>) -> Self {
        Self {
            code_or_slug: code_or_slug.into(),
            as_of_date: None,
        }
    }

    /// Serializes this input into a [`JsonValue`] object.
    pub fn to_json_value(&self) -> JsonValue {
        let mut out = BTreeMap::new();
        out.insert(
            "code_or_slug".to_string(),
            JsonValue::String(self.code_or_slug.clone()),
        );
        if let Some(ref v) = self.as_of_date {
            out.insert("as_of_date".to_string(), JsonValue::String(v.clone()));
        }
        JsonValue::Object(out)
    }
}

/// Named reference (agency, category, subject type, or result) attached to a [`ProcedureDetail`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcedureNamedRef {
    pub id: Option<String>,
    pub code: Option<String>,
    pub name: String,
}

impl ProcedureNamedRef {
    /// Parses a [`ProcedureNamedRef`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "ProcedureNamedRef")?;
        Ok(Self {
            id: json_opt_string(map, "id"),
            code: json_opt_string(map, "code"),
            name: json_req_string(map, "name", "ProcedureNamedRef")?,
        })
    }
}

/// Statutory fee or charge entry attached to a [`ProcedureExecutionMethod`].
#[derive(Debug, Clone, PartialEq)]
pub struct ProcedureFee {
    pub fee_type: Option<String>,
    pub value: Option<f64>,
    pub currency_name: Option<String>,
    pub description: Option<String>,
}

impl ProcedureFee {
    /// Parses a [`ProcedureFee`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "ProcedureFee")?;
        Ok(Self {
            fee_type: json_opt_string(map, "type"),
            value: json_opt_f64(map, "value"),
            currency_name: json_opt_string(map, "currency_name"),
            description: json_opt_string(map, "description"),
        })
    }
}

/// Submission/execution method and processing SLA attached to a [`ProcedureDetail`].
#[derive(Debug, Clone, PartialEq)]
pub struct ProcedureExecutionMethod {
    pub submission_method: String,
    pub processing_time: Option<f64>,
    pub processing_time_unit: Option<String>,
    pub description: Option<String>,
    pub fees: Vec<ProcedureFee>,
}

impl ProcedureExecutionMethod {
    /// Parses a [`ProcedureExecutionMethod`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "ProcedureExecutionMethod")?;
        let mut fees = Vec::new();
        if let Some(arr) = map.get("fees").and_then(JsonValue::as_array) {
            for fee in arr {
                fees.push(ProcedureFee::from_json_value(fee)?);
            }
        }
        Ok(Self {
            submission_method: json_req_string(
                map,
                "submission_method",
                "ProcedureExecutionMethod",
            )?,
            processing_time: json_opt_f64(map, "processing_time"),
            processing_time_unit: json_opt_string(map, "processing_time_unit"),
            description: json_opt_string(map, "description"),
            fees,
        })
    }
}

/// Ordered execution step in an administrative procedure.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcedureExecutionStep {
    pub step_order: u32,
    pub name: Option<String>,
    pub description: String,
}

impl ProcedureExecutionStep {
    /// Parses a [`ProcedureExecutionStep`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "ProcedureExecutionStep")?;
        Ok(Self {
            step_order: json_u32(map, "step_order")?,
            name: json_opt_string(map, "name"),
            description: json_req_string(map, "description", "ProcedureExecutionStep")?,
        })
    }
}

/// Attachment reference inside a [`ProcedureProfileComponent`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcedureProfileAttachmentRef {
    pub id: String,
    pub file_name: String,
}

impl ProcedureProfileAttachmentRef {
    /// Parses a [`ProcedureProfileAttachmentRef`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "ProcedureProfileAttachmentRef")?;
        Ok(Self {
            id: json_req_string(map, "id", "ProcedureProfileAttachmentRef")?,
            file_name: json_req_string(map, "file_name", "ProcedureProfileAttachmentRef")?,
        })
    }
}

/// Dossier component required for an administrative procedure execution case.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcedureProfileComponent {
    pub profile_component_id: Option<String>,
    pub code: Option<String>,
    pub name: String,
    pub original_qty: Option<u32>,
    pub copy_qty: Option<u32>,
    pub required: bool,
    pub attachments: Vec<ProcedureProfileAttachmentRef>,
}

impl ProcedureProfileComponent {
    /// Parses a [`ProcedureProfileComponent`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "ProcedureProfileComponent")?;
        let mut attachments = Vec::new();
        if let Some(arr) = map.get("attachments").and_then(JsonValue::as_array) {
            for att in arr {
                attachments.push(ProcedureProfileAttachmentRef::from_json_value(att)?);
            }
        }
        Ok(Self {
            profile_component_id: json_opt_string(map, "profile_component_id"),
            code: json_opt_string(map, "code"),
            name: json_req_string(map, "name", "ProcedureProfileComponent")?,
            original_qty: json_opt_u32(map, "original_qty")?,
            copy_qty: json_opt_u32(map, "copy_qty")?,
            required: json_opt_bool(map, "required").unwrap_or(false),
            attachments,
        })
    }
}

/// Execution case grouping required dossier components.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcedureExecutionCase {
    pub name: String,
    pub profile_components: Vec<ProcedureProfileComponent>,
}

impl ProcedureExecutionCase {
    /// Parses a [`ProcedureExecutionCase`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "ProcedureExecutionCase")?;
        let mut profile_components = Vec::new();
        if let Some(arr) = map.get("profile_components").and_then(JsonValue::as_array) {
            for comp in arr {
                profile_components.push(ProcedureProfileComponent::from_json_value(comp)?);
            }
        }
        Ok(Self {
            name: json_req_string(map, "name", "ProcedureExecutionCase")?,
            profile_components,
        })
    }
}

/// Official DVCQG form/template attachment linked to a [`ProcedureDetail`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcedureAttachment {
    pub id: String,
    pub dvcqg_file_id: String,
    pub file_name: String,
    pub component_name: Option<String>,
    pub case_name: Option<String>,
    pub storage_uri: Option<String>,
    pub mime_type: Option<String>,
    pub byte_size: Option<u64>,
    pub ordinal: u32,
}

impl ProcedureAttachment {
    /// Parses a [`ProcedureAttachment`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "ProcedureAttachment")?;
        Ok(Self {
            id: json_req_string(map, "id", "ProcedureAttachment")?,
            dvcqg_file_id: json_req_string(map, "dvcqg_file_id", "ProcedureAttachment")?,
            file_name: json_req_string(map, "file_name", "ProcedureAttachment")?,
            component_name: json_opt_string(map, "component_name"),
            case_name: json_opt_string(map, "case_name"),
            storage_uri: json_opt_string(map, "storage_uri"),
            mime_type: json_opt_string(map, "mime_type"),
            byte_size: json_opt_u64(map, "byte_size")?,
            ordinal: json_u32(map, "ordinal")?,
        })
    }
}

/// Legal basis citation with point-in-time effectiveness and Legal-Basis Drift Alert metadata.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcedureLegalBasis {
    pub id: String,
    pub raw_code: String,
    pub doc_number: String,
    pub title: String,
    pub ordinal: u32,
    pub doc_uri: Option<String>,
    pub linked_doc_title: Option<String>,
    pub effectiveness_status: Option<String>,
    pub is_partially_repealed: bool,
    pub drift_alert: bool,
    pub drift_severity: Option<String>,
    pub drift_message: Option<String>,
}

impl ProcedureLegalBasis {
    /// Parses a [`ProcedureLegalBasis`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "ProcedureLegalBasis")?;
        Ok(Self {
            id: json_req_string(map, "id", "ProcedureLegalBasis")?,
            raw_code: json_req_string(map, "raw_code", "ProcedureLegalBasis")?,
            doc_number: json_req_string(map, "doc_number", "ProcedureLegalBasis")?,
            title: json_req_string(map, "title", "ProcedureLegalBasis")?,
            ordinal: json_u32(map, "ordinal")?,
            doc_uri: json_opt_string(map, "doc_uri"),
            linked_doc_title: json_opt_string(map, "linked_doc_title"),
            effectiveness_status: json_opt_string(map, "effectiveness_status"),
            is_partially_repealed: json_opt_bool(map, "is_partially_repealed").unwrap_or(false),
            drift_alert: json_opt_bool(map, "drift_alert").unwrap_or(false),
            drift_severity: json_opt_string(map, "drift_severity"),
            drift_message: json_opt_string(map, "drift_message"),
        })
    }
}

/// Summary item representing an official DVCQG Administrative Procedure (TTHC).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcedureSummary {
    pub id: String,
    pub dvcqg_id: String,
    pub procedure_code: String,
    pub slug: String,
    pub name: String,
    pub formality_type: String,
    pub state: String,
    pub decision_number: Option<String>,
    pub decision_date: Option<String>,
    pub publication_date: Option<String>,
    pub promulgating_agency_code: Option<String>,
    pub promulgating_agency_name: Option<String>,
    pub executing_agencies: Option<String>,
    pub is_ministry: bool,
    pub is_province: bool,
    pub is_ward: bool,
    pub is_other_agency: bool,
    pub is_full_process: bool,
    pub is_non_territorial: bool,
    pub is_offline_only: bool,
    pub categories: Vec<String>,
    pub source_url: String,
    pub source_updated_at: Option<String>,
    pub legal_basis_count: u32,
    pub linked_legal_basis_count: u32,
    pub has_drift_alert: bool,
}

impl ProcedureSummary {
    /// Parses a [`ProcedureSummary`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "ProcedureSummary")?;
        Ok(Self {
            id: json_req_string(map, "id", "ProcedureSummary")?,
            dvcqg_id: json_req_string(map, "dvcqg_id", "ProcedureSummary")?,
            procedure_code: json_req_string(map, "procedure_code", "ProcedureSummary")?,
            slug: json_req_string(map, "slug", "ProcedureSummary")?,
            name: json_req_string(map, "name", "ProcedureSummary")?,
            formality_type: json_req_string(map, "formality_type", "ProcedureSummary")?,
            state: json_req_string(map, "state", "ProcedureSummary")?,
            decision_number: json_opt_string(map, "decision_number"),
            decision_date: json_opt_string(map, "decision_date"),
            publication_date: json_opt_string(map, "publication_date"),
            promulgating_agency_code: json_opt_string(map, "promulgating_agency_code"),
            promulgating_agency_name: json_opt_string(map, "promulgating_agency_name"),
            executing_agencies: json_opt_string(map, "executing_agencies"),
            is_ministry: json_req_bool(map, "is_ministry", "ProcedureSummary")?,
            is_province: json_req_bool(map, "is_province", "ProcedureSummary")?,
            is_ward: json_req_bool(map, "is_ward", "ProcedureSummary")?,
            is_other_agency: json_req_bool(map, "is_other_agency", "ProcedureSummary")?,
            is_full_process: json_req_bool(map, "is_full_process", "ProcedureSummary")?,
            is_non_territorial: json_req_bool(map, "is_non_territorial", "ProcedureSummary")?,
            is_offline_only: json_req_bool(map, "is_offline_only", "ProcedureSummary")?,
            categories: json_opt_string_vec(map, "categories"),
            source_url: json_req_string(map, "source_url", "ProcedureSummary")?,
            source_updated_at: json_opt_string(map, "source_updated_at"),
            legal_basis_count: json_u32(map, "legal_basis_count")?,
            linked_legal_basis_count: json_u32(map, "linked_legal_basis_count")?,
            has_drift_alert: json_req_bool(map, "has_drift_alert", "ProcedureSummary")?,
        })
    }
}

/// Full detail payload for `GET /v1/law/procedures/{code_or_slug}` (extends [`ProcedureSummary`]).
#[derive(Debug, Clone, PartialEq)]
pub struct ProcedureDetail {
    pub id: String,
    pub dvcqg_id: String,
    pub procedure_code: String,
    pub slug: String,
    pub name: String,
    pub formality_type: String,
    pub state: String,
    pub decision_number: Option<String>,
    pub decision_date: Option<String>,
    pub publication_date: Option<String>,
    pub promulgating_agency_code: Option<String>,
    pub promulgating_agency_name: Option<String>,
    pub executing_agencies: Option<String>,
    pub is_ministry: bool,
    pub is_province: bool,
    pub is_ward: bool,
    pub is_other_agency: bool,
    pub is_full_process: bool,
    pub is_non_territorial: bool,
    pub is_offline_only: bool,
    pub categories: Vec<String>,
    pub source_url: String,
    pub source_updated_at: Option<String>,
    pub legal_basis_count: u32,
    pub linked_legal_basis_count: u32,
    pub has_drift_alert: bool,
    pub executing_agencies_details: Vec<ProcedureNamedRef>,
    pub categories_details: Vec<ProcedureNamedRef>,
    pub subject_types: Vec<ProcedureNamedRef>,
    pub results: Vec<ProcedureNamedRef>,
    pub execution_methods: Vec<ProcedureExecutionMethod>,
    pub execution_steps: Vec<ProcedureExecutionStep>,
    pub execution_cases: Vec<ProcedureExecutionCase>,
    pub requirements_and_conditions: Option<String>,
    pub legal_bases: Vec<ProcedureLegalBasis>,
    pub attachments: Vec<ProcedureAttachment>,
    pub as_of_date: String,
    pub content_sha256: String,
}

impl ProcedureDetail {
    /// Parses a [`ProcedureDetail`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let summary = ProcedureSummary::from_json_value(value)?;
        let map = require_object(value, "ProcedureDetail")?;
        let parse_named_refs = |field: &str| -> Result<Vec<ProcedureNamedRef>> {
            let mut items = Vec::new();
            if let Some(arr) = map.get(field).and_then(JsonValue::as_array) {
                for item in arr {
                    items.push(ProcedureNamedRef::from_json_value(item)?);
                }
            }
            Ok(items)
        };
        let mut execution_methods = Vec::new();
        if let Some(arr) = map.get("execution_methods").and_then(JsonValue::as_array) {
            for item in arr {
                execution_methods.push(ProcedureExecutionMethod::from_json_value(item)?);
            }
        }
        let mut execution_steps = Vec::new();
        if let Some(arr) = map.get("execution_steps").and_then(JsonValue::as_array) {
            for item in arr {
                execution_steps.push(ProcedureExecutionStep::from_json_value(item)?);
            }
        }
        let mut execution_cases = Vec::new();
        if let Some(arr) = map.get("execution_cases").and_then(JsonValue::as_array) {
            for item in arr {
                execution_cases.push(ProcedureExecutionCase::from_json_value(item)?);
            }
        }
        let mut legal_bases = Vec::new();
        if let Some(arr) = map.get("legal_bases").and_then(JsonValue::as_array) {
            for item in arr {
                legal_bases.push(ProcedureLegalBasis::from_json_value(item)?);
            }
        }
        let mut attachments = Vec::new();
        if let Some(arr) = map.get("attachments").and_then(JsonValue::as_array) {
            for item in arr {
                attachments.push(ProcedureAttachment::from_json_value(item)?);
            }
        }
        Ok(Self {
            id: summary.id,
            dvcqg_id: summary.dvcqg_id,
            procedure_code: summary.procedure_code,
            slug: summary.slug,
            name: summary.name,
            formality_type: summary.formality_type,
            state: summary.state,
            decision_number: summary.decision_number,
            decision_date: summary.decision_date,
            publication_date: summary.publication_date,
            promulgating_agency_code: summary.promulgating_agency_code,
            promulgating_agency_name: summary.promulgating_agency_name,
            executing_agencies: summary.executing_agencies,
            is_ministry: summary.is_ministry,
            is_province: summary.is_province,
            is_ward: summary.is_ward,
            is_other_agency: summary.is_other_agency,
            is_full_process: summary.is_full_process,
            is_non_territorial: summary.is_non_territorial,
            is_offline_only: summary.is_offline_only,
            categories: summary.categories,
            source_url: summary.source_url,
            source_updated_at: summary.source_updated_at,
            legal_basis_count: summary.legal_basis_count,
            linked_legal_basis_count: summary.linked_legal_basis_count,
            has_drift_alert: summary.has_drift_alert,
            executing_agencies_details: parse_named_refs("executing_agencies_details")?,
            categories_details: parse_named_refs("categories_details")?,
            subject_types: parse_named_refs("subject_types")?,
            results: parse_named_refs("results")?,
            execution_methods,
            execution_steps,
            execution_cases,
            requirements_and_conditions: json_opt_string(map, "requirements_and_conditions"),
            legal_bases,
            attachments,
            as_of_date: json_req_string(map, "as_of_date", "ProcedureDetail")?,
            content_sha256: json_req_string(map, "content_sha256", "ProcedureDetail")?,
        })
    }
}

/// Pagination metadata returned by `GET /v1/law/procedures`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcedurePagination {
    pub page: u32,
    pub page_size: u32,
    pub total_items: u64,
    pub total_pages: u32,
}

impl ProcedurePagination {
    /// Parses a [`ProcedurePagination`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "ProcedurePagination")?;
        Ok(Self {
            page: json_u32(map, "page")?,
            page_size: json_u32(map, "page_size")?,
            total_items: json_u64(map, "total_items")?,
            total_pages: json_u32(map, "total_pages")?,
        })
    }
}

/// Echoed filter state returned by `GET /v1/law/procedures`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ProcedureSearchFilters {
    pub q: Option<String>,
    pub level: Option<String>,
    pub agency_code: Option<String>,
    pub category: Option<String>,
    pub full_process: Option<bool>,
}

impl ProcedureSearchFilters {
    /// Parses a [`ProcedureSearchFilters`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "ProcedureSearchFilters")?;
        Ok(Self {
            q: json_opt_string(map, "q"),
            level: json_opt_string(map, "level"),
            agency_code: json_opt_string(map, "agency_code"),
            category: json_opt_string(map, "category"),
            full_process: json_opt_bool(map, "full_process"),
        })
    }
}

/// Paginated response payload for `GET /v1/law/procedures` (`DOS/DOS.AI#11643`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcedureSearchResponse {
    pub items: Vec<ProcedureSummary>,
    pub pagination: ProcedurePagination,
    pub filters: ProcedureSearchFilters,
}

impl ProcedureSearchResponse {
    /// Parses a [`ProcedureSearchResponse`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "ProcedureSearchResponse")?;
        let raw_items = map
            .get("items")
            .and_then(JsonValue::as_array)
            .ok_or_else(|| {
                DosLawError::Validation("ProcedureSearchResponse missing items array".to_string())
            })?;
        let mut items = Vec::with_capacity(raw_items.len());
        for item in raw_items {
            items.push(ProcedureSummary::from_json_value(item)?);
        }
        let pagination = map
            .get("pagination")
            .ok_or_else(|| {
                DosLawError::Validation("ProcedureSearchResponse missing pagination".to_string())
            })
            .and_then(ProcedurePagination::from_json_value)?;
        let filters = map
            .get("filters")
            .ok_or_else(|| {
                DosLawError::Validation("ProcedureSearchResponse missing filters".to_string())
            })
            .and_then(ProcedureSearchFilters::from_json_value)?;
        Ok(Self {
            items,
            pagination,
            filters,
        })
    }
}

/// Query parameters for `GET /v1/law/hs-codes` and MCP `search_hs_codes` (`DOS/DOS.AI#11576`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct HsCodeSearchQuery {
    pub q: Option<String>,
    pub chapter: Option<String>,
    pub level: Option<u8>,
    pub regime: Option<String>,
    pub as_of: Option<String>,
    pub page: Option<u32>,
    pub limit: Option<u32>,
}

impl HsCodeSearchQuery {
    /// Serializes populated query fields into a [`JsonValue`] object suitable for
    /// [`DosLawClient::search_hs_codes`] or [`crate::DosLawMcpClient::search_hs_codes`].
    pub fn to_json_value(&self) -> JsonValue {
        let mut out = BTreeMap::new();
        if let Some(ref v) = self.q {
            out.insert("q".to_string(), JsonValue::String(v.clone()));
        }
        if let Some(ref v) = self.chapter {
            out.insert("chapter".to_string(), JsonValue::String(v.clone()));
        }
        if let Some(v) = self.level {
            out.insert("level".to_string(), JsonValue::from(i64::from(v)));
        }
        if let Some(ref v) = self.regime {
            out.insert("regime".to_string(), JsonValue::String(v.clone()));
        }
        if let Some(ref v) = self.as_of {
            out.insert("as_of".to_string(), JsonValue::String(v.clone()));
        }
        if let Some(v) = self.page {
            out.insert("page".to_string(), JsonValue::from(i64::from(v)));
        }
        if let Some(v) = self.limit {
            out.insert("limit".to_string(), JsonValue::from(i64::from(v)));
        }
        JsonValue::Object(out)
    }
}

/// Optional query parameters for `GET /v1/law/hs-codes/{code}` (`DOS/DOS.AI#11576`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct HsCodeDetailOptions {
    pub regime: Option<String>,
    pub as_of: Option<String>,
}

impl HsCodeDetailOptions {
    /// Serializes populated detail options into a [`JsonValue`] object.
    pub fn to_json_value(&self) -> JsonValue {
        let mut out = BTreeMap::new();
        if let Some(ref v) = self.regime {
            out.insert("regime".to_string(), JsonValue::String(v.clone()));
        }
        if let Some(ref v) = self.as_of {
            out.insert("as_of".to_string(), JsonValue::String(v.clone()));
        }
        JsonValue::Object(out)
    }
}

/// Request payload for `POST /v1/law/hs-codes/calculate` (`DOS/DOS.AI#11576`).
#[derive(Debug, Clone, PartialEq)]
pub struct HsTariffCalculateRequest {
    pub hs_code: String,
    pub cif_value: f64,
    pub currency: Option<String>,
    pub exchange_rate_vnd: Option<f64>,
    pub regime: Option<String>,
    pub vat_rate_pct: Option<f64>,
    pub sct_rate_pct: Option<f64>,
    pub as_of: Option<String>,
}

impl HsTariffCalculateRequest {
    /// Creates a new tariff calculation request with required `hs_code` and `cif_value`.
    pub fn new(hs_code: impl Into<String>, cif_value: f64) -> Self {
        Self {
            hs_code: hs_code.into(),
            cif_value,
            currency: None,
            exchange_rate_vnd: None,
            regime: None,
            vat_rate_pct: None,
            sct_rate_pct: None,
            as_of: None,
        }
    }

    /// Serializes this request into a [`JsonValue`] object suitable for
    /// [`DosLawClient::calculate_hs_tariff`].
    pub fn to_json_value(&self) -> JsonValue {
        let mut out = BTreeMap::new();
        out.insert(
            "hs_code".to_string(),
            JsonValue::String(self.hs_code.clone()),
        );
        out.insert("cif_value".to_string(), JsonValue::Number(self.cif_value));
        if let Some(ref v) = self.currency {
            out.insert("currency".to_string(), JsonValue::String(v.clone()));
        }
        if let Some(v) = self.exchange_rate_vnd {
            out.insert("exchange_rate_vnd".to_string(), JsonValue::Number(v));
        }
        if let Some(ref v) = self.regime {
            out.insert("regime".to_string(), JsonValue::String(v.clone()));
        }
        if let Some(v) = self.vat_rate_pct {
            out.insert("vat_rate_pct".to_string(), JsonValue::Number(v));
        }
        if let Some(v) = self.sct_rate_pct {
            out.insert("sct_rate_pct".to_string(), JsonValue::Number(v));
        }
        if let Some(ref v) = self.as_of {
            out.insert("as_of".to_string(), JsonValue::String(v.clone()));
        }
        JsonValue::Object(out)
    }
}

/// Input parameters for MCP `get_hs_tariff` (`DOS/DOS.AI#11576`).
#[derive(Debug, Clone, PartialEq)]
pub struct GetHsTariffInput {
    pub hs_code: String,
    pub regime: Option<String>,
    pub as_of: Option<String>,
    pub cif_value: Option<f64>,
    pub currency: Option<String>,
    pub exchange_rate_vnd: Option<f64>,
    pub vat_rate_pct: Option<f64>,
    pub sct_rate_pct: Option<f64>,
}

impl GetHsTariffInput {
    /// Creates a new MCP `get_hs_tariff` input with the required `hs_code`.
    pub fn new(hs_code: impl Into<String>) -> Self {
        Self {
            hs_code: hs_code.into(),
            regime: None,
            as_of: None,
            cif_value: None,
            currency: None,
            exchange_rate_vnd: None,
            vat_rate_pct: None,
            sct_rate_pct: None,
        }
    }

    /// Serializes this input into a [`JsonValue`] object suitable for
    /// [`crate::DosLawMcpClient::get_hs_tariff`].
    pub fn to_json_value(&self) -> JsonValue {
        let mut out = BTreeMap::new();
        out.insert(
            "hs_code".to_string(),
            JsonValue::String(self.hs_code.clone()),
        );
        if let Some(ref v) = self.regime {
            out.insert("regime".to_string(), JsonValue::String(v.clone()));
        }
        if let Some(ref v) = self.as_of {
            out.insert("as_of".to_string(), JsonValue::String(v.clone()));
        }
        if let Some(v) = self.cif_value {
            out.insert("cif_value".to_string(), JsonValue::Number(v));
        }
        if let Some(ref v) = self.currency {
            out.insert("currency".to_string(), JsonValue::String(v.clone()));
        }
        if let Some(v) = self.exchange_rate_vnd {
            out.insert("exchange_rate_vnd".to_string(), JsonValue::Number(v));
        }
        if let Some(v) = self.vat_rate_pct {
            out.insert("vat_rate_pct".to_string(), JsonValue::Number(v));
        }
        if let Some(v) = self.sct_rate_pct {
            out.insert("sct_rate_pct".to_string(), JsonValue::Number(v));
        }
        JsonValue::Object(out)
    }
}

/// Query parameters for `GET /v1/law/templates` and MCP `search_templates`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TemplatesListQuery {
    pub q: Option<String>,
    pub domain: Option<String>,
    pub source_type: Option<String>,
    pub status: Option<String>,
    pub as_of_date: Option<String>,
    pub page: Option<u32>,
    pub limit: Option<u32>,
}

impl TemplatesListQuery {
    /// Serializes populated query fields into a [`JsonValue`] object suitable for
    /// [`DosLawClient::list_templates`] or [`crate::DosLawMcpClient::search_templates`].
    pub fn to_json_value(&self) -> JsonValue {
        let mut out = BTreeMap::new();
        if let Some(ref v) = self.q {
            out.insert("q".to_string(), JsonValue::String(v.clone()));
        }
        if let Some(ref v) = self.domain {
            out.insert("domain".to_string(), JsonValue::String(v.clone()));
        }
        if let Some(ref v) = self.source_type {
            out.insert("source_type".to_string(), JsonValue::String(v.clone()));
        }
        if let Some(ref v) = self.status {
            out.insert("status".to_string(), JsonValue::String(v.clone()));
        }
        if let Some(ref v) = self.as_of_date {
            out.insert("as_of_date".to_string(), JsonValue::String(v.clone()));
        }
        if let Some(v) = self.page {
            out.insert("page".to_string(), JsonValue::from(i64::from(v)));
        }
        if let Some(v) = self.limit {
            out.insert("limit".to_string(), JsonValue::from(i64::from(v)));
        }
        JsonValue::Object(out)
    }
}

/// Input parameters for `GET /v1/law/templates/{id}` and MCP `get_template`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GetTemplateInput {
    pub id: String,
    pub as_of_date: Option<String>,
}

impl GetTemplateInput {
    /// Serializes this input into a [`JsonValue`] object.
    pub fn to_json_value(&self) -> JsonValue {
        let mut out = BTreeMap::new();
        out.insert("id".to_string(), JsonValue::String(self.id.clone()));
        if let Some(ref v) = self.as_of_date {
            out.insert("as_of_date".to_string(), JsonValue::String(v.clone()));
        }
        JsonValue::Object(out)
    }
}

/// Pagination metadata returned by `GET /v1/law/templates`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TemplatePagination {
    pub page: u32,
    pub limit: u32,
    pub total_items: u64,
    pub total_pages: u32,
}

impl TemplatePagination {
    /// Parses a [`TemplatePagination`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "TemplatePagination")?;
        Ok(Self {
            page: json_u32(map, "page")?,
            limit: json_u32(map, "limit")?,
            total_items: json_u64(map, "total_items")?,
            total_pages: json_u32(map, "total_pages")?,
        })
    }
}

/// Echoed filter state returned by `GET /v1/law/templates`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TemplateFilters {
    pub q: Option<String>,
    pub domain: Option<String>,
    pub source_type: String,
    pub status: String,
}

impl TemplateFilters {
    /// Parses a [`TemplateFilters`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "TemplateFilters")?;
        Ok(Self {
            q: json_opt_string(map, "q"),
            domain: json_opt_string(map, "domain"),
            source_type: json_opt_string(map, "source_type").unwrap_or_default(),
            status: json_opt_string(map, "status").unwrap_or_default(),
        })
    }
}

/// Faceted template counts grouped by source filter.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TemplateCountsBySource {
    pub all: u64,
    pub procedure: u64,
    pub appendix: u64,
    pub curated_contract: u64,
}

impl TemplateCountsBySource {
    /// Parses a [`TemplateCountsBySource`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "TemplateCountsBySource")?;
        let curated_contract = match map.get("curated_contract").filter(|v| !v.is_null()) {
            Some(_) => json_u64(map, "curated_contract")?,
            None => 0,
        };
        Ok(Self {
            all: json_u64(map, "all")?,
            procedure: json_u64(map, "procedure")?,
            appendix: json_u64(map, "appendix")?,
            curated_contract,
        })
    }
}

/// Statutory legal basis reference attached to a curated contract template (`DOS/DOS.AI#11357`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CuratedLegalBasis {
    pub doc_uri: Option<String>,
    pub doc_number: Option<String>,
    pub title: Option<String>,
    pub articles: Option<String>,
    pub note: Option<String>,
}

impl CuratedLegalBasis {
    /// Parses a [`CuratedLegalBasis`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "CuratedLegalBasis")?;
        Ok(Self {
            doc_uri: json_opt_string(map, "doc_uri"),
            doc_number: json_opt_string(map, "doc_number"),
            title: json_opt_string(map, "title").or_else(|| json_opt_string(map, "doc_title")),
            articles: json_opt_string(map, "articles").or_else(|| json_opt_string(map, "article")),
            note: json_opt_string(map, "note"),
        })
    }
}

/// Structured clause/section of a curated contract template (`DOS/DOS.AI#11357`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CuratedContractSection {
    pub heading: String,
    pub body: String,
}

impl CuratedContractSection {
    /// Parses a [`CuratedContractSection`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "CuratedContractSection")?;
        Ok(Self {
            heading: json_opt_string(map, "heading")
                .or_else(|| json_opt_string(map, "title"))
                .unwrap_or_default(),
            body: json_opt_string(map, "body")
                .or_else(|| json_opt_string(map, "content"))
                .unwrap_or_default(),
        })
    }
}

/// Binary `.docx` download response from `GET /v1/law/templates/{id}/docx` (`DOS/DOS.AI#11357`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TemplateDocxDownload {
    pub data: Vec<u8>,
    pub content_type: String,
    pub content_disposition: Option<String>,
    pub filename: Option<String>,
    pub request_id: Option<String>,
}

/// Summary item representing an Official or Curated Vietnamese Legal Template
/// (`DOS/DOS.AI#11333`, `DOS/DOS.AI#11357`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TemplateItem {
    pub id: String,
    pub title: String,
    pub form_code: Option<String>,
    pub source_type: String,
    pub domain: Option<String>,
    pub issuing_body: Option<String>,
    pub legal_basis_doc_uri: Option<String>,
    pub legal_basis_doc_number: Option<String>,
    pub effectiveness_status: String,
    pub download_url: Option<String>,
    pub file_type: Option<String>,
    pub reader_node_uri: Option<String>,
    pub procedure_code: Option<String>,
    pub procedure_slug: Option<String>,
    pub procedure_name: Option<String>,
    pub updated_at: Option<String>,
    pub language: Option<String>,
    pub category: Option<String>,
    pub summary: Option<String>,
    pub placeholders: Vec<String>,
    pub sections: Vec<CuratedContractSection>,
    pub curated_legal_bases: Vec<CuratedLegalBasis>,
    pub compliance_notes: Vec<String>,
    pub docx_download_path: Option<String>,
}

impl TemplateItem {
    /// Parses a [`TemplateItem`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "TemplateItem")?;
        let mut sections = Vec::new();
        if let Some(arr) = map.get("sections").and_then(JsonValue::as_array) {
            for sec in arr {
                sections.push(CuratedContractSection::from_json_value(sec)?);
            }
        }
        let mut curated_legal_bases = Vec::new();
        if let Some(arr) = map.get("curated_legal_bases").and_then(JsonValue::as_array) {
            for basis in arr {
                curated_legal_bases.push(CuratedLegalBasis::from_json_value(basis)?);
            }
        }
        Ok(Self {
            id: json_req_string(map, "id", "TemplateItem")?,
            title: json_req_string(map, "title", "TemplateItem")?,
            form_code: json_opt_string(map, "form_code"),
            source_type: json_req_string(map, "source_type", "TemplateItem")?,
            domain: json_opt_string(map, "domain"),
            issuing_body: json_opt_string(map, "issuing_body"),
            legal_basis_doc_uri: json_opt_string(map, "legal_basis_doc_uri"),
            legal_basis_doc_number: json_opt_string(map, "legal_basis_doc_number"),
            effectiveness_status: json_req_string(map, "effectiveness_status", "TemplateItem")?,
            download_url: json_opt_string(map, "download_url"),
            file_type: json_opt_string(map, "file_type"),
            reader_node_uri: json_opt_string(map, "reader_node_uri"),
            procedure_code: json_opt_string(map, "procedure_code"),
            procedure_slug: json_opt_string(map, "procedure_slug"),
            procedure_name: json_opt_string(map, "procedure_name"),
            updated_at: json_opt_string(map, "updated_at"),
            language: json_opt_string(map, "language"),
            category: json_opt_string(map, "category"),
            summary: json_opt_string(map, "summary"),
            placeholders: json_opt_string_vec(map, "placeholders"),
            sections,
            curated_legal_bases,
            compliance_notes: json_opt_string_vec(map, "compliance_notes"),
            docx_download_path: json_opt_string(map, "docx_download_path"),
        })
    }
}

/// Paginated response payload for `GET /v1/law/templates`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TemplatesListResponse {
    pub items: Vec<TemplateItem>,
    pub pagination: TemplatePagination,
    pub as_of_date: Option<String>,
    pub filters: TemplateFilters,
    pub counts_by_source: Option<TemplateCountsBySource>,
    pub available_domains: Vec<String>,
}

impl TemplatesListResponse {
    /// Parses a [`TemplatesListResponse`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "TemplatesListResponse")?;
        let raw_items = map
            .get("items")
            .and_then(JsonValue::as_array)
            .ok_or_else(|| {
                DosLawError::Validation("TemplatesListResponse missing items array".to_string())
            })?;
        let mut items = Vec::with_capacity(raw_items.len());
        for item in raw_items {
            items.push(TemplateItem::from_json_value(item)?);
        }
        let pagination = map
            .get("pagination")
            .ok_or_else(|| {
                DosLawError::Validation("TemplatesListResponse missing pagination".to_string())
            })
            .and_then(TemplatePagination::from_json_value)?;
        let filters = map
            .get("filters")
            .ok_or_else(|| {
                DosLawError::Validation("TemplatesListResponse missing filters".to_string())
            })
            .and_then(TemplateFilters::from_json_value)?;
        let counts_by_source = match map.get("counts_by_source").filter(|v| !v.is_null()) {
            Some(v) => Some(TemplateCountsBySource::from_json_value(v)?),
            None => None,
        };
        let available_domains = map
            .get("available_domains")
            .and_then(JsonValue::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(JsonValue::as_str)
                    .map(ToString::to_string)
                    .collect()
            })
            .unwrap_or_default();
        Ok(Self {
            items,
            pagination,
            as_of_date: json_opt_string(map, "as_of_date"),
            filters,
            counts_by_source,
            available_domains,
        })
    }
}

/// Legal basis document entry attached to a [`TemplateDetail`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TemplateLegalBasis {
    pub doc_uri: Option<String>,
    pub doc_number: Option<String>,
    pub doc_title: Option<String>,
    pub effectiveness_status: String,
}

impl TemplateLegalBasis {
    /// Parses a [`TemplateLegalBasis`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let map = require_object(value, "TemplateLegalBasis")?;
        Ok(Self {
            doc_uri: json_opt_string(map, "doc_uri"),
            doc_number: json_opt_string(map, "doc_number"),
            doc_title: json_opt_string(map, "doc_title"),
            effectiveness_status: json_opt_string(map, "effectiveness_status").unwrap_or_default(),
        })
    }
}

/// Full detail payload for `GET /v1/law/templates/{id}` (extends [`TemplateItem`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TemplateDetail {
    pub id: String,
    pub title: String,
    pub form_code: Option<String>,
    pub source_type: String,
    pub domain: Option<String>,
    pub issuing_body: Option<String>,
    pub legal_basis_doc_uri: Option<String>,
    pub legal_basis_doc_number: Option<String>,
    pub effectiveness_status: String,
    pub download_url: Option<String>,
    pub file_type: Option<String>,
    pub reader_node_uri: Option<String>,
    pub procedure_code: Option<String>,
    pub procedure_slug: Option<String>,
    pub procedure_name: Option<String>,
    pub updated_at: Option<String>,
    pub language: Option<String>,
    pub category: Option<String>,
    pub summary: Option<String>,
    pub placeholders: Vec<String>,
    pub sections: Vec<CuratedContractSection>,
    pub curated_legal_bases: Vec<CuratedLegalBasis>,
    pub compliance_notes: Vec<String>,
    pub docx_download_path: Option<String>,
    pub as_of_date: Option<String>,
    pub file_name: Option<String>,
    pub component_name: Option<String>,
    pub preview_text: Option<String>,
    pub legal_bases: Vec<TemplateLegalBasis>,
    pub source_url: Option<String>,
}

impl TemplateDetail {
    /// Parses a [`TemplateDetail`] from a [`JsonValue`] object.
    pub fn from_json_value(value: &JsonValue) -> Result<Self> {
        let item = TemplateItem::from_json_value(value)?;
        let map = require_object(value, "TemplateDetail")?;
        let mut legal_bases = Vec::new();
        if let Some(arr) = map.get("legal_bases").and_then(JsonValue::as_array) {
            for basis in arr {
                legal_bases.push(TemplateLegalBasis::from_json_value(basis)?);
            }
        }
        Ok(Self {
            id: item.id,
            title: item.title,
            form_code: item.form_code,
            source_type: item.source_type,
            domain: item.domain,
            issuing_body: item.issuing_body,
            legal_basis_doc_uri: item.legal_basis_doc_uri,
            legal_basis_doc_number: item.legal_basis_doc_number,
            effectiveness_status: item.effectiveness_status,
            download_url: item.download_url,
            file_type: item.file_type,
            reader_node_uri: item.reader_node_uri,
            procedure_code: item.procedure_code,
            procedure_slug: item.procedure_slug,
            procedure_name: item.procedure_name,
            updated_at: item.updated_at,
            language: item.language,
            category: item.category,
            summary: item.summary,
            placeholders: item.placeholders,
            sections: item.sections,
            curated_legal_bases: item.curated_legal_bases,
            compliance_notes: item.compliance_notes,
            docx_download_path: item.docx_download_path,
            as_of_date: json_opt_string(map, "as_of_date"),
            file_name: json_opt_string(map, "file_name"),
            component_name: json_opt_string(map, "component_name"),
            preview_text: json_opt_string(map, "preview_text"),
            legal_bases,
            source_url: json_opt_string(map, "source_url"),
        })
    }
}

/// Configuration for [`DosLawClient`].
pub struct DosLawClientConfig {
    pub api_key: String,
    pub base_url: String,
    pub timeout: Duration,
    pub max_retries: u32,
    pub retry_base_delay: Duration,
    pub retry_max_delay: Duration,
    pub user_agent: String,
    pub transport: Arc<dyn HttpTransport>,
}

impl DosLawClientConfig {
    /// Creates a new configuration with production defaults (`https://api.dos.ai/v1/law`).
    pub fn new(api_key: impl Into<String>) -> Self {
        Self {
            api_key: api_key.into(),
            base_url: DEFAULT_BASE_URL.to_string(),
            timeout: Duration::from_secs(DEFAULT_TIMEOUT_SECS),
            max_retries: DEFAULT_MAX_RETRIES,
            retry_base_delay: Duration::from_millis(DEFAULT_RETRY_BASE_MS),
            retry_max_delay: Duration::from_secs(DEFAULT_RETRY_MAX_SECS),
            user_agent: DEFAULT_USER_AGENT.to_string(),
            transport: Arc::new(StdHttpTransport::new()),
        }
    }

    pub fn with_base_url(mut self, base_url: impl Into<String>) -> Self {
        self.base_url = base_url.into();
        self
    }

    pub fn with_timeout(mut self, timeout: Duration) -> Self {
        self.timeout = timeout;
        self
    }

    pub fn with_max_retries(mut self, max_retries: u32) -> Self {
        self.max_retries = max_retries;
        self
    }

    pub fn with_retry_delays(mut self, base_delay: Duration, max_delay: Duration) -> Self {
        self.retry_base_delay = base_delay;
        self.retry_max_delay = max_delay;
        self
    }

    pub fn with_user_agent(mut self, user_agent: impl Into<String>) -> Self {
        let trimmed = user_agent.into();
        if !trimmed.trim().is_empty() {
            self.user_agent = trimmed.trim().to_string();
        }
        self
    }

    pub fn with_transport(mut self, transport: Arc<dyn HttpTransport>) -> Self {
        self.transport = transport;
        self
    }
}

/// Zero-dependency REST v1 client for the DOS Legal Core API.
pub struct DosLawClient {
    api_key: String,
    base_url: String,
    timeout: Duration,
    max_retries: u32,
    retry_base_delay: Duration,
    retry_max_delay: Duration,
    user_agent: String,
    transport: Arc<dyn HttpTransport>,
}

impl DosLawClient {
    /// Creates a new client with default configuration targeting `https://api.dos.ai/v1/law`.
    pub fn new(api_key: impl Into<String>) -> Result<Self> {
        Self::with_config(DosLawClientConfig::new(api_key))
    }

    /// Creates a new client from an explicit [`DosLawClientConfig`].
    pub fn with_config(config: DosLawClientConfig) -> Result<Self> {
        if config.api_key.trim().is_empty() {
            return Err(DosLawError::Validation(
                "DosLawClient requires a non-empty api_key (dos_sk_...)".to_string(),
            ));
        }
        if config.timeout.is_zero() {
            return Err(DosLawError::Validation(
                "timeout must be positive".to_string(),
            ));
        }
        if config.max_retries > MAX_ALLOWED_RETRIES {
            return Err(DosLawError::Validation(format!(
                "max_retries must be between 0 and {MAX_ALLOWED_RETRIES}"
            )));
        }
        let base_url = validate_endpoint_url(&config.base_url, "base_url")?;

        Ok(Self {
            api_key: config.api_key,
            base_url,
            timeout: config.timeout,
            max_retries: config.max_retries,
            retry_base_delay: config.retry_base_delay,
            retry_max_delay: config.retry_max_delay,
            user_agent: config.user_agent,
            transport: config.transport,
        })
    }

    /// Returns the normalized base URL.
    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    fn do_request(
        &self,
        method: &str,
        path: &str,
        query: &[(String, String)],
        body: Option<&JsonValue>,
        retryable: bool,
    ) -> Result<JsonValue> {
        let mut url = format!("{}{}", self.base_url, path);
        if !query.is_empty() {
            url.push('?');
            url.push_str(&encode_query(query));
        }

        let payload = body.map(|v| v.to_json_string().into_bytes());

        let mut headers = vec![
            (
                "Authorization".to_string(),
                format!("Bearer {}", self.api_key),
            ),
            ("Accept".to_string(), "application/json".to_string()),
            ("User-Agent".to_string(), self.user_agent.clone()),
        ];
        if payload.is_some() {
            headers.push(("Content-Type".to_string(), "application/json".to_string()));
        }

        let mut attempt: u32 = 0;
        loop {
            let req = HttpRequest {
                method: method.to_string(),
                url: url.clone(),
                headers: headers.clone(),
                body: payload.clone(),
                timeout: self.timeout,
            };
            let resp = self.transport.send(&req)?;

            if (200..300).contains(&resp.status_code) {
                if resp.body.is_empty() {
                    return Ok(JsonValue::Null);
                }
                let text = std::str::from_utf8(&resp.body).map_err(|e| {
                    DosLawError::Json(format!("non-UTF-8 response body from {path}: {e}"))
                })?;
                return JsonValue::parse(text);
            }

            let retry_after_secs = parse_retry_after_secs(resp.header("Retry-After"));
            if retryable && matches!(resp.status_code, 429 | 503) && attempt < self.max_retries {
                if let Some(delay) = compute_retry_delay(
                    attempt,
                    retry_after_secs,
                    self.retry_base_delay,
                    self.retry_max_delay,
                ) {
                    if !delay.is_zero() {
                        thread::sleep(delay);
                    }
                    attempt += 1;
                    continue;
                }
            }

            return Err(DosLawError::Api(Box::new(build_api_error(
                &resp,
                path,
                retry_after_secs,
            ))));
        }
    }

    // 1. GET /catalog
    pub fn browse_catalog(&self, params: &JsonValue) -> Result<JsonValue> {
        let map = require_object(params, "browse_catalog")?;
        let q = match map.get("q") {
            None | Some(JsonValue::Null) => None,
            Some(v) => {
                let raw = v
                    .as_str()
                    .ok_or_else(|| DosLawError::Validation("q must be a string".to_string()))?;
                let trimmed = raw.trim();
                if trimmed.is_empty() {
                    None
                } else if trimmed.chars().count() > CATALOG_QUERY_MAX_LENGTH {
                    return Err(DosLawError::Validation(format!(
                        "q must be at most {CATALOG_QUERY_MAX_LENGTH} characters"
                    )));
                } else {
                    Some(trimmed.to_string())
                }
            }
        };

        let scope = optional_trimmed_str(map, "scope");
        let province = optional_trimmed_str(map, "province");
        validate_jurisdiction_filter(scope.as_deref(), province.as_deref())?;

        let doc_type = optional_trimmed_str(map, "doc_type");
        let status = optional_trimmed_str(map, "status");
        let issuer = optional_trimmed_str(map, "issuer");
        let year = optional_i64(map, "year")?;
        validate_advanced_filters(
            doc_type.as_deref(),
            status.as_deref(),
            issuer.as_deref(),
            year,
            None,
        )?;

        let sort = optional_trimmed_str(map, "sort");
        if let Some(s) = sort.as_deref() {
            if !BROWSE_CATALOG_SORTS.contains(&s) {
                return Err(DosLawError::Validation(format!("invalid sort {s:?}")));
            }
        }

        let page = optional_i64(map, "page")?;
        if let Some(p) = page {
            if p < 0 {
                return Err(DosLawError::Validation(
                    "page must be non-negative".to_string(),
                ));
            }
        }
        let limit = optional_i64(map, "limit")?;
        if let Some(l) = limit {
            if l < 0 {
                return Err(DosLawError::Validation(
                    "limit must be non-negative".to_string(),
                ));
            }
        }

        let mut query = Vec::new();
        if let Some(v) = optional_trimmed_str(map, "domain") {
            query.push(("domain".to_string(), v));
        }
        if let Some(v) = doc_type {
            query.push(("doc_type".to_string(), v));
        }
        if let Some(v) = optional_trimmed_str(map, "as_of_date") {
            query.push(("as_of_date".to_string(), v));
        }
        if let Some(v) = status {
            query.push(("status".to_string(), v));
        }
        if let Some(v) = issuer {
            query.push(("issuer".to_string(), v));
        }
        if let Some(v) = year.filter(|&y| y != 0) {
            query.push(("year".to_string(), v.to_string()));
        }
        if let Some(v) = sort {
            query.push(("sort".to_string(), v));
        }
        if let Some(v) = page.filter(|&p| p > 0) {
            query.push(("page".to_string(), v.to_string()));
        }
        if let Some(v) = limit.filter(|&l| l > 0) {
            query.push(("limit".to_string(), v.to_string()));
        }
        if let Some(v) = scope {
            query.push(("scope".to_string(), v));
        }
        if let Some(v) = province {
            query.push(("province".to_string(), v));
        }
        if let Some(v) = q {
            query.push(("q".to_string(), v));
        }

        self.do_request("GET", "/catalog", &query, None, true)
    }

    // 2. POST /search
    pub fn search_laws(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_search_laws_payload(params)?;
        self.do_request("POST", "/search", &[], Some(&payload), true)
    }

    // 3. GET /article
    pub fn get_article(&self, node_uri: &str, as_of_date: Option<&str>) -> Result<JsonValue> {
        if node_uri.trim().is_empty() {
            return Err(DosLawError::Validation(
                "get_article requires a non-empty node_uri".to_string(),
            ));
        }
        let mut query = vec![("node_uri".to_string(), node_uri.to_string())];
        if let Some(date) = as_of_date.map(str::trim).filter(|s| !s.is_empty()) {
            query.push(("as_of_date".to_string(), date.to_string()));
        }
        self.do_request("GET", "/article", &query, None, true)
    }

    // 4. GET /as-of
    pub fn get_law_as_of(
        &self,
        doc_uri: &str,
        as_of_date: &str,
        locale: Option<&str>,
    ) -> Result<JsonValue> {
        if doc_uri.trim().is_empty() || as_of_date.trim().is_empty() {
            return Err(DosLawError::Validation(
                "get_law_as_of requires non-empty doc_uri and as_of_date".to_string(),
            ));
        }
        let mut query = vec![
            ("doc_uri".to_string(), doc_uri.to_string()),
            ("as_of_date".to_string(), as_of_date.to_string()),
        ];
        if let Some(loc) = locale.map(str::trim).filter(|s| !s.is_empty()) {
            if !LEGAL_LOCALES.contains(&loc) {
                return Err(DosLawError::Validation(format!(
                    "invalid locale {loc:?} (must be vi or en)"
                )));
            }
            query.push(("locale".to_string(), loc.to_string()));
        }
        self.do_request("GET", "/as-of", &query, None, true)
    }

    // 5. POST /effectiveness
    pub fn check_effectiveness(&self, params: &JsonValue) -> Result<JsonValue> {
        let map = require_object(params, "check_effectiveness")?;
        require_non_empty_str(map, "doc_uri_or_node_uri", "check_effectiveness")?;
        require_non_empty_str(map, "as_of_date", "check_effectiveness")?;
        self.do_request("POST", "/effectiveness", &[], Some(params), true)
    }

    // 6. POST /compare
    pub fn compare_versions(&self, params: &JsonValue) -> Result<JsonValue> {
        let map = require_object(params, "compare_versions")?;
        require_non_empty_str(map, "node_uri", "compare_versions")?;
        require_non_empty_str(map, "date_a", "compare_versions")?;
        require_non_empty_str(map, "date_b", "compare_versions")?;
        self.do_request("POST", "/compare", &[], Some(params), true)
    }

    // 7. POST /related
    pub fn get_related_laws(&self, params: &JsonValue) -> Result<JsonValue> {
        let map = require_object(params, "get_related_laws")?;
        require_non_empty_str(map, "doc_uri", "get_related_laws")?;
        self.do_request("POST", "/related", &[], Some(params), true)
    }

    // 8. POST /recent-changes
    pub fn get_recent_changes(&self, params: &JsonValue) -> Result<JsonValue> {
        let map = require_object(params, "get_recent_changes")?;
        require_non_empty_str(map, "since_date", "get_recent_changes")?;
        self.do_request("POST", "/recent-changes", &[], Some(params), true)
    }

    // 9. POST /wiki/topics
    pub fn get_wiki_topic(&self, params: &JsonValue) -> Result<JsonValue> {
        let map = require_object(params, "get_wiki_topic")?;
        require_non_empty_str(map, "slug_or_query", "get_wiki_topic")?;
        self.do_request("POST", "/wiki/topics", &[], Some(params), true)
    }

    // 10. GET /wiki/topics/{slug}
    pub fn get_wiki_topic_by_slug(
        &self,
        slug: &str,
        include_stale: Option<bool>,
    ) -> Result<JsonValue> {
        let clean = slug.trim();
        if clean.is_empty() {
            return Err(DosLawError::Validation(
                "get_wiki_topic_by_slug requires a non-empty slug".to_string(),
            ));
        }
        let mut query = Vec::new();
        if let Some(stale) = include_stale {
            query.push((
                "include_stale".to_string(),
                if stale { "true" } else { "false" }.to_string(),
            ));
        }
        let path = format!("/wiki/topics/{}", percent_encode(clean));
        self.do_request("GET", &path, &query, None, true)
    }

    // 11. POST /citations/verify
    pub fn verify_citation(&self, params: &JsonValue) -> Result<JsonValue> {
        let map = require_object(params, "verify_citation")?;
        require_non_empty_str(map, "claim_text", "verify_citation")?;
        require_non_empty_str(map, "cited_doc_number", "verify_citation")?;
        self.do_request("POST", "/citations/verify", &[], Some(params), true)
    }

    // 12. POST /compliance/obligations
    pub fn check_obligations(&self, params: &JsonValue) -> Result<JsonValue> {
        let map = require_object(params, "check_obligations")?;
        let has_profile = map.get("entity_profile").is_some_and(|v| !v.is_null());
        let has_profile_id = optional_trimmed_str(map, "entity_profile_id").is_some();
        if !has_profile && !has_profile_id {
            return Err(DosLawError::Validation(
                "check_obligations requires entity_profile or entity_profile_id".to_string(),
            ));
        }
        require_non_empty_str(map, "period_ym", "check_obligations")?;
        self.do_request("POST", "/compliance/obligations", &[], Some(params), true)
    }

    // 13. POST /compliance/impact
    pub fn assess_regulatory_impact(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_assess_regulatory_impact_payload(params)?;
        self.do_request("POST", "/compliance/impact", &[], Some(&payload), true)
    }

    // 14. POST /watch/subscriptions (non-retryable)
    pub fn subscribe_changes(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_subscribe_changes_payload(params)?;
        self.do_request("POST", "/watch/subscriptions", &[], Some(&payload), false)
    }

    // 15. GET /watch/subscriptions
    pub fn list_watch_subscriptions(&self) -> Result<JsonValue> {
        self.do_request("GET", "/watch/subscriptions", &[], None, true)
    }

    // 16. DELETE /watch/subscriptions/{id}
    pub fn delete_watch_subscription(&self, subscription_id: &str) -> Result<JsonValue> {
        let clean = subscription_id.trim();
        if clean.is_empty() {
            return Err(DosLawError::Validation(
                "delete_watch_subscription requires a non-empty subscription_id".to_string(),
            ));
        }
        let path = format!("/watch/subscriptions/{}", percent_encode(clean));
        self.do_request("DELETE", &path, &[], None, true)
    }

    // 17. POST /feedback (non-retryable)
    pub fn submit_feedback(&self, params: &JsonValue) -> Result<JsonValue> {
        let map = require_object(params, "submit_feedback")?;
        require_non_empty_str(map, "category", "submit_feedback")?;
        require_non_empty_str(map, "summary", "submit_feedback")?;
        self.do_request("POST", "/feedback", &[], Some(params), false)
    }

    // 18. GET /annotations
    pub fn list_annotations(&self) -> Result<JsonValue> {
        self.do_request("GET", "/annotations", &[], None, true)
    }

    // 19. POST /annotations (non-retryable)
    pub fn create_annotation(&self, params: &JsonValue) -> Result<JsonValue> {
        let map = require_object(params, "create_annotation")?;
        require_non_empty_str(map, "kind", "create_annotation")?;
        require_non_empty_str(map, "node_uri", "create_annotation")?;
        require_non_empty_str(map, "title", "create_annotation")?;
        self.do_request("POST", "/annotations", &[], Some(params), false)
    }

    // 20. DELETE /annotations/{id}
    pub fn delete_annotation(&self, annotation_id: &str) -> Result<JsonValue> {
        let clean = annotation_id.trim();
        if clean.is_empty() {
            return Err(DosLawError::Validation(
                "delete_annotation requires a non-empty annotation_id".to_string(),
            ));
        }
        let path = format!("/annotations/{}", percent_encode(clean));
        self.do_request("DELETE", &path, &[], None, true)
    }

    // 21. GET /entitlements
    pub fn get_entitlements(&self) -> Result<JsonValue> {
        self.do_request("GET", "/entitlements", &[], None, true)
    }

    // 22. POST /risk/lookup (strictly POST JSON body, never query string)
    pub fn check_business_risk(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_check_business_risk_payload(params)?;
        self.do_request("POST", "/risk/lookup", &[], Some(&payload), true)
    }

    // 23. POST /risk/invoice-check
    pub fn check_invoice_vendor_risk(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_check_invoice_vendor_risk_payload(params)?;
        self.do_request("POST", "/risk/invoice-check", &[], Some(&payload), true)
    }

    // 24. GET /risk/watchlist
    pub fn list_mst_watchlist(&self, limit: Option<i64>, offset: Option<i64>) -> Result<JsonValue> {
        let mut query = Vec::new();
        if let Some(l) = limit {
            if !(0..=MAX_WATCHLIST_LIMIT).contains(&l) {
                return Err(DosLawError::Validation(format!(
                    "list_mst_watchlist limit must be between 0 and {MAX_WATCHLIST_LIMIT}"
                )));
            }
            if l > 0 {
                query.push(("limit".to_string(), l.to_string()));
            }
        }
        if let Some(o) = offset {
            if !(0..=MAX_WATCHLIST_OFFSET).contains(&o) {
                return Err(DosLawError::Validation(format!(
                    "list_mst_watchlist offset must be between 0 and {MAX_WATCHLIST_OFFSET}"
                )));
            }
            if o > 0 {
                query.push(("offset".to_string(), o.to_string()));
            }
        }
        self.do_request("GET", "/risk/watchlist", &query, None, true)
    }

    // 25. POST /risk/watchlist (non-retryable)
    pub fn add_mst_watchlist(&self, params: &JsonValue) -> Result<JsonValue> {
        let map = require_object(params, "add_mst_watchlist")?;
        reject_tenant_org_id(map, "add_mst_watchlist")?;
        let items = map
            .get("items")
            .and_then(JsonValue::as_array)
            .ok_or_else(|| {
                DosLawError::Validation("add_mst_watchlist requires at least 1 item".to_string())
            })?;
        if items.is_empty() {
            return Err(DosLawError::Validation(
                "add_mst_watchlist requires at least 1 item".to_string(),
            ));
        }
        if items.len() > MAX_WATCHLIST_ITEMS {
            return Err(DosLawError::Validation(format!(
                "add_mst_watchlist accepts at most {MAX_WATCHLIST_ITEMS} items per request"
            )));
        }

        let mut out = BTreeMap::new();
        if let Some(sub_id) = optional_trimmed_str(map, "subscription_id") {
            if !is_valid_uuid(&sub_id) {
                return Err(DosLawError::Validation(format!(
                    "add_mst_watchlist subscription_id must be a valid UUID, got {sub_id:?}"
                )));
            }
            out.insert("subscription_id".to_string(), JsonValue::String(sub_id));
        }

        let mut clean_items = Vec::with_capacity(items.len());
        for (i, item) in items.iter().enumerate() {
            let item_map = item.as_object().ok_or_else(|| {
                DosLawError::Validation(format!("add_mst_watchlist items[{i}] must be an object"))
            })?;
            let raw_tc = item_map
                .get("tax_code")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            let tc = normalize_tax_code(raw_tc)?;
            let mut clean_item = BTreeMap::new();
            clean_item.insert("tax_code".to_string(), JsonValue::String(tc));
            if let Some(label_val) = item_map.get("label").filter(|v| !v.is_null()) {
                let label = label_val.as_str().map(str::trim).ok_or_else(|| {
                    DosLawError::Validation(format!(
                        "add_mst_watchlist items[{i}].label must be a string"
                    ))
                })?;
                if label.is_empty() || label.chars().count() > MAX_WATCHLIST_LABEL_CHARS {
                    return Err(DosLawError::Validation(format!(
                        "add_mst_watchlist items[{i}].label must be 1..={MAX_WATCHLIST_LABEL_CHARS} characters"
                    )));
                }
                clean_item.insert("label".to_string(), JsonValue::String(label.to_string()));
            }
            clean_items.push(JsonValue::Object(clean_item));
        }
        out.insert("items".to_string(), JsonValue::Array(clean_items));
        let payload = JsonValue::Object(out);

        self.do_request("POST", "/risk/watchlist", &[], Some(&payload), false)
    }

    // 26. DELETE /risk/watchlist/{id}
    pub fn delete_mst_watchlist_item(&self, item_id: &str) -> Result<JsonValue> {
        let clean = item_id.trim();
        if !is_valid_uuid(clean) {
            return Err(DosLawError::Validation(format!(
                "delete_mst_watchlist_item requires a valid UUID item_id, got {item_id:?}"
            )));
        }
        let path = format!("/risk/watchlist/{}", percent_encode(clean));
        self.do_request("DELETE", &path, &[], None, true)
    }

    // 27. POST /risk/corrections (non-retryable)
    pub fn create_business_risk_correction(&self, params: &JsonValue) -> Result<JsonValue> {
        let map = require_object(params, "create_business_risk_correction")?;
        reject_tenant_org_id(map, "create_business_risk_correction")?;
        let raw_tc = map
            .get("tax_code")
            .and_then(JsonValue::as_str)
            .unwrap_or("");
        let tc = normalize_tax_code(raw_tc)?;

        let mut out = BTreeMap::new();
        out.insert("tax_code".to_string(), JsonValue::String(tc));

        if let Some(target_id) = optional_trimmed_str(map, "target_record_id") {
            if !is_valid_uuid(&target_id) {
                return Err(DosLawError::Validation(format!(
                    "create_business_risk_correction target_record_id must be a valid UUID, got {target_id:?}"
                )));
            }
            out.insert("target_record_id".to_string(), JsonValue::String(target_id));
        }

        if let Some(notice_val) = map
            .get("reinstatement_notice_number")
            .filter(|v| !v.is_null())
        {
            let notice = notice_val.as_str().map(str::trim).ok_or_else(|| {
                DosLawError::Validation("reinstatement_notice_number must be a string".to_string())
            })?;
            if notice.is_empty() || notice.chars().count() > MAX_REINSTATEMENT_NOTICE_CHARS {
                return Err(DosLawError::Validation(format!(
                    "reinstatement_notice_number must be 1..={MAX_REINSTATEMENT_NOTICE_CHARS} characters"
                )));
            }
            out.insert(
                "reinstatement_notice_number".to_string(),
                JsonValue::String(notice.to_string()),
            );
        }

        let note = map
            .get("evidence_note")
            .and_then(JsonValue::as_str)
            .map(str::trim)
            .unwrap_or("");
        if note.is_empty() || note.chars().count() > MAX_CORRECTION_EVIDENCE_CHARS {
            return Err(DosLawError::Validation(format!(
                "evidence_note must be 1..={MAX_CORRECTION_EVIDENCE_CHARS} characters"
            )));
        }
        out.insert(
            "evidence_note".to_string(),
            JsonValue::String(note.to_string()),
        );
        let payload = JsonValue::Object(out);

        self.do_request("POST", "/risk/corrections", &[], Some(&payload), false)
    }

    // 28. GET /case-law
    pub fn search_case_law_precedents(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_search_case_law_payload(params)?;
        let mut query = Vec::new();
        if let Some(map) = payload.as_object() {
            for key in ["q", "domain", "status", "year", "doc_uri", "page", "limit"] {
                if let Some(val) = map.get(key) {
                    if let Some(s) = val.as_str() {
                        query.push((key.to_string(), s.to_string()));
                    } else if let Some(n) = val.as_i64() {
                        query.push((key.to_string(), n.to_string()));
                    }
                }
            }
        }
        self.do_request("GET", "/case-law", &query, None, true)
    }

    // 29. GET /case-law/{slug}
    pub fn get_case_law_precedent(&self, slug: &str) -> Result<JsonValue> {
        let clean = slug.trim();
        if !is_valid_case_law_slug(clean) {
            return Err(DosLawError::Validation(format!(
                "get_case_law_precedent requires a valid case-law slug, got {slug:?}"
            )));
        }
        let path = format!("/case-law/{}", percent_encode(clean));
        self.do_request("GET", &path, &[], None, true)
    }

    // 30. GET /templates
    pub fn list_templates(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_list_templates_payload(params)?;
        let mut query = Vec::new();
        if let Some(map) = payload.as_object() {
            for key in [
                "q",
                "domain",
                "source_type",
                "status",
                "as_of_date",
                "page",
                "limit",
            ] {
                if let Some(val) = map.get(key) {
                    if let Some(s) = val.as_str() {
                        query.push((key.to_string(), s.to_string()));
                    } else if let Some(n) = val.as_i64() {
                        query.push((key.to_string(), n.to_string()));
                    }
                }
            }
        }
        self.do_request("GET", "/templates", &query, None, true)
    }

    // 31. GET /templates/{id}
    pub fn get_template_by_id(&self, id: &str, as_of_date: Option<&str>) -> Result<JsonValue> {
        let clean = id.trim();
        if !is_valid_template_id(clean) {
            return Err(DosLawError::Validation(format!(
                "get_template_by_id requires a valid template id, got {id:?}"
            )));
        }
        let mut query = Vec::new();
        if let Some(raw_date) = as_of_date {
            let date = validate_iso_date(raw_date, "as_of_date")?;
            query.push(("as_of_date".to_string(), date));
        }
        let path = format!("/templates/{}", percent_encode(clean));
        self.do_request("GET", &path, &query, None, true)
    }

    /// Convenience alias for [`Self::get_template_by_id`].
    pub fn get_template(&self, id: &str, as_of_date: Option<&str>) -> Result<JsonValue> {
        self.get_template_by_id(id, as_of_date)
    }

    // 32. GET /templates/{id}/docx
    /// Downloads the binary `.docx` export of a curated contract template (`DOS/DOS.AI#11357`).
    ///
    /// Strictly requires a valid `curated:<slug>` template identifier and preserves raw binary
    /// bytes without UTF-8 conversion.
    pub fn download_template_docx(&self, id: &str) -> Result<TemplateDocxDownload> {
        let clean = id.trim();
        if !is_valid_curated_template_id(clean) {
            return Err(DosLawError::Validation(format!(
                "download_template_docx requires a valid curated template id (curated:<slug>), got {id:?}"
            )));
        }
        let path = format!("/templates/{}/docx", percent_encode(clean));
        let url = format!("{}{}", self.base_url, path);
        let headers = vec![
            (
                "Authorization".to_string(),
                format!("Bearer {}", self.api_key),
            ),
            (
                "Accept".to_string(),
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/octet-stream, application/json".to_string(),
            ),
            ("User-Agent".to_string(), self.user_agent.clone()),
        ];

        let mut attempt: u32 = 0;
        loop {
            let req = HttpRequest {
                method: "GET".to_string(),
                url: url.clone(),
                headers: headers.clone(),
                body: None,
                timeout: self.timeout,
            };
            let resp = self.transport.send(&req)?;

            if (200..300).contains(&resp.status_code) {
                let content_type = resp
                    .header("Content-Type")
                    .map(|s| s.trim().to_string())
                    .unwrap_or_default();
                let content_disposition = resp
                    .header("Content-Disposition")
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
                let filename = content_disposition
                    .as_deref()
                    .and_then(parse_content_disposition_filename);
                let request_id = resp
                    .header("X-Request-Id")
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
                return Ok(TemplateDocxDownload {
                    data: resp.body,
                    content_type,
                    content_disposition,
                    filename,
                    request_id,
                });
            }

            let retry_after_secs = parse_retry_after_secs(resp.header("Retry-After"));
            if matches!(resp.status_code, 429 | 503) && attempt < self.max_retries {
                if let Some(delay) = compute_retry_delay(
                    attempt,
                    retry_after_secs,
                    self.retry_base_delay,
                    self.retry_max_delay,
                ) {
                    if !delay.is_zero() {
                        thread::sleep(delay);
                    }
                    attempt += 1;
                    continue;
                }
            }

            return Err(DosLawError::Api(Box::new(build_api_error(
                &resp,
                &path,
                retry_after_secs,
            ))));
        }
    }

    // 33. GET /hs-codes
    /// Searches Vietnam HS Tariff codes (`GET /v1/law/hs-codes`, `DOS/DOS.AI#11576`).
    pub fn search_hs_codes(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_search_hs_codes_payload(params)?;
        let mut query = Vec::new();
        if let Some(map) = payload.as_object() {
            for key in ["q", "chapter", "level", "regime", "as_of", "page", "limit"] {
                if let Some(val) = map.get(key) {
                    if let Some(s) = val.as_str() {
                        query.push((key.to_string(), s.to_string()));
                    } else if let Some(n) = val.as_i64() {
                        query.push((key.to_string(), n.to_string()));
                    }
                }
            }
        }
        self.do_request("GET", "/hs-codes", &query, None, true)
    }

    // 34. GET /hs-codes/{code}
    /// Retrieves full HS code details and tariff schedule (`GET /v1/law/hs-codes/{code}`, `DOS/DOS.AI#11576`).
    pub fn get_hs_code_detail(
        &self,
        code: &str,
        options: Option<&HsCodeDetailOptions>,
    ) -> Result<JsonValue> {
        let normalized = normalize_hs_code_input(code)?;
        let mut query = Vec::new();
        if let Some(opts) = options {
            if let Some(ref raw_regime) = opts.regime {
                let regime = validate_hs_regime(raw_regime)?;
                query.push(("regime".to_string(), regime));
            }
            if let Some(ref raw_as_of) = opts.as_of {
                let as_of = validate_iso_date(raw_as_of, "as_of")?;
                query.push(("as_of".to_string(), as_of));
            }
        }
        let path = format!("/hs-codes/{normalized}");
        self.do_request("GET", &path, &query, None, true)
    }

    // 35. POST /hs-codes/calculate
    /// Calculates import/export customs duties, SCT, and VAT (`POST /v1/law/hs-codes/calculate`, `DOS/DOS.AI#11576`).
    pub fn calculate_hs_tariff(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_calculate_hs_tariff_payload(params)?;
        self.do_request("POST", "/hs-codes/calculate", &[], Some(&payload), true)
    }

    // 36. GET /procedures
    /// Searches official DVCQG Administrative Procedures (TTHC) (`GET /v1/law/procedures`, `DOS/DOS.AI#11643`).
    pub fn search_procedures(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_search_procedures_payload(params)?;
        let mut query = Vec::new();
        if let Some(map) = payload.as_object() {
            for key in [
                "q",
                "level",
                "agency_code",
                "category",
                "full_process",
                "page",
                "page_size",
            ] {
                if let Some(val) = map.get(key) {
                    if let Some(s) = val.as_str() {
                        query.push((key.to_string(), s.to_string()));
                    } else if let Some(b) = val.as_bool() {
                        query.push((
                            key.to_string(),
                            if b { "true" } else { "false" }.to_string(),
                        ));
                    } else if let Some(n) = val.as_i64() {
                        query.push((key.to_string(), n.to_string()));
                    }
                }
            }
        }
        self.do_request("GET", "/procedures", &query, None, true)
    }

    // 37. GET /procedures/{code_or_slug}
    /// Retrieves full Administrative Procedure (TTHC) details with point-in-time Legal-Basis Drift
    /// Alerts (`GET /v1/law/procedures/{code_or_slug}`, `DOS/DOS.AI#11643`).
    pub fn get_procedure(&self, code_or_slug: &str, as_of_date: Option<&str>) -> Result<JsonValue> {
        if !is_valid_procedure_code_or_slug(code_or_slug) {
            return Err(DosLawError::Validation(format!(
                "get_procedure requires a valid procedure code or slug, got {code_or_slug:?}"
            )));
        }
        let clean = code_or_slug.trim();
        let mut query = Vec::new();
        if let Some(raw_date) = as_of_date {
            let date = validate_iso_date(raw_date, "as_of_date")?;
            query.push(("as_of_date".to_string(), date));
        }
        let path = format!("/procedures/{}", percent_encode(clean));
        self.do_request("GET", &path, &query, None, true)
    }

    /// Calls `GET /openapi.json` to fetch the live OpenAPI 3.1 specification.
    pub fn get_openapi_spec(&self) -> Result<JsonValue> {
        self.do_request("GET", "/openapi.json", &[], None, true)
    }
}

pub(crate) fn parse_retry_after_secs(header: Option<&str>) -> Option<u64> {
    header.and_then(|s| s.trim().parse::<u64>().ok())
}

pub(crate) fn compute_retry_delay(
    attempt: u32,
    retry_after_secs: Option<u64>,
    base_delay: Duration,
    max_delay: Duration,
) -> Option<Duration> {
    if let Some(secs) = retry_after_secs {
        let d = Duration::from_secs(secs);
        if d > max_delay {
            return None;
        }
        return Some(d);
    }
    let mut delay = base_delay;
    for _ in 0..attempt {
        delay = delay.saturating_mul(2).min(max_delay);
    }
    Some(delay.min(max_delay))
}

fn require_object<'a>(
    value: &'a JsonValue,
    op_name: &str,
) -> Result<&'a BTreeMap<String, JsonValue>> {
    value
        .as_object()
        .ok_or_else(|| DosLawError::Validation(format!("{op_name} requires a JSON object payload")))
}

fn reject_tenant_org_id(map: &BTreeMap<String, JsonValue>, op_name: &str) -> Result<()> {
    if map.contains_key("tenant_org_id") {
        return Err(DosLawError::Validation(format!(
            "{op_name} must not include tenant_org_id (strictly server-bound)"
        )));
    }
    Ok(())
}

fn require_non_empty_str(
    map: &BTreeMap<String, JsonValue>,
    field: &str,
    op_name: &str,
) -> Result<String> {
    let val = map
        .get(field)
        .and_then(JsonValue::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            DosLawError::Validation(format!("{op_name} requires a non-empty {field}"))
        })?;
    Ok(val.to_string())
}

fn optional_trimmed_str(map: &BTreeMap<String, JsonValue>, field: &str) -> Option<String> {
    map.get(field)
        .and_then(JsonValue::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

fn optional_i64(map: &BTreeMap<String, JsonValue>, field: &str) -> Result<Option<i64>> {
    match map.get(field) {
        None | Some(JsonValue::Null) => Ok(None),
        Some(v) => v
            .as_i64()
            .map(Some)
            .ok_or_else(|| DosLawError::Validation(format!("{field} must be an integer"))),
    }
}

fn validate_jurisdiction_filter(scope: Option<&str>, province: Option<&str>) -> Result<()> {
    if let Some(s) = scope {
        if !JURISDICTION_SCOPES.contains(&s) {
            return Err(DosLawError::Validation(format!(
                "invalid jurisdiction scope {s:?} (must be central, provincial, or all)"
            )));
        }
        if s == "central" && province.is_some() {
            return Err(DosLawError::Validation(
                "invalid jurisdiction filter: scope \"central\" cannot be combined with a province filter".to_string(),
            ));
        }
    }
    Ok(())
}

fn validate_advanced_filters(
    doc_type: Option<&str>,
    status: Option<&str>,
    issuer: Option<&str>,
    year: Option<i64>,
    search_in: Option<&str>,
) -> Result<()> {
    if let Some(dt) = doc_type {
        if !CATALOG_DOC_TYPE_INPUTS.contains(&dt) {
            return Err(DosLawError::Validation(format!("invalid doc_type {dt:?}")));
        }
    }
    if let Some(st) = status {
        if !EFFECTIVENESS_STATUSES.contains(&st) {
            return Err(DosLawError::Validation(format!("invalid status {st:?}")));
        }
    }
    if let Some(iss) = issuer {
        if iss.chars().count() > MAX_ISSUER_CHARS {
            return Err(DosLawError::Validation(format!(
                "issuer must be at most {MAX_ISSUER_CHARS} characters"
            )));
        }
    }
    if let Some(y) = year.filter(|&y| y != 0) {
        if !(MIN_LEGAL_YEAR..=MAX_LEGAL_YEAR).contains(&y) {
            return Err(DosLawError::Validation(format!(
                "year must be between {MIN_LEGAL_YEAR} and {MAX_LEGAL_YEAR}"
            )));
        }
    }
    if let Some(si) = search_in {
        if !SEARCH_IN_SCOPES.contains(&si) {
            return Err(DosLawError::Validation(format!(
                "invalid search_in {si:?} (must be all, number, title, or content)"
            )));
        }
    }
    Ok(())
}

pub(crate) fn validate_iso_date(raw: &str, field_name: &str) -> Result<String> {
    let trimmed = raw.trim();
    let b = trimmed.as_bytes();
    if b.len() != 10
        || b[4] != b'-'
        || b[7] != b'-'
        || !b[0..4].iter().all(|c| c.is_ascii_digit())
        || !b[5..7].iter().all(|c| c.is_ascii_digit())
        || !b[8..10].iter().all(|c| c.is_ascii_digit())
    {
        return Err(DosLawError::Validation(format!(
            "{field_name} must be a valid YYYY-MM-DD date, got {raw:?}"
        )));
    }
    let year: u32 = trimmed[0..4].parse().unwrap_or(0);
    let month: u32 = trimmed[5..7].parse().unwrap_or(0);
    let day: u32 = trimmed[8..10].parse().unwrap_or(0);
    let is_leap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0);
    let max_day = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap => 29,
        2 => 28,
        _ => {
            return Err(DosLawError::Validation(format!(
                "{field_name} is not a valid calendar date: {raw:?}"
            )));
        }
    };
    if day == 0 || day > max_day {
        return Err(DosLawError::Validation(format!(
            "{field_name} is not a valid calendar date: {raw:?}"
        )));
    }
    Ok(trimmed.to_string())
}

pub(crate) fn build_search_laws_payload(params: &JsonValue) -> Result<JsonValue> {
    let map = require_object(params, "search_laws")?;
    let query = map
        .get("query")
        .and_then(JsonValue::as_str)
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| {
            DosLawError::Validation("search_laws requires a non-empty query".to_string())
        })?;

    let scope = optional_trimmed_str(map, "scope");
    let province = optional_trimmed_str(map, "province");
    validate_jurisdiction_filter(scope.as_deref(), province.as_deref())?;

    let doc_type = optional_trimmed_str(map, "doc_type");
    let status = optional_trimmed_str(map, "status");
    let issuer = optional_trimmed_str(map, "issuer");
    let year = optional_i64(map, "year")?;
    let search_in = optional_trimmed_str(map, "search_in");
    validate_advanced_filters(
        doc_type.as_deref(),
        status.as_deref(),
        issuer.as_deref(),
        year,
        search_in.as_deref(),
    )?;

    let limit = optional_i64(map, "limit")?;
    if let Some(l) = limit {
        if l < 0 {
            return Err(DosLawError::Validation(
                "limit must be non-negative".to_string(),
            ));
        }
    }

    let mut out = BTreeMap::new();
    out.insert("query".to_string(), JsonValue::String(query.to_string()));
    if let Some(domains) = map.get("domains").filter(|v| !v.is_null()) {
        out.insert("domains".to_string(), domains.clone());
    }
    if let Some(v) = optional_trimmed_str(map, "as_of_date") {
        out.insert("as_of_date".to_string(), JsonValue::String(v));
    }
    if let Some(v) = optional_trimmed_str(map, "min_tier") {
        out.insert("min_tier".to_string(), JsonValue::String(v));
    }
    if let Some(v) = limit.filter(|&l| l > 0) {
        out.insert("limit".to_string(), JsonValue::from(v));
    }
    if let Some(v) = scope {
        out.insert("scope".to_string(), JsonValue::String(v));
    }
    if let Some(v) = province {
        out.insert("province".to_string(), JsonValue::String(v));
    }
    if let Some(v) = doc_type {
        out.insert("doc_type".to_string(), JsonValue::String(v));
    }
    if let Some(v) = status {
        out.insert("status".to_string(), JsonValue::String(v));
    }
    if let Some(v) = issuer {
        out.insert("issuer".to_string(), JsonValue::String(v));
    }
    if let Some(v) = year.filter(|&y| y != 0) {
        out.insert("year".to_string(), JsonValue::from(v));
    }
    if let Some(v) = search_in {
        out.insert("search_in".to_string(), JsonValue::String(v));
    }
    Ok(JsonValue::Object(out))
}

pub(crate) fn build_subscribe_changes_payload(params: &JsonValue) -> Result<JsonValue> {
    let map = require_object(params, "subscribe_changes")?;
    reject_tenant_org_id(map, "subscribe_changes")?;

    let scope = optional_trimmed_str(map, "subscription_scope");
    if let Some(s) = scope.as_deref() {
        if !WATCH_SUBSCRIPTION_SCOPES.contains(&s) {
            return Err(DosLawError::Validation(format!(
                "invalid subscription_scope {s:?} (must be legal, business_risk_mst, or both)"
            )));
        }
    }

    let delivery_mode = optional_trimmed_str(map, "delivery_mode");
    if let Some(m) = delivery_mode.as_deref() {
        if !WATCH_DELIVERY_MODES.contains(&m) {
            return Err(DosLawError::Validation(format!(
                "invalid delivery_mode {m:?} (must be in_app_only or webhook)"
            )));
        }
    }

    let domains_len = map
        .get("domains")
        .and_then(JsonValue::as_array)
        .map_or(0, |a| a.len());
    let doc_uris_len = map
        .get("doc_uris")
        .and_then(JsonValue::as_array)
        .map_or(0, |a| a.len());

    if scope.as_deref() != Some("business_risk_mst") && domains_len == 0 && doc_uris_len == 0 {
        return Err(DosLawError::Validation(
            "subscribe_changes requires at least one domain or doc_uri (unless subscription_scope is business_risk_mst)".to_string(),
        ));
    }

    let clean_webhook_url = match map.get("webhook_url") {
        None | Some(JsonValue::Null) => None,
        Some(v) => {
            let raw = v.as_str().ok_or_else(|| {
                DosLawError::Validation("webhook_url must be a string or null".to_string())
            })?;
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return Err(DosLawError::Validation(
                    "webhook_url must not be blank when provided".to_string(),
                ));
            }
            let parsed = parse_url(trimmed)?;
            if parsed.scheme != "https" {
                return Err(DosLawError::Validation(format!(
                    "webhook_url must use https:// (got {trimmed:?})"
                )));
            }
            Some(trimmed.to_string())
        }
    };

    if delivery_mode.as_deref() == Some("webhook") && clean_webhook_url.is_none() {
        return Err(DosLawError::Validation(
            "webhook_url is required when delivery_mode is webhook".to_string(),
        ));
    }
    if delivery_mode.as_deref() == Some("in_app_only") && clean_webhook_url.is_some() {
        return Err(DosLawError::Validation(
            "webhook_url must be omitted or null when delivery_mode is in_app_only".to_string(),
        ));
    }

    let mut out = BTreeMap::new();
    if let Some(d) = map.get("domains").filter(|v| !v.is_null()) {
        out.insert("domains".to_string(), d.clone());
    }
    if let Some(u) = map.get("doc_uris").filter(|v| !v.is_null()) {
        out.insert("doc_uris".to_string(), u.clone());
    }
    if let Some(v) = optional_trimmed_str(map, "entity_profile_id") {
        out.insert("entity_profile_id".to_string(), JsonValue::String(v));
    }
    if let Some(url) = clean_webhook_url {
        out.insert("webhook_url".to_string(), JsonValue::String(url));
    }
    if let Some(s) = scope {
        out.insert("subscription_scope".to_string(), JsonValue::String(s));
    }
    if let Some(m) = delivery_mode {
        out.insert("delivery_mode".to_string(), JsonValue::String(m));
    }
    Ok(JsonValue::Object(out))
}

pub(crate) fn build_check_business_risk_payload(params: &JsonValue) -> Result<JsonValue> {
    let map = require_object(params, "check_business_risk")?;
    reject_tenant_org_id(map, "check_business_risk")?;
    let raw_tc = map
        .get("tax_code")
        .and_then(JsonValue::as_str)
        .unwrap_or("");
    let tc = normalize_tax_code(raw_tc)?;

    let mut out = BTreeMap::new();
    out.insert("tax_code".to_string(), JsonValue::String(tc));
    for flag in [
        "include_industries",
        "include_fuzzy_matches",
        "force_refresh",
    ] {
        if let Some(b) = map.get(flag).and_then(JsonValue::as_bool) {
            if b {
                out.insert(flag.to_string(), JsonValue::Bool(true));
            }
        }
    }
    Ok(JsonValue::Object(out))
}

pub(crate) fn build_check_invoice_vendor_risk_payload(params: &JsonValue) -> Result<JsonValue> {
    let map = require_object(params, "check_invoice_vendor_risk")?;
    reject_tenant_org_id(map, "check_invoice_vendor_risk")?;
    let raw_tc = map
        .get("tax_code")
        .and_then(JsonValue::as_str)
        .unwrap_or("");
    let tc = normalize_tax_code(raw_tc)?;
    let raw_date = map
        .get("invoice_date")
        .and_then(JsonValue::as_str)
        .unwrap_or("");
    let invoice_date = validate_iso_date(raw_date, "invoice_date")?;

    let mut out = BTreeMap::new();
    out.insert("tax_code".to_string(), JsonValue::String(tc));
    out.insert("invoice_date".to_string(), JsonValue::String(invoice_date));

    for amount_field in ["invoice_amount_vnd", "same_day_total_vnd"] {
        if let Some(val) = map.get(amount_field).filter(|v| !v.is_null()) {
            let n = val.as_f64().ok_or_else(|| {
                DosLawError::Validation(format!("{amount_field} must be a number"))
            })?;
            if !n.is_finite() || n < 0.0 {
                return Err(DosLawError::Validation(format!(
                    "{amount_field} must be a finite non-negative number"
                )));
            }
            out.insert(amount_field.to_string(), JsonValue::Number(n));
        }
    }

    if let Some(inv_type) = optional_trimmed_str(map, "invoice_type") {
        if !INVOICE_TYPES.contains(&inv_type.as_str()) {
            return Err(DosLawError::Validation(format!(
                "invalid invoice_type {inv_type:?} (must be vat_einvoice, sales_einvoice, or pos_cash_register)"
            )));
        }
        out.insert("invoice_type".to_string(), JsonValue::String(inv_type));
    }

    Ok(JsonValue::Object(out))
}

pub(crate) fn build_assess_regulatory_impact_payload(params: &JsonValue) -> Result<JsonValue> {
    let map = require_object(params, "assess_regulatory_impact")?;
    reject_tenant_org_id(map, "assess_regulatory_impact")?;

    let node_uri = optional_trimmed_str(map, "node_uri");
    let doc_uri = optional_trimmed_str(map, "doc_uri");
    if node_uri.is_none() && doc_uri.is_none() {
        return Err(DosLawError::Validation(
            "assess_regulatory_impact requires either node_uri or doc_uri".to_string(),
        ));
    }
    if let Some(ref u) = node_uri {
        let len = u.chars().count();
        if !(MIN_LEGAL_URI_CHARS..=MAX_LEGAL_URI_CHARS).contains(&len) {
            return Err(DosLawError::Validation(format!(
                "node_uri must be between {MIN_LEGAL_URI_CHARS} and {MAX_LEGAL_URI_CHARS} characters"
            )));
        }
    }
    if let Some(ref u) = doc_uri {
        let len = u.chars().count();
        if !(MIN_LEGAL_URI_CHARS..=MAX_LEGAL_URI_CHARS).contains(&len) {
            return Err(DosLawError::Validation(format!(
                "doc_uri must be between {MIN_LEGAL_URI_CHARS} and {MAX_LEGAL_URI_CHARS} characters"
            )));
        }
    }

    let date_a = validate_iso_date(
        map.get("date_a").and_then(JsonValue::as_str).unwrap_or(""),
        "date_a",
    )?;
    let date_b = validate_iso_date(
        map.get("date_b").and_then(JsonValue::as_str).unwrap_or(""),
        "date_b",
    )?;
    if date_a > date_b {
        return Err(DosLawError::Validation(format!(
            "date_a ({date_a}) must be less than or equal to date_b ({date_b})"
        )));
    }

    let entity_profile = map.get("entity_profile").filter(|v| !v.is_null());
    let entity_profile_id = optional_trimmed_str(map, "entity_profile_id");
    let project_id = optional_trimmed_str(map, "project_id");
    if entity_profile.is_none() && entity_profile_id.is_none() && project_id.is_none() {
        return Err(DosLawError::Validation(
            "assess_regulatory_impact requires entity_profile, entity_profile_id, or project_id"
                .to_string(),
        ));
    }
    if let Some(ref id) = entity_profile_id {
        if !is_valid_uuid(id) {
            return Err(DosLawError::Validation(format!(
                "entity_profile_id must be a valid UUID, got {id:?}"
            )));
        }
    }
    if let Some(ref id) = project_id {
        if !is_valid_uuid(id) {
            return Err(DosLawError::Validation(format!(
                "project_id must be a valid UUID, got {id:?}"
            )));
        }
    }

    let mut out = BTreeMap::new();
    if let Some(u) = node_uri {
        out.insert("node_uri".to_string(), JsonValue::String(u));
    }
    if let Some(u) = doc_uri {
        out.insert("doc_uri".to_string(), JsonValue::String(u));
    }
    out.insert("date_a".to_string(), JsonValue::String(date_a));
    out.insert("date_b".to_string(), JsonValue::String(date_b));

    if let Some(ep) = entity_profile {
        let ep_map = ep.as_object().ok_or_else(|| {
            DosLawError::Validation("entity_profile must be a JSON object".to_string())
        })?;
        let entity_type = optional_trimmed_str(ep_map, "entity_type").ok_or_else(|| {
            DosLawError::Validation("entity_profile.entity_type is required".to_string())
        })?;
        if !ENTITY_TYPES.contains(&entity_type.as_str()) {
            return Err(DosLawError::Validation(format!(
                "invalid entity_type {entity_type:?}"
            )));
        }
        let mut clean_ep = BTreeMap::new();
        clean_ep.insert("entity_type".to_string(), JsonValue::String(entity_type));
        if let Some(ic) = optional_trimmed_str(ep_map, "industry_code") {
            clean_ep.insert("industry_code".to_string(), JsonValue::String(ic));
        }
        if let Some(rev) = ep_map.get("annual_revenue_vnd").filter(|v| !v.is_null()) {
            let n = rev.as_f64().ok_or_else(|| {
                DosLawError::Validation("annual_revenue_vnd must be a number".to_string())
            })?;
            if !n.is_finite() || n < 0.0 {
                return Err(DosLawError::Validation(
                    "annual_revenue_vnd must be a finite non-negative number".to_string(),
                ));
            }
            clean_ep.insert("annual_revenue_vnd".to_string(), JsonValue::Number(n));
        }
        if let Some(emp) = optional_i64(ep_map, "employee_count")? {
            if emp < 0 {
                return Err(DosLawError::Validation(
                    "employee_count must be non-negative".to_string(),
                ));
            }
            clean_ep.insert("employee_count".to_string(), JsonValue::from(emp));
        }
        if let Some(rc) = optional_trimmed_str(ep_map, "region_code") {
            clean_ep.insert("region_code".to_string(), JsonValue::String(rc));
        }
        if let Some(tm) = optional_trimmed_str(ep_map, "tax_method") {
            if !TAX_METHODS.contains(&tm.as_str()) {
                return Err(DosLawError::Validation(format!(
                    "invalid tax_method {tm:?}"
                )));
            }
            clean_ep.insert("tax_method".to_string(), JsonValue::String(tm));
        }
        out.insert("entity_profile".to_string(), JsonValue::Object(clean_ep));
    }

    if let Some(id) = entity_profile_id {
        out.insert("entity_profile_id".to_string(), JsonValue::String(id));
    }
    if let Some(id) = project_id {
        out.insert("project_id".to_string(), JsonValue::String(id));
    }

    if let Some(domains_val) = map.get("domains").filter(|v| !v.is_null()) {
        let domains = domains_val.as_array().ok_or_else(|| {
            DosLawError::Validation("domains must be an array of strings".to_string())
        })?;
        if domains.len() > MAX_IMPACT_DOMAINS {
            return Err(DosLawError::Validation(format!(
                "domains accepts at most {MAX_IMPACT_DOMAINS} items"
            )));
        }
        let mut clean_domains = Vec::with_capacity(domains.len());
        for (i, d) in domains.iter().enumerate() {
            let s = d
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    DosLawError::Validation(format!("domains[{i}] must be a non-empty string"))
                })?;
            clean_domains.push(JsonValue::String(s.to_string()));
        }
        if !clean_domains.is_empty() {
            out.insert("domains".to_string(), JsonValue::Array(clean_domains));
        }
    }

    Ok(JsonValue::Object(out))
}

pub(crate) fn build_search_case_law_payload(params: &JsonValue) -> Result<JsonValue> {
    let map = require_object(params, "search_case_law_precedents")?;
    let mut out = BTreeMap::new();

    if let Some(q_val) = map.get("q").filter(|v| !v.is_null()) {
        let q = q_val
            .as_str()
            .map(str::trim)
            .ok_or_else(|| DosLawError::Validation("q must be a string".to_string()))?;
        let len = q.chars().count();
        if len == 0 || len > MAX_CASE_LAW_QUERY_CHARS {
            return Err(DosLawError::Validation(format!(
                "q must be between 1 and {MAX_CASE_LAW_QUERY_CHARS} characters"
            )));
        }
        out.insert("q".to_string(), JsonValue::String(q.to_string()));
    }

    if let Some(domain_val) = map.get("domain").filter(|v| !v.is_null()) {
        let d = domain_val
            .as_str()
            .map(str::trim)
            .ok_or_else(|| DosLawError::Validation("domain must be a string".to_string()))?;
        if !CASE_LAW_DOMAINS.contains(&d) {
            return Err(DosLawError::Validation(format!(
                "invalid case-law domain {d:?}"
            )));
        }
        out.insert("domain".to_string(), JsonValue::String(d.to_string()));
    }

    if let Some(status_val) = map.get("status").filter(|v| !v.is_null()) {
        let s = status_val
            .as_str()
            .map(str::trim)
            .ok_or_else(|| DosLawError::Validation("status must be a string".to_string()))?;
        if !CASE_LAW_STATUSES.contains(&s) {
            return Err(DosLawError::Validation(format!(
                "invalid case-law status {s:?}"
            )));
        }
        out.insert("status".to_string(), JsonValue::String(s.to_string()));
    }

    if let Some(year) = optional_i64(map, "year")? {
        if !(MIN_CASE_LAW_YEAR..=MAX_CASE_LAW_YEAR).contains(&year) {
            return Err(DosLawError::Validation(format!(
                "year must be between {MIN_CASE_LAW_YEAR} and {MAX_CASE_LAW_YEAR}"
            )));
        }
        out.insert("year".to_string(), JsonValue::from(year));
    }

    if let Some(doc_uri_val) = map.get("doc_uri").filter(|v| !v.is_null()) {
        let u = doc_uri_val
            .as_str()
            .map(str::trim)
            .ok_or_else(|| DosLawError::Validation("doc_uri must be a string".to_string()))?;
        validate_canonical_uri(u)?;
        out.insert("doc_uri".to_string(), JsonValue::String(u.to_string()));
    }

    if let Some(page) = optional_i64(map, "page")? {
        if !(MIN_CASE_LAW_PAGE..=MAX_CASE_LAW_PAGE).contains(&page) {
            return Err(DosLawError::Validation(format!(
                "page must be between {MIN_CASE_LAW_PAGE} and {MAX_CASE_LAW_PAGE}"
            )));
        }
        out.insert("page".to_string(), JsonValue::from(page));
    }

    if let Some(limit) = optional_i64(map, "limit")? {
        if !(MIN_CASE_LAW_LIMIT..=MAX_CASE_LAW_LIMIT).contains(&limit) {
            return Err(DosLawError::Validation(format!(
                "limit must be between {MIN_CASE_LAW_LIMIT} and {MAX_CASE_LAW_LIMIT}"
            )));
        }
        out.insert("limit".to_string(), JsonValue::from(limit));
    }

    Ok(JsonValue::Object(out))
}

pub(crate) fn build_list_templates_payload(params: &JsonValue) -> Result<JsonValue> {
    let map = require_object(params, "list_templates")?;
    reject_tenant_org_id(map, "list_templates")?;
    let mut out = BTreeMap::new();

    if let Some(q_val) = map.get("q").filter(|v| !v.is_null()) {
        let q = q_val
            .as_str()
            .map(str::trim)
            .ok_or_else(|| DosLawError::Validation("q must be a string".to_string()))?;
        let len = q.chars().count();
        if len == 0 || len > MAX_TEMPLATE_QUERY_CHARS {
            return Err(DosLawError::Validation(format!(
                "q must be between 1 and {MAX_TEMPLATE_QUERY_CHARS} characters"
            )));
        }
        out.insert("q".to_string(), JsonValue::String(q.to_string()));
    }

    if let Some(domain_val) = map.get("domain").filter(|v| !v.is_null()) {
        let d = domain_val
            .as_str()
            .map(str::trim)
            .ok_or_else(|| DosLawError::Validation("domain must be a string".to_string()))?;
        let len = d.chars().count();
        if len == 0 || len > MAX_TEMPLATE_DOMAIN_CHARS {
            return Err(DosLawError::Validation(format!(
                "domain must be between 1 and {MAX_TEMPLATE_DOMAIN_CHARS} characters"
            )));
        }
        out.insert("domain".to_string(), JsonValue::String(d.to_string()));
    }

    if let Some(st_val) = map.get("source_type").filter(|v| !v.is_null()) {
        let st = st_val
            .as_str()
            .map(str::trim)
            .ok_or_else(|| DosLawError::Validation("source_type must be a string".to_string()))?;
        if !TEMPLATE_SOURCE_FILTERS.contains(&st) {
            return Err(DosLawError::Validation(format!(
                "invalid template source_type {st:?}"
            )));
        }
        out.insert("source_type".to_string(), JsonValue::String(st.to_string()));
    }

    if let Some(status_val) = map.get("status").filter(|v| !v.is_null()) {
        let s = status_val
            .as_str()
            .map(str::trim)
            .ok_or_else(|| DosLawError::Validation("status must be a string".to_string()))?;
        if !TEMPLATE_STATUS_FILTERS.contains(&s) {
            return Err(DosLawError::Validation(format!(
                "invalid template status {s:?}"
            )));
        }
        out.insert("status".to_string(), JsonValue::String(s.to_string()));
    }

    if let Some(date_val) = map.get("as_of_date").filter(|v| !v.is_null()) {
        let raw_date = date_val
            .as_str()
            .ok_or_else(|| DosLawError::Validation("as_of_date must be a string".to_string()))?;
        let clean_date = validate_iso_date(raw_date, "as_of_date")?;
        out.insert("as_of_date".to_string(), JsonValue::String(clean_date));
    }

    if let Some(page) = optional_i64(map, "page")? {
        if !(MIN_TEMPLATE_PAGE..=MAX_TEMPLATE_PAGE).contains(&page) {
            return Err(DosLawError::Validation(format!(
                "page must be between {MIN_TEMPLATE_PAGE} and {MAX_TEMPLATE_PAGE}"
            )));
        }
        out.insert("page".to_string(), JsonValue::from(page));
    }

    if let Some(limit) = optional_i64(map, "limit")? {
        if !(MIN_TEMPLATE_LIMIT..=MAX_TEMPLATE_LIMIT).contains(&limit) {
            return Err(DosLawError::Validation(format!(
                "limit must be between {MIN_TEMPLATE_LIMIT} and {MAX_TEMPLATE_LIMIT}"
            )));
        }
        out.insert("limit".to_string(), JsonValue::from(limit));
    }

    Ok(JsonValue::Object(out))
}

fn validate_hs_regime(raw: &str) -> Result<String> {
    let trimmed = raw.trim();
    if !HS_TARIFF_REGIMES.contains(&trimmed) {
        return Err(DosLawError::Validation(format!(
            "invalid HS tariff regime {raw:?}"
        )));
    }
    Ok(trimmed.to_string())
}

fn validate_hs_currency(raw: &str) -> Result<String> {
    let trimmed = raw.trim();
    if !HS_TARIFF_CURRENCIES.contains(&trimmed) {
        return Err(DosLawError::Validation(format!(
            "invalid HS tariff currency {raw:?} (must be VND or USD)"
        )));
    }
    Ok(trimmed.to_string())
}

pub(crate) fn build_search_hs_codes_payload(params: &JsonValue) -> Result<JsonValue> {
    let map = require_object(params, "search_hs_codes")?;
    reject_tenant_org_id(map, "search_hs_codes")?;
    let mut out = BTreeMap::new();

    if let Some(q_val) = map.get("q").filter(|v| !v.is_null()) {
        let q = q_val
            .as_str()
            .map(str::trim)
            .ok_or_else(|| DosLawError::Validation("q must be a string".to_string()))?;
        let len = q.chars().count();
        if len == 0 || len > MAX_HS_QUERY_CHARS {
            return Err(DosLawError::Validation(format!(
                "q must be between 1 and {MAX_HS_QUERY_CHARS} characters"
            )));
        }
        out.insert("q".to_string(), JsonValue::String(q.to_string()));
    }

    if let Some(ch_val) = map.get("chapter").filter(|v| !v.is_null()) {
        let ch = ch_val
            .as_str()
            .map(str::trim)
            .ok_or_else(|| DosLawError::Validation("chapter must be a string".to_string()))?;
        if !is_valid_hs_chapter(ch) {
            return Err(DosLawError::Validation(format!(
                "chapter must be exactly 2 ASCII digits, got {ch:?}"
            )));
        }
        out.insert("chapter".to_string(), JsonValue::String(ch.to_string()));
    }

    if let Some(level) = optional_i64(map, "level")? {
        let valid = u8::try_from(level)
            .ok()
            .is_some_and(|l| HS_CODE_LEVELS.contains(&l));
        if !valid {
            return Err(DosLawError::Validation(format!(
                "level must be one of 2, 4, 6, or 8, got {level}"
            )));
        }
        out.insert("level".to_string(), JsonValue::from(level));
    }

    if let Some(regime_val) = map.get("regime").filter(|v| !v.is_null()) {
        let raw_regime = regime_val
            .as_str()
            .ok_or_else(|| DosLawError::Validation("regime must be a string".to_string()))?;
        let regime = validate_hs_regime(raw_regime)?;
        out.insert("regime".to_string(), JsonValue::String(regime));
    }

    if let Some(as_of_val) = map.get("as_of").filter(|v| !v.is_null()) {
        let raw_date = as_of_val
            .as_str()
            .ok_or_else(|| DosLawError::Validation("as_of must be a string".to_string()))?;
        let clean_date = validate_iso_date(raw_date, "as_of")?;
        out.insert("as_of".to_string(), JsonValue::String(clean_date));
    }

    if let Some(page) = optional_i64(map, "page")? {
        if !(MIN_HS_PAGE..=MAX_HS_PAGE).contains(&page) {
            return Err(DosLawError::Validation(format!(
                "page must be between {MIN_HS_PAGE} and {MAX_HS_PAGE}"
            )));
        }
        out.insert("page".to_string(), JsonValue::from(page));
    }

    if let Some(limit) = optional_i64(map, "limit")? {
        if !(MIN_HS_LIMIT..=MAX_HS_LIMIT).contains(&limit) {
            return Err(DosLawError::Validation(format!(
                "limit must be between {MIN_HS_LIMIT} and {MAX_HS_LIMIT}"
            )));
        }
        out.insert("limit".to_string(), JsonValue::from(limit));
    }

    Ok(JsonValue::Object(out))
}

pub(crate) fn build_calculate_hs_tariff_payload(params: &JsonValue) -> Result<JsonValue> {
    let map = require_object(params, "calculate_hs_tariff")?;
    reject_tenant_org_id(map, "calculate_hs_tariff")?;

    let raw_code = map
        .get("hs_code")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| {
            DosLawError::Validation("calculate_hs_tariff requires a string hs_code".to_string())
        })?;
    let hs_code = normalize_hs_code_input(raw_code)?;

    let cif_value = map
        .get("cif_value")
        .and_then(JsonValue::as_f64)
        .ok_or_else(|| {
            DosLawError::Validation("calculate_hs_tariff requires a numeric cif_value".to_string())
        })?;
    if !cif_value.is_finite() || cif_value <= 0.0 || cif_value > MAX_HS_CIF_VALUE {
        return Err(DosLawError::Validation(format!(
            "cif_value must be a finite number > 0 and <= {MAX_HS_CIF_VALUE}"
        )));
    }

    let currency = match map.get("currency").filter(|v| !v.is_null()) {
        Some(v) => {
            let raw = v
                .as_str()
                .ok_or_else(|| DosLawError::Validation("currency must be a string".to_string()))?;
            validate_hs_currency(raw)?
        }
        None => "VND".to_string(),
    };

    let exchange_rate_vnd = match map.get("exchange_rate_vnd").filter(|v| !v.is_null()) {
        Some(v) => {
            let n = v.as_f64().ok_or_else(|| {
                DosLawError::Validation("exchange_rate_vnd must be a number".to_string())
            })?;
            if !n.is_finite() || n <= 0.0 || n > MAX_HS_EXCHANGE_RATE_VND {
                return Err(DosLawError::Validation(format!(
                    "exchange_rate_vnd must be a finite number > 0 and <= {MAX_HS_EXCHANGE_RATE_VND}"
                )));
            }
            Some(n)
        }
        None => None,
    };
    if currency == "USD" && exchange_rate_vnd.is_none() {
        return Err(DosLawError::Validation(
            "exchange_rate_vnd is required when currency is USD".to_string(),
        ));
    }

    let regime = match map.get("regime").filter(|v| !v.is_null()) {
        Some(v) => {
            let raw = v
                .as_str()
                .ok_or_else(|| DosLawError::Validation("regime must be a string".to_string()))?;
            validate_hs_regime(raw)?
        }
        None => "MFN".to_string(),
    };

    let mut out = BTreeMap::new();
    out.insert("hs_code".to_string(), JsonValue::String(hs_code));
    out.insert("cif_value".to_string(), JsonValue::Number(cif_value));
    out.insert("currency".to_string(), JsonValue::String(currency));
    if let Some(rate) = exchange_rate_vnd {
        out.insert("exchange_rate_vnd".to_string(), JsonValue::Number(rate));
    }
    out.insert("regime".to_string(), JsonValue::String(regime));

    if let Some(vat_val) = map.get("vat_rate_pct").filter(|v| !v.is_null()) {
        let vat = vat_val
            .as_f64()
            .ok_or_else(|| DosLawError::Validation("vat_rate_pct must be a number".to_string()))?;
        if !vat.is_finite() || !(0.0..=MAX_HS_VAT_RATE_PCT).contains(&vat) {
            return Err(DosLawError::Validation(format!(
                "vat_rate_pct must be a finite number between 0 and {MAX_HS_VAT_RATE_PCT}"
            )));
        }
        out.insert("vat_rate_pct".to_string(), JsonValue::Number(vat));
    }

    if let Some(sct_val) = map.get("sct_rate_pct").filter(|v| !v.is_null()) {
        let sct = sct_val
            .as_f64()
            .ok_or_else(|| DosLawError::Validation("sct_rate_pct must be a number".to_string()))?;
        if !sct.is_finite() || !(0.0..=MAX_HS_SCT_RATE_PCT).contains(&sct) {
            return Err(DosLawError::Validation(format!(
                "sct_rate_pct must be a finite number between 0 and {MAX_HS_SCT_RATE_PCT}"
            )));
        }
        out.insert("sct_rate_pct".to_string(), JsonValue::Number(sct));
    }

    if let Some(as_of_val) = map.get("as_of").filter(|v| !v.is_null()) {
        let raw_date = as_of_val
            .as_str()
            .ok_or_else(|| DosLawError::Validation("as_of must be a string".to_string()))?;
        let clean_date = validate_iso_date(raw_date, "as_of")?;
        out.insert("as_of".to_string(), JsonValue::String(clean_date));
    }

    Ok(JsonValue::Object(out))
}

pub(crate) fn build_get_hs_tariff_payload(params: &JsonValue) -> Result<JsonValue> {
    let map = require_object(params, "get_hs_tariff")?;
    reject_tenant_org_id(map, "get_hs_tariff")?;

    let raw_code = map
        .get("hs_code")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| {
            DosLawError::Validation("get_hs_tariff requires a string hs_code".to_string())
        })?;
    let hs_code = normalize_hs_code_input(raw_code)?;

    let mut out = BTreeMap::new();
    out.insert("hs_code".to_string(), JsonValue::String(hs_code));

    if let Some(regime_val) = map.get("regime").filter(|v| !v.is_null()) {
        let raw = regime_val
            .as_str()
            .ok_or_else(|| DosLawError::Validation("regime must be a string".to_string()))?;
        out.insert(
            "regime".to_string(),
            JsonValue::String(validate_hs_regime(raw)?),
        );
    }

    if let Some(as_of_val) = map.get("as_of").filter(|v| !v.is_null()) {
        let raw_date = as_of_val
            .as_str()
            .ok_or_else(|| DosLawError::Validation("as_of must be a string".to_string()))?;
        out.insert(
            "as_of".to_string(),
            JsonValue::String(validate_iso_date(raw_date, "as_of")?),
        );
    }

    if let Some(cif_val) = map.get("cif_value").filter(|v| !v.is_null()) {
        let cif = cif_val
            .as_f64()
            .ok_or_else(|| DosLawError::Validation("cif_value must be a number".to_string()))?;
        if !cif.is_finite() || cif <= 0.0 || cif > MAX_HS_CIF_VALUE {
            return Err(DosLawError::Validation(format!(
                "cif_value must be a finite number > 0 and <= {MAX_HS_CIF_VALUE}"
            )));
        }
        out.insert("cif_value".to_string(), JsonValue::Number(cif));
    }

    let mut currency: Option<String> = None;
    if let Some(cur_val) = map.get("currency").filter(|v| !v.is_null()) {
        let raw = cur_val
            .as_str()
            .ok_or_else(|| DosLawError::Validation("currency must be a string".to_string()))?;
        let clean = validate_hs_currency(raw)?;
        out.insert("currency".to_string(), JsonValue::String(clean.clone()));
        currency = Some(clean);
    }

    let mut has_exchange_rate = false;
    if let Some(rate_val) = map.get("exchange_rate_vnd").filter(|v| !v.is_null()) {
        let rate = rate_val.as_f64().ok_or_else(|| {
            DosLawError::Validation("exchange_rate_vnd must be a number".to_string())
        })?;
        if !rate.is_finite() || rate <= 0.0 || rate > MAX_HS_EXCHANGE_RATE_VND {
            return Err(DosLawError::Validation(format!(
                "exchange_rate_vnd must be a finite number > 0 and <= {MAX_HS_EXCHANGE_RATE_VND}"
            )));
        }
        out.insert("exchange_rate_vnd".to_string(), JsonValue::Number(rate));
        has_exchange_rate = true;
    }
    if currency.as_deref() == Some("USD") && !has_exchange_rate {
        return Err(DosLawError::Validation(
            "exchange_rate_vnd is required when currency is USD".to_string(),
        ));
    }

    if let Some(vat_val) = map.get("vat_rate_pct").filter(|v| !v.is_null()) {
        let vat = vat_val
            .as_f64()
            .ok_or_else(|| DosLawError::Validation("vat_rate_pct must be a number".to_string()))?;
        if !vat.is_finite() || !(0.0..=MAX_HS_VAT_RATE_PCT).contains(&vat) {
            return Err(DosLawError::Validation(format!(
                "vat_rate_pct must be a finite number between 0 and {MAX_HS_VAT_RATE_PCT}"
            )));
        }
        out.insert("vat_rate_pct".to_string(), JsonValue::Number(vat));
    }

    if let Some(sct_val) = map.get("sct_rate_pct").filter(|v| !v.is_null()) {
        let sct = sct_val
            .as_f64()
            .ok_or_else(|| DosLawError::Validation("sct_rate_pct must be a number".to_string()))?;
        if !sct.is_finite() || !(0.0..=MAX_HS_SCT_RATE_PCT).contains(&sct) {
            return Err(DosLawError::Validation(format!(
                "sct_rate_pct must be a finite number between 0 and {MAX_HS_SCT_RATE_PCT}"
            )));
        }
        out.insert("sct_rate_pct".to_string(), JsonValue::Number(sct));
    }

    Ok(JsonValue::Object(out))
}

pub(crate) fn build_search_procedures_payload(params: &JsonValue) -> Result<JsonValue> {
    let map = require_object(params, "search_procedures")?;
    reject_tenant_org_id(map, "search_procedures")?;
    let mut out = BTreeMap::new();

    if let Some(q_val) = map.get("q").filter(|v| !v.is_null()) {
        let q = q_val
            .as_str()
            .map(str::trim)
            .ok_or_else(|| DosLawError::Validation("q must be a string".to_string()))?;
        let len = q.chars().count();
        if len == 0 || len > MAX_PROCEDURE_QUERY_CHARS {
            return Err(DosLawError::Validation(format!(
                "q must be between 1 and {MAX_PROCEDURE_QUERY_CHARS} characters"
            )));
        }
        out.insert("q".to_string(), JsonValue::String(q.to_string()));
    }

    if let Some(level_val) = map.get("level").filter(|v| !v.is_null()) {
        let raw_level = level_val
            .as_str()
            .map(str::trim)
            .ok_or_else(|| DosLawError::Validation("level must be a string".to_string()))?;
        if !PROCEDURE_LEVELS.contains(&raw_level) {
            return Err(DosLawError::Validation(format!(
                "invalid procedure level {raw_level:?} (must be ministry, province, or ward)"
            )));
        }
        out.insert(
            "level".to_string(),
            JsonValue::String(raw_level.to_string()),
        );
    }

    if let Some(agency_val) = map.get("agency_code").filter(|v| !v.is_null()) {
        let agency = agency_val
            .as_str()
            .map(str::trim)
            .ok_or_else(|| DosLawError::Validation("agency_code must be a string".to_string()))?;
        let len = agency.chars().count();
        if len == 0 || len > MAX_PROCEDURE_AGENCY_CODE_CHARS {
            return Err(DosLawError::Validation(format!(
                "agency_code must be between 1 and {MAX_PROCEDURE_AGENCY_CODE_CHARS} characters"
            )));
        }
        out.insert(
            "agency_code".to_string(),
            JsonValue::String(agency.to_string()),
        );
    }

    if let Some(cat_val) = map.get("category").filter(|v| !v.is_null()) {
        let cat = cat_val
            .as_str()
            .map(str::trim)
            .ok_or_else(|| DosLawError::Validation("category must be a string".to_string()))?;
        let len = cat.chars().count();
        if len == 0 || len > MAX_PROCEDURE_CATEGORY_CHARS {
            return Err(DosLawError::Validation(format!(
                "category must be between 1 and {MAX_PROCEDURE_CATEGORY_CHARS} characters"
            )));
        }
        out.insert("category".to_string(), JsonValue::String(cat.to_string()));
    }

    if let Some(fp_val) = map.get("full_process").filter(|v| !v.is_null()) {
        let fp = fp_val
            .as_bool()
            .ok_or_else(|| DosLawError::Validation("full_process must be a boolean".to_string()))?;
        out.insert("full_process".to_string(), JsonValue::Bool(fp));
    }

    if let Some(page) = optional_i64(map, "page")? {
        if !(MIN_PROCEDURE_PAGE..=MAX_PROCEDURE_PAGE).contains(&page) {
            return Err(DosLawError::Validation(format!(
                "page must be between {MIN_PROCEDURE_PAGE} and {MAX_PROCEDURE_PAGE}"
            )));
        }
        out.insert("page".to_string(), JsonValue::from(page));
    }

    if let Some(page_size) = optional_i64(map, "page_size")? {
        if !(MIN_PROCEDURE_PAGE_SIZE..=MAX_PROCEDURE_PAGE_SIZE).contains(&page_size) {
            return Err(DosLawError::Validation(format!(
                "page_size must be between {MIN_PROCEDURE_PAGE_SIZE} and {MAX_PROCEDURE_PAGE_SIZE}"
            )));
        }
        out.insert("page_size".to_string(), JsonValue::from(page_size));
    }

    Ok(JsonValue::Object(out))
}

fn build_api_error(
    resp: &crate::transport::HttpResponse,
    path: &str,
    retry_after_secs: Option<u64>,
) -> ApiError {
    let mut api_err = ApiError {
        status_code: resp.status_code,
        error_type: None,
        code: None,
        message: format!("HTTP {} from {path}", resp.status_code),
        request_id: resp
            .header("X-Request-Id")
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        retry_after_secs,
        raw_body: resp.body.clone(),
    };

    if let Ok(text) = std::str::from_utf8(&resp.body) {
        if let Ok(parsed) = JsonValue::parse(text) {
            if let Some(err_obj) = parsed.get_object("error") {
                if let Some(t) = err_obj.get("type").and_then(JsonValue::as_str) {
                    api_err.error_type = Some(t.to_string());
                }
                if let Some(c) = err_obj.get("code").and_then(JsonValue::as_str) {
                    api_err.code = Some(c.to_string());
                }
                if let Some(m) = err_obj
                    .get("message")
                    .and_then(JsonValue::as_str)
                    .filter(|s| !s.is_empty())
                {
                    api_err.message = m.to_string();
                }
                if let Some(rid) = err_obj
                    .get("request_id")
                    .and_then(JsonValue::as_str)
                    .filter(|s| !s.is_empty())
                {
                    api_err.request_id = Some(rid.to_string());
                }
            }
        }
    }

    api_err
}

fn parse_content_disposition_filename(header: &str) -> Option<String> {
    let mut plain_filename: Option<String> = None;
    for part in header.split(';').skip(1) {
        let trimmed = part.trim();
        let Some((raw_key, raw_val)) = trimmed.split_once('=') else {
            continue;
        };
        let key = raw_key.trim().to_ascii_lowercase();
        let val = raw_val.trim();
        if key == "filename*" {
            let encoded = val
                .split_once("''")
                .map(|(_, rest)| rest)
                .unwrap_or(val)
                .trim_matches('"');
            if let Some(decoded) = percent_decode_utf8(encoded) {
                if let Some(safe) = sanitize_filename(&decoded) {
                    return Some(safe);
                }
            }
        } else if key == "filename" && plain_filename.is_none() {
            let unquoted = val
                .strip_prefix('"')
                .and_then(|s| s.strip_suffix('"'))
                .unwrap_or(val)
                .replace("\\\"", "\"");
            plain_filename = sanitize_filename(&unquoted);
        }
    }
    plain_filename
}

fn percent_decode_utf8(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16)?;
            let lo = (bytes[i + 2] as char).to_digit(16)?;
            out.push(((hi << 4) | lo) as u8);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn sanitize_filename(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let base = trimmed.rsplit(['/', '\\']).next().unwrap_or("").trim();
    if base.is_empty()
        || base == "."
        || base == ".."
        || base
            .bytes()
            .any(|b| b <= 0x1F || b == 0x7F || b == b'/' || b == b'\\')
    {
        return None;
    }
    Some(base.to_string())
}

fn json_opt_string_vec(map: &BTreeMap<String, JsonValue>, field: &str) -> Vec<String> {
    map.get(field)
        .and_then(JsonValue::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(JsonValue::as_str)
                .map(ToString::to_string)
                .collect()
        })
        .unwrap_or_default()
}

fn json_req_string(
    map: &BTreeMap<String, JsonValue>,
    field: &str,
    type_name: &str,
) -> Result<String> {
    map.get(field)
        .and_then(JsonValue::as_str)
        .map(ToString::to_string)
        .ok_or_else(|| DosLawError::Validation(format!("{type_name} missing string field {field}")))
}

fn json_opt_string(map: &BTreeMap<String, JsonValue>, field: &str) -> Option<String> {
    map.get(field)
        .filter(|v| !v.is_null())
        .and_then(JsonValue::as_str)
        .map(ToString::to_string)
}

fn json_u32(map: &BTreeMap<String, JsonValue>, field: &str) -> Result<u32> {
    let raw = map
        .get(field)
        .and_then(JsonValue::as_i64)
        .ok_or_else(|| DosLawError::Validation(format!("missing integer field {field}")))?;
    u32::try_from(raw)
        .map_err(|_| DosLawError::Validation(format!("field {field} out of u32 range: {raw}")))
}

fn json_u64(map: &BTreeMap<String, JsonValue>, field: &str) -> Result<u64> {
    let raw = map
        .get(field)
        .and_then(JsonValue::as_i64)
        .ok_or_else(|| DosLawError::Validation(format!("missing integer field {field}")))?;
    u64::try_from(raw)
        .map_err(|_| DosLawError::Validation(format!("field {field} out of u64 range: {raw}")))
}

fn json_req_bool(map: &BTreeMap<String, JsonValue>, field: &str, type_name: &str) -> Result<bool> {
    map.get(field).and_then(JsonValue::as_bool).ok_or_else(|| {
        DosLawError::Validation(format!("{type_name} missing boolean field {field}"))
    })
}

fn json_opt_bool(map: &BTreeMap<String, JsonValue>, field: &str) -> Option<bool> {
    map.get(field)
        .filter(|v| !v.is_null())
        .and_then(JsonValue::as_bool)
}

fn json_opt_f64(map: &BTreeMap<String, JsonValue>, field: &str) -> Option<f64> {
    map.get(field)
        .filter(|v| !v.is_null())
        .and_then(JsonValue::as_f64)
}

fn json_opt_u32(map: &BTreeMap<String, JsonValue>, field: &str) -> Result<Option<u32>> {
    match map.get(field) {
        None | Some(JsonValue::Null) => Ok(None),
        Some(v) => {
            let raw = v.as_i64().ok_or_else(|| {
                DosLawError::Validation(format!("field {field} must be an integer"))
            })?;
            u32::try_from(raw).map(Some).map_err(|_| {
                DosLawError::Validation(format!("field {field} out of u32 range: {raw}"))
            })
        }
    }
}

fn json_opt_u64(map: &BTreeMap<String, JsonValue>, field: &str) -> Result<Option<u64>> {
    match map.get(field) {
        None | Some(JsonValue::Null) => Ok(None),
        Some(v) => {
            let raw = v.as_i64().ok_or_else(|| {
                DosLawError::Validation(format!("field {field} must be an integer"))
            })?;
            u64::try_from(raw).map(Some).map_err(|_| {
                DosLawError::Validation(format!("field {field} out of u64 range: {raw}"))
            })
        }
    }
}
