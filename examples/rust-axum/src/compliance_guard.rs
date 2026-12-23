//! Fail-closed Vietnamese legal compliance services powered by `dos-law`.
//!
//! Provides three enterprise workflows:
//! 1. **Citation & VBHN Audit** (`audit_citation`): verifies legal citations and flags
//!    consolidated documents (Văn bản hợp nhất / VBHN) via [`dos_law::is_consolidated_legal_doc_ref`].
//! 2. **E-Invoice Vendor Risk Payment Gate** (`evaluate_invoice_payment`): enforces fail-closed
//!    AP payment holds on `EXECUTION_GATE_BLOCKED`, unapproved Gate 4 rules, pre-2022-07-01
//!    modern e-invoice boundaries, and adverse seller notices.
//! 3. **Regulatory Impact Assessment Audit** (`audit_regulatory_impact`): audits `impact_basis`
//!    against [`dos_law::REGULATORY_IMPACT_BASES`] and separates operative amending acts from
//!    reference-only VBHN texts.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use dos_law::{
    is_consolidated_legal_doc_ref, is_hs_fta_regime, is_safe_hs_source_url,
    is_valid_dvcqg_source_url, is_valid_hs_chapter, is_valid_procedure_code_or_slug,
    normalize_hs_code_input, DosLawClient, DosLawError, HsCodeDetailOptions, JsonValue, Result,
    DVCQG_SOURCE_URL_PREFIX, HS_TARIFF_REGIMES, PROCEDURE_LEVELS, REGULATORY_IMPACT_BASES,
};

const MODERN_EINVOICE_WINDOW_START: &str = "2022-07-01";

fn is_adverse_effectiveness_status(status: &str) -> bool {
    let trimmed = status.trim();
    !trimmed.is_empty() && !trimmed.eq_ignore_ascii_case("effective")
}

/// Verdict produced by [`LegalComplianceService::audit_citation`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CitationVerdict {
    /// Citation verified against an operative legal document (non-VBHN).
    Verified,
    /// Citation requires human legal review (e.g. VBHN reference-only, partial match, or ambiguous status).
    NeedsHumanReview,
    /// Citation rejected or blocked fail-closed (e.g. `NOT_FOUND`, `INSUFFICIENT_EVIDENCE`, `EXECUTION_GATE_BLOCKED`).
    Rejected,
}

/// Structured result of [`LegalComplianceService::audit_citation`].
#[derive(Debug, Clone, PartialEq)]
pub struct CitationAuditReport {
    pub verdict: CitationVerdict,
    pub cited_doc_number: String,
    pub resolved_doc_uri: Option<String>,
    pub resolved_doc_number: Option<String>,
    pub is_consolidated_vbhn: bool,
    pub api_status: Option<String>,
    pub warnings: Vec<String>,
    pub raw: Option<JsonValue>,
}

/// Fail-closed accounts-payable payment gate decision.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PaymentDecision {
    /// Gate 4 approved regime, within modern e-invoice window, zero adverse notices.
    Release,
    /// Fail-closed payment hold requiring tax advisor / chief accountant sign-off.
    Hold { code: String, reason: String },
}

/// Structured result of [`LegalComplianceService::evaluate_invoice_payment`].
#[derive(Debug, Clone, PartialEq)]
pub struct InvoicePaymentAudit {
    pub tax_code: String,
    pub invoice_date: String,
    pub decision: PaymentDecision,
    pub fail_closed: bool,
    pub temporal_verdict: Option<String>,
    pub gate4_approved: bool,
    pub triggering_notice_count: usize,
    pub warnings: Vec<String>,
    pub raw: Option<JsonValue>,
}

/// Operative amending legal act (guaranteed non-VBHN).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OperativeActRef {
    pub doc_uri: Option<String>,
    pub doc_number: Option<String>,
    pub effective_date: Option<String>,
    pub relation_type: Option<String>,
}

/// Consolidated legal text reference (Văn bản hợp nhất / VBHN — reference-only, never operative basis).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConsolidatedDocRef {
    pub doc_uri: Option<String>,
    pub doc_number: Option<String>,
    pub effective_date: Option<String>,
}

/// Structured result of [`LegalComplianceService::audit_regulatory_impact`].
#[derive(Debug, Clone, PartialEq)]
pub struct RegulatoryImpactAudit {
    pub target_uri: String,
    pub date_a: String,
    pub date_b: String,
    pub impact_level: String,
    pub impact_basis: String,
    pub impact_basis_recognized: bool,
    pub human_review_required: bool,
    pub operative_amending_acts: Vec<OperativeActRef>,
    pub consolidated_refs: Vec<ConsolidatedDocRef>,
    pub affected_rule_codes: Vec<String>,
    pub warnings: Vec<String>,
    pub raw: JsonValue,
}

/// Structured result of [`LegalComplianceService::audit_hs_tariff`].
#[derive(Debug, Clone, PartialEq)]
pub struct HsTariffLookupAudit {
    pub allowed: bool,
    pub normalized_hs_code: Option<String>,
    pub regime: Option<String>,
    pub is_fta_regime: bool,
    pub fta_co_verification_required: bool,
    pub co_form: Option<String>,
    pub source_url: Option<String>,
    pub source_url_verified: bool,
    pub warnings: Vec<String>,
    pub error_code: Option<String>,
    pub raw: Option<JsonValue>,
}

/// Sanitized HS code search item with verified `https://` source URL flag.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SanitizedHsSearchItem {
    pub code: String,
    pub code_formatted: String,
    pub description_vi: String,
    pub best_fta_regime: Option<String>,
    pub source_url: Option<String>,
    pub source_url_verified: bool,
}

/// Structured result of [`LegalComplianceService::search_hs_codes`].
#[derive(Debug, Clone, PartialEq)]
pub struct HsCodeSearchAudit {
    pub allowed: bool,
    pub items: Vec<SanitizedHsSearchItem>,
    pub total: usize,
    pub unverified_source_url_count: usize,
    pub warnings: Vec<String>,
    pub error_code: Option<String>,
    pub raw: Option<JsonValue>,
}

/// Structured legal-basis drift alert extracted from a TTHC procedure detail payload.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcedureDriftAlert {
    pub doc_number: Option<String>,
    pub doc_uri: Option<String>,
    pub title: Option<String>,
    pub effectiveness_status: Option<String>,
    pub drift_severity: String,
    pub drift_message: Option<String>,
    pub is_partially_repealed: bool,
}

/// Sanitized TTHC search item enforcing the `https://dichvucong.gov.vn/` URL allowlist.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SanitizedProcedureSearchItem {
    pub procedure_code: String,
    pub slug: String,
    pub name: String,
    pub source_url: Option<String>,
    pub source_url_verified: bool,
    pub has_drift_alert: bool,
}

/// Structured result of [`LegalComplianceService::search_procedures`].
#[derive(Debug, Clone, PartialEq)]
pub struct ProcedureSearchAudit {
    pub allowed: bool,
    pub items: Vec<SanitizedProcedureSearchItem>,
    pub has_any_drift_alert: bool,
    pub unverified_source_url_count: usize,
    pub warnings: Vec<String>,
    pub error_code: Option<String>,
    pub raw: Option<JsonValue>,
}

/// Structured result of [`LegalComplianceService::audit_procedure_legal_basis_drift`].
#[derive(Debug, Clone, PartialEq)]
pub struct ProcedureDriftAudit {
    pub allowed: bool,
    pub decision: String,
    pub procedure_code: Option<String>,
    pub source_url: Option<String>,
    pub source_url_verified: bool,
    pub has_drift_alert: bool,
    pub human_review_required: bool,
    pub unlinked_legal_basis_count: usize,
    pub drift_alerts: Vec<ProcedureDriftAlert>,
    pub warnings: Vec<String>,
    pub error_code: Option<String>,
    pub raw: Option<JsonValue>,
}

/// Cloneable enterprise legal compliance service backed by [`DosLawClient`].
#[derive(Clone)]
pub struct LegalComplianceService {
    client: Arc<DosLawClient>,
}

impl std::fmt::Debug for LegalComplianceService {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LegalComplianceService")
            .field("base_url", &self.client.base_url())
            .finish()
    }
}

impl LegalComplianceService {
    /// Creates a new compliance service wrapping a shared [`DosLawClient`].
    pub fn new(client: Arc<DosLawClient>) -> Self {
        Self { client }
    }

    /// Returns a reference to the underlying [`DosLawClient`].
    pub fn client(&self) -> &DosLawClient {
        &self.client
    }

    /// Verifies a legal citation and enforces VBHN (Văn bản hợp nhất) fail-closed separation.
    pub fn audit_citation(
        &self,
        claim_text: &str,
        cited_doc_number: &str,
        cited_article: Option<&str>,
        as_of_date: Option<&str>,
    ) -> Result<CitationAuditReport> {
        let mut map = BTreeMap::new();
        map.insert(
            "claim_text".to_string(),
            JsonValue::String(claim_text.to_string()),
        );
        map.insert(
            "cited_doc_number".to_string(),
            JsonValue::String(cited_doc_number.to_string()),
        );
        if let Some(art) = cited_article.map(str::trim).filter(|s| !s.is_empty()) {
            map.insert(
                "cited_article".to_string(),
                JsonValue::String(art.to_string()),
            );
        }
        if let Some(date) = as_of_date.map(str::trim).filter(|s| !s.is_empty()) {
            map.insert(
                "as_of_date".to_string(),
                JsonValue::String(date.to_string()),
            );
        }

        let resp = match self.client.verify_citation(&JsonValue::Object(map)) {
            Ok(val) => val,
            Err(DosLawError::Api(api_err))
                if matches!(
                    api_err.code.as_deref(),
                    Some("EXECUTION_GATE_BLOCKED" | "INSUFFICIENT_EVIDENCE" | "NOT_FOUND")
                ) =>
            {
                let code = api_err
                    .code
                    .clone()
                    .unwrap_or_else(|| "API_REJECTED".to_string());
                let is_vbhn = is_consolidated_legal_doc_ref(None, Some(cited_doc_number));
                let mut warnings = vec![format!(
                    "Fail-closed API rejection ({code}): {}",
                    api_err.message
                )];
                if is_vbhn {
                    warnings.push(
                        "Cited document is a consolidated text (VBHN); cite the operative original/amending act instead."
                            .to_string(),
                    );
                }
                return Ok(CitationAuditReport {
                    verdict: CitationVerdict::Rejected,
                    cited_doc_number: cited_doc_number.to_string(),
                    resolved_doc_uri: None,
                    resolved_doc_number: None,
                    is_consolidated_vbhn: is_vbhn,
                    api_status: Some(code),
                    warnings,
                    raw: None,
                });
            }
            Err(other) => return Err(other),
        };

        let resolved_doc_uri = resp
            .get_str("doc_uri")
            .or_else(|| resp.get_str("node_uri"))
            .map(ToString::to_string);
        let resolved_doc_number = resp.get_str("doc_number").map(ToString::to_string);
        let api_status = resp.get_str("status").map(ToString::to_string);

        let is_consolidated_vbhn =
            is_consolidated_legal_doc_ref(resolved_doc_uri.as_deref(), Some(cited_doc_number))
                || is_consolidated_legal_doc_ref(
                    resolved_doc_uri.as_deref(),
                    resolved_doc_number.as_deref(),
                );

        let mut warnings = read_string_array(&resp, "warnings");

        let api_verified = resp.get_bool("verified").unwrap_or(false)
            || matches!(
                api_status.as_deref(),
                Some("verified" | "supported" | "exact_match")
            );
        let api_rejected = matches!(
            api_status.as_deref(),
            Some("not_found" | "contradicted" | "invalid" | "expired")
        );

        let verdict = if is_consolidated_vbhn {
            warnings.push(
                "Consolidated text (VBHN / Văn bản hợp nhất) detected: reference-only, cannot serve as standalone operative legal basis."
                    .to_string(),
            );
            if api_rejected {
                CitationVerdict::Rejected
            } else {
                CitationVerdict::NeedsHumanReview
            }
        } else if api_verified && !api_rejected {
            CitationVerdict::Verified
        } else if api_rejected {
            CitationVerdict::Rejected
        } else {
            CitationVerdict::NeedsHumanReview
        };

        Ok(CitationAuditReport {
            verdict,
            cited_doc_number: cited_doc_number.to_string(),
            resolved_doc_uri,
            resolved_doc_number,
            is_consolidated_vbhn,
            api_status,
            warnings,
            raw: Some(resp),
        })
    }

    /// Evaluates point-in-time e-invoice vendor risk with strict fail-closed payment holds.
    ///
    /// Automatically places a [`PaymentDecision::Hold`] whenever:
    /// - The gateway returns `EXECUTION_GATE_BLOCKED` or `INSUFFICIENT_EVIDENCE`
    /// - `invoice_date` predates `2022-07-01` or `OUT_OF_MODERN_EINVOICE_WINDOW` is present
    /// - `applicable_regime` is missing or `gate4_approved` is not `true`
    /// - `temporal_verdict` is anything other than `"no_notice_recorded_verify_directly"`
    /// - Any adverse `triggering_notices` are present
    pub fn evaluate_invoice_payment(
        &self,
        tax_code: &str,
        invoice_date: &str,
        invoice_amount_vnd: Option<f64>,
        same_day_total_vnd: Option<f64>,
        invoice_type: Option<&str>,
    ) -> Result<InvoicePaymentAudit> {
        let mut map = BTreeMap::new();
        map.insert(
            "tax_code".to_string(),
            JsonValue::String(tax_code.to_string()),
        );
        map.insert(
            "invoice_date".to_string(),
            JsonValue::String(invoice_date.to_string()),
        );
        if let Some(amount) = invoice_amount_vnd {
            map.insert("invoice_amount_vnd".to_string(), JsonValue::Number(amount));
        }
        if let Some(total) = same_day_total_vnd {
            map.insert("same_day_total_vnd".to_string(), JsonValue::Number(total));
        }
        if let Some(inv_type) = invoice_type.map(str::trim).filter(|s| !s.is_empty()) {
            map.insert(
                "invoice_type".to_string(),
                JsonValue::String(inv_type.to_string()),
            );
        }

        let resp = match self
            .client
            .check_invoice_vendor_risk(&JsonValue::Object(map))
        {
            Ok(val) => val,
            Err(DosLawError::Api(api_err))
                if matches!(
                    api_err.code.as_deref(),
                    Some("EXECUTION_GATE_BLOCKED" | "INSUFFICIENT_EVIDENCE")
                ) =>
            {
                let code = api_err
                    .code
                    .clone()
                    .unwrap_or_else(|| "EXECUTION_GATE_BLOCKED".to_string());
                return Ok(InvoicePaymentAudit {
                    tax_code: tax_code.to_string(),
                    invoice_date: invoice_date.to_string(),
                    decision: PaymentDecision::Hold {
                        code: code.clone(),
                        reason: format!("Fail-closed payment hold ({code}): {}", api_err.message),
                    },
                    fail_closed: true,
                    temporal_verdict: None,
                    gate4_approved: false,
                    triggering_notice_count: 0,
                    warnings: vec![api_err.message],
                    raw: None,
                });
            }
            Err(other) => return Err(other),
        };

        let resolved_tax_code = resp.get_str("tax_code").unwrap_or(tax_code).to_string();
        let resolved_invoice_date = resp
            .get_str("invoice_date")
            .unwrap_or(invoice_date)
            .to_string();
        let temporal_verdict = resp.get_str("temporal_verdict").map(ToString::to_string);
        let warnings = read_string_array(&resp, "warnings");
        let triggering_notice_count = resp
            .get_array("triggering_notices")
            .map_or(0, <[JsonValue]>::len);
        let gate4_approved = resp
            .get("applicable_regime")
            .and_then(|r| r.get_bool("gate4_approved"))
            .unwrap_or(false);

        let out_of_modern_window = resolved_invoice_date.as_str() < MODERN_EINVOICE_WINDOW_START
            || warnings
                .iter()
                .any(|w| w.contains("OUT_OF_MODERN_EINVOICE_WINDOW"));

        let decision = if out_of_modern_window {
            PaymentDecision::Hold {
                code: "OUT_OF_MODERN_EINVOICE_WINDOW".to_string(),
                reason: format!(
                    "Invoice date {resolved_invoice_date} predates modern e-invoice window ({MODERN_EINVOICE_WINDOW_START}); manual tax review required."
                ),
            }
        } else if !gate4_approved {
            PaymentDecision::Hold {
                code: "EXECUTION_GATE_BLOCKED".to_string(),
                reason: "Applicable e-invoice regime is missing or lacks Gate 4 human approval."
                    .to_string(),
            }
        } else if triggering_notice_count > 0 {
            PaymentDecision::Hold {
                code: "ADVERSE_NOTICE_ACTIVE".to_string(),
                reason: format!(
                    "Seller has {triggering_notice_count} adverse tax/risk notice(s) affecting invoice deductibility."
                ),
            }
        } else {
            match temporal_verdict.as_deref() {
                Some("no_notice_recorded_verify_directly") => PaymentDecision::Release,
                Some(verdict) => PaymentDecision::Hold {
                    code: verdict.to_ascii_uppercase(),
                    reason: format!(
                        "Fail-closed payment hold for temporal_verdict={verdict}; escalate to licensed tax advisor."
                    ),
                },
                None => PaymentDecision::Hold {
                    code: "MISSING_TEMPORAL_VERDICT".to_string(),
                    reason: "Gateway response omitted temporal_verdict; failing closed."
                        .to_string(),
                },
            }
        };

        let fail_closed = matches!(decision, PaymentDecision::Hold { .. });

        Ok(InvoicePaymentAudit {
            tax_code: resolved_tax_code,
            invoice_date: resolved_invoice_date,
            decision,
            fail_closed,
            temporal_verdict,
            gate4_approved,
            triggering_notice_count,
            warnings,
            raw: Some(resp),
        })
    }

    /// Runs `assess_regulatory_impact`, validates `impact_basis` against [`REGULATORY_IMPACT_BASES`],
    /// and strictly separates operative amending acts from VBHN consolidated references.
    pub fn audit_regulatory_impact(
        &self,
        target_uri: &str,
        is_document_uri: bool,
        date_a: &str,
        date_b: &str,
        entity_profile: &JsonValue,
        domains: &[&str],
    ) -> Result<RegulatoryImpactAudit> {
        let mut map = BTreeMap::new();
        if is_document_uri {
            map.insert(
                "doc_uri".to_string(),
                JsonValue::String(target_uri.to_string()),
            );
        } else {
            map.insert(
                "node_uri".to_string(),
                JsonValue::String(target_uri.to_string()),
            );
        }
        map.insert("date_a".to_string(), JsonValue::String(date_a.to_string()));
        map.insert("date_b".to_string(), JsonValue::String(date_b.to_string()));
        map.insert("entity_profile".to_string(), entity_profile.clone());
        if !domains.is_empty() {
            let domain_values = domains
                .iter()
                .map(|d| JsonValue::String((*d).to_string()))
                .collect();
            map.insert("domains".to_string(), JsonValue::Array(domain_values));
        }

        let resp = self
            .client
            .assess_regulatory_impact(&JsonValue::Object(map))?;

        let resolved_target = resp.get_str("target_uri").unwrap_or(target_uri).to_string();
        let impact_level = resp
            .get_str("impact_level")
            .unwrap_or("unknown")
            .to_string();
        let impact_basis = resp
            .get_str("impact_basis")
            .unwrap_or("unknown")
            .to_string();
        let impact_basis_recognized = REGULATORY_IMPACT_BASES.contains(&impact_basis.as_str());

        let (operative_amending_acts, consolidated_refs) = separate_operative_and_vbhn(&resp);
        let affected_rule_codes = read_string_array(&resp, "affected_rule_codes");
        let mut warnings = read_string_array(&resp, "warnings");

        if !impact_basis_recognized {
            warnings.push(format!(
                "Unrecognized impact_basis={impact_basis:?}; failing closed to human review."
            ));
        }
        if impact_basis == "unmapped_text_change" {
            warnings.push(
                "impact_basis=unmapped_text_change: legal text changed without mapped compliance obligations; manual review required."
                    .to_string(),
            );
        }

        let api_human_review = resp.get_bool("human_review_required").unwrap_or(true);
        let human_review_required = api_human_review
            || !impact_basis_recognized
            || impact_basis == "unmapped_text_change"
            || matches!(impact_level.as_str(), "high" | "critical");

        Ok(RegulatoryImpactAudit {
            target_uri: resolved_target,
            date_a: resp.get_str("date_a").unwrap_or(date_a).to_string(),
            date_b: resp.get_str("date_b").unwrap_or(date_b).to_string(),
            impact_level,
            impact_basis,
            impact_basis_recognized,
            human_review_required,
            operative_amending_acts,
            consolidated_refs,
            affected_rule_codes,
            warnings,
            raw: resp,
        })
    }

    /// Searches Vietnam HS codes (`GET /hs-codes`) with pre-HTTP chapter & regime validation
    /// and strict `https://` source URL sanitization.
    pub fn search_hs_codes(
        &self,
        q: Option<&str>,
        chapter: Option<&str>,
        level: Option<u8>,
        regime: Option<&str>,
        as_of: Option<&str>,
    ) -> Result<HsCodeSearchAudit> {
        let mut map = BTreeMap::new();
        if let Some(query) = q.map(str::trim).filter(|s| !s.is_empty()) {
            map.insert("q".to_string(), JsonValue::String(query.to_string()));
        }
        if let Some(ch) = chapter.map(str::trim).filter(|s| !s.is_empty()) {
            if !is_valid_hs_chapter(ch) {
                return Ok(HsCodeSearchAudit {
                    allowed: false,
                    items: Vec::new(),
                    total: 0,
                    unverified_source_url_count: 0,
                    warnings: vec![
                        "Invalid HS chapter filter; must be 2 ASCII digits. Blocked pre-HTTP."
                            .to_string(),
                    ],
                    error_code: Some("INVALID_HS_CHAPTER".to_string()),
                    raw: None,
                });
            }
            map.insert("chapter".to_string(), JsonValue::String(ch.to_string()));
        }
        if let Some(lvl) = level {
            map.insert("level".to_string(), JsonValue::Number(f64::from(lvl)));
        }
        if let Some(reg) = regime.map(str::trim).filter(|s| !s.is_empty()) {
            let normalized = reg.to_ascii_uppercase();
            if !HS_TARIFF_REGIMES.contains(&normalized.as_str()) {
                return Ok(HsCodeSearchAudit {
                    allowed: false,
                    items: Vec::new(),
                    total: 0,
                    unverified_source_url_count: 0,
                    warnings: vec![format!(
                        "Unrecognized HS tariff/FTA regime '{normalized}'; blocked pre-HTTP."
                    )],
                    error_code: Some("INVALID_HS_REGIME".to_string()),
                    raw: None,
                });
            }
            map.insert("regime".to_string(), JsonValue::String(normalized));
        }
        if let Some(date) = as_of.map(str::trim).filter(|s| !s.is_empty()) {
            map.insert("as_of".to_string(), JsonValue::String(date.to_string()));
        }

        let resp = match self.client.search_hs_codes(&JsonValue::Object(map)) {
            Ok(val) => val,
            Err(DosLawError::Validation(msg)) => {
                return Ok(HsCodeSearchAudit {
                    allowed: false,
                    items: Vec::new(),
                    total: 0,
                    unverified_source_url_count: 0,
                    warnings: vec![format!("Invalid HS search parameters: {msg}")],
                    error_code: Some("INVALID_HS_SEARCH_PARAMS".to_string()),
                    raw: None,
                });
            }
            Err(DosLawError::Api(api_err)) => {
                return Ok(HsCodeSearchAudit {
                    allowed: false,
                    items: Vec::new(),
                    total: 0,
                    unverified_source_url_count: 0,
                    warnings: vec![format!("HS code search failed closed: {}", api_err.message)],
                    error_code: api_err.code.or_else(|| Some("UPSTREAM_ERROR".to_string())),
                    raw: None,
                });
            }
            Err(other) => return Err(other),
        };

        let mut items = Vec::new();
        let mut warnings = Vec::new();
        let mut unverified_count = 0usize;

        if let Some(raw_items) = resp.get_array("items") {
            for item in raw_items {
                let code = item.get_str("code").unwrap_or("").to_string();
                let code_formatted = item.get_str("code_formatted").unwrap_or(&code).to_string();
                let description_vi = item.get_str("description_vi").unwrap_or("").to_string();
                let best_fta_regime = item.get_str("best_fta_regime").map(ToString::to_string);
                let raw_url = item.get_str("source_url");
                let safe_url = raw_url.is_some_and(is_safe_hs_source_url);
                if raw_url.is_some_and(|u| !u.trim().is_empty()) && !safe_url {
                    unverified_count += 1;
                    warnings.push(format!("Stripped unsafe HS source_url for code '{code}'."));
                }
                items.push(SanitizedHsSearchItem {
                    code,
                    code_formatted,
                    description_vi,
                    best_fta_regime,
                    source_url: if safe_url {
                        raw_url.map(ToString::to_string)
                    } else {
                        None
                    },
                    source_url_verified: safe_url,
                });
            }
        }

        let total = resp
            .get_i64("total")
            .and_then(|n| usize::try_from(n).ok())
            .unwrap_or(items.len());

        Ok(HsCodeSearchAudit {
            allowed: true,
            items,
            total,
            unverified_source_url_count: unverified_count,
            warnings,
            error_code: None,
            raw: Some(resp),
        })
    }

    /// Audits a Vietnam HS code & FTA tariff schedule (`GET /hs-codes/{code}`) with pre-HTTP
    /// HS code normalization (2/4/6/8 ASCII digits), canonical FTA regime validation,
    /// Certificate of Origin verification flagging, and strict `https://` source URL checks.
    pub fn audit_hs_tariff(
        &self,
        hs_code: &str,
        regime: Option<&str>,
        as_of: Option<&str>,
    ) -> Result<HsTariffLookupAudit> {
        let normalized_code = match normalize_hs_code_input(hs_code) {
            Ok(code) => code,
            Err(_) => {
                return Ok(HsTariffLookupAudit {
                    allowed: false,
                    normalized_hs_code: None,
                    regime: None,
                    is_fta_regime: false,
                    fta_co_verification_required: false,
                    co_form: None,
                    source_url: None,
                    source_url_verified: false,
                    warnings: vec![
                        "Invalid HS code input; expected 2, 4, 6, or 8 ASCII digits (dots/spaces optional). Blocked pre-HTTP."
                            .to_string(),
                    ],
                    error_code: Some("INVALID_HS_CODE".to_string()),
                    raw: None,
                });
            }
        };

        let normalized_regime = match regime.map(str::trim).filter(|s| !s.is_empty()) {
            Some(reg) => {
                let upper = reg.to_ascii_uppercase();
                if !HS_TARIFF_REGIMES.contains(&upper.as_str()) {
                    return Ok(HsTariffLookupAudit {
                        allowed: false,
                        normalized_hs_code: Some(normalized_code),
                        regime: None,
                        is_fta_regime: false,
                        fta_co_verification_required: false,
                        co_form: None,
                        source_url: None,
                        source_url_verified: false,
                        warnings: vec![format!(
                            "Unrecognized HS tariff/FTA regime '{upper}'; blocked pre-HTTP."
                        )],
                        error_code: Some("INVALID_HS_REGIME".to_string()),
                        raw: None,
                    });
                }
                Some(upper)
            }
            None => None,
        };

        let opts = if normalized_regime.is_some() || as_of.is_some() {
            Some(HsCodeDetailOptions {
                regime: normalized_regime.clone(),
                as_of: as_of
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToString::to_string),
            })
        } else {
            None
        };

        let resp = match self
            .client
            .get_hs_code_detail(&normalized_code, opts.as_ref())
        {
            Ok(val) => val,
            Err(DosLawError::Validation(msg)) => {
                let is_fta = normalized_regime.as_deref().is_some_and(is_hs_fta_regime);
                return Ok(HsTariffLookupAudit {
                    allowed: false,
                    normalized_hs_code: Some(normalized_code),
                    regime: normalized_regime,
                    is_fta_regime: is_fta,
                    fta_co_verification_required: false,
                    co_form: None,
                    source_url: None,
                    source_url_verified: false,
                    warnings: vec![format!("Invalid HS tariff parameters: {msg}")],
                    error_code: Some("INVALID_HS_REQUEST".to_string()),
                    raw: None,
                });
            }
            Err(DosLawError::Api(api_err)) => {
                let is_fta = normalized_regime.as_deref().is_some_and(is_hs_fta_regime);
                return Ok(HsTariffLookupAudit {
                    allowed: false,
                    normalized_hs_code: Some(normalized_code),
                    regime: normalized_regime,
                    is_fta_regime: is_fta,
                    fta_co_verification_required: false,
                    co_form: None,
                    source_url: None,
                    source_url_verified: false,
                    warnings: vec![format!(
                        "HS tariff lookup failed closed: {}",
                        api_err.message
                    )],
                    error_code: api_err.code.or_else(|| Some("UPSTREAM_ERROR".to_string())),
                    raw: None,
                });
            }
            Err(other) => return Err(other),
        };

        let mut warnings = Vec::new();
        let requested_regime = normalized_regime.clone();
        let effective_regime =
            normalized_regime.or_else(|| resp.get_str("best_fta_regime").map(ToString::to_string));
        let is_fta = effective_regime.as_deref().is_some_and(is_hs_fta_regime);
        let mut requested_regime_matched = requested_regime.is_none();
        let mut rate_count = 0usize;

        let mut co_form: Option<String> = None;
        if let Some(rates) = resp.get_array("rates") {
            for rate in rates {
                if rate.as_object().is_none() {
                    continue;
                }
                rate_count += 1;
                let rate_regime = rate.get_str("regime").map(str::trim);
                if let (Some(req_reg), Some(rreg)) = (requested_regime.as_deref(), rate_regime) {
                    if rreg.eq_ignore_ascii_case(req_reg) {
                        requested_regime_matched = true;
                    }
                }
                if is_fta && co_form.is_none() {
                    if let (Some(eff_reg), Some(rreg), Some(rco)) = (
                        effective_regime.as_deref(),
                        rate_regime,
                        rate.get_str("co_form")
                            .map(str::trim)
                            .filter(|s| !s.is_empty()),
                    ) {
                        if rreg.eq_ignore_ascii_case(eff_reg) {
                            co_form = Some(rco.to_string());
                        }
                    }
                }
            }
        }
        if is_fta && co_form.is_none() {
            if let Some(eff_reg) = effective_regime.as_deref() {
                if resp
                    .get_str("best_fta_regime")
                    .is_some_and(|r| r.trim().eq_ignore_ascii_case(eff_reg))
                {
                    co_form = resp
                        .get_str("best_fta_co_form")
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(ToString::to_string);
                }
            }
        }

        if !requested_regime_matched {
            warnings.push(format!(
                "No statutory tariff rate row found for requested regime '{}'; fail-closed hold requires direct verification with Vietnam Customs.",
                requested_regime.as_deref().unwrap_or("")
            ));
        } else if rate_count == 0 {
            warnings.push(
                "HS tariff response returned zero tariff rate rows; fail-closed hold requires direct verification with Vietnam Customs."
                    .to_string(),
            );
        }

        if is_fta {
            let reg_label = effective_regime.as_deref().unwrap_or("");
            let co_suffix = co_form
                .as_deref()
                .map(|c| format!(" ({c})"))
                .unwrap_or_default();
            warnings.push(format!(
                "Preferential FTA regime '{reg_label}' requires valid Certificate of Origin{co_suffix} verification before customs declaration."
            ));
        }

        let raw_url = resp.get_str("source_url");
        let source_url_verified = raw_url.is_some_and(is_safe_hs_source_url);
        let safe_source_url = if source_url_verified {
            raw_url.map(ToString::to_string)
        } else {
            None
        };
        if raw_url.map_or(true, |u| u.trim().is_empty()) {
            warnings.push(
                "HS tariff response omitted source_url; verify directly with Vietnam Customs."
                    .to_string(),
            );
        } else if !source_url_verified {
            warnings.push(
                "Blocked unsafe or non-HTTPS HS tariff source_url; verify directly with Vietnam Customs."
                    .to_string(),
            );
        }

        if let Some(doc_uri) = resp.get_str("source_doc_uri") {
            if is_consolidated_legal_doc_ref(Some(doc_uri), None) {
                warnings.push(
                    "HS source_doc_uri references a consolidated text (VBHN); verify operative tariff decree."
                        .to_string(),
                );
            }
        }

        let source_url_ok = source_url_verified || raw_url.map_or(true, |u| u.trim().is_empty());
        let allowed = source_url_ok && requested_regime_matched && rate_count > 0;
        let error_code = if !source_url_ok {
            Some("UNSAFE_HS_SOURCE_URL".to_string())
        } else if !requested_regime_matched {
            Some("HS_REGIME_RATE_NOT_FOUND".to_string())
        } else if rate_count == 0 {
            Some("HS_RATES_NOT_FOUND".to_string())
        } else {
            None
        };

        Ok(HsTariffLookupAudit {
            allowed,
            normalized_hs_code: Some(normalized_code),
            regime: effective_regime,
            is_fta_regime: is_fta,
            fta_co_verification_required: is_fta,
            co_form,
            source_url: safe_source_url,
            source_url_verified,
            warnings,
            error_code,
            raw: Some(resp),
        })
    }

    /// Searches Vietnamese Administrative Procedures (TTHC) via `GET /procedures` with pre-HTTP
    /// level validation and strict `https://dichvucong.gov.vn/` URL allowlisting.
    pub fn search_procedures(
        &self,
        q: Option<&str>,
        level: Option<&str>,
        agency_code: Option<&str>,
        category: Option<&str>,
    ) -> Result<ProcedureSearchAudit> {
        let mut map = BTreeMap::new();
        if let Some(query) = q.map(str::trim).filter(|s| !s.is_empty()) {
            map.insert("q".to_string(), JsonValue::String(query.to_string()));
        }
        if let Some(lvl) = level.map(str::trim).filter(|s| !s.is_empty()) {
            let lower = lvl.to_ascii_lowercase();
            if !PROCEDURE_LEVELS.contains(&lower.as_str()) {
                return Ok(ProcedureSearchAudit {
                    allowed: false,
                    items: Vec::new(),
                    has_any_drift_alert: false,
                    unverified_source_url_count: 0,
                    warnings: vec![format!(
                        "Invalid TTHC procedure level '{lower}'; expected ministry, province, or ward. Blocked pre-HTTP."
                    )],
                    error_code: Some("INVALID_PROCEDURE_LEVEL".to_string()),
                    raw: None,
                });
            }
            map.insert("level".to_string(), JsonValue::String(lower));
        }
        if let Some(ag) = agency_code.map(str::trim).filter(|s| !s.is_empty()) {
            map.insert("agency_code".to_string(), JsonValue::String(ag.to_string()));
        }
        if let Some(cat) = category.map(str::trim).filter(|s| !s.is_empty()) {
            map.insert("category".to_string(), JsonValue::String(cat.to_string()));
        }

        let resp = match self.client.search_procedures(&JsonValue::Object(map)) {
            Ok(val) => val,
            Err(DosLawError::Validation(msg)) => {
                return Ok(ProcedureSearchAudit {
                    allowed: false,
                    items: Vec::new(),
                    has_any_drift_alert: false,
                    unverified_source_url_count: 0,
                    warnings: vec![format!("Invalid TTHC search parameters: {msg}")],
                    error_code: Some("INVALID_PROCEDURE_SEARCH_PARAMS".to_string()),
                    raw: None,
                });
            }
            Err(DosLawError::Api(api_err)) => {
                return Ok(ProcedureSearchAudit {
                    allowed: false,
                    items: Vec::new(),
                    has_any_drift_alert: false,
                    unverified_source_url_count: 0,
                    warnings: vec![format!(
                        "TTHC procedure search failed closed: {}",
                        api_err.message
                    )],
                    error_code: api_err.code.or_else(|| Some("UPSTREAM_ERROR".to_string())),
                    raw: None,
                });
            }
            Err(other) => return Err(other),
        };

        let mut items = Vec::new();
        let mut warnings = Vec::new();
        let mut has_any_drift = false;
        let mut unverified_count = 0usize;

        if let Some(raw_items) = resp.get_array("items") {
            for item in raw_items {
                let procedure_code = item.get_str("procedure_code").unwrap_or("").to_string();
                let slug = item.get_str("slug").unwrap_or("").to_string();
                let name = item.get_str("name").unwrap_or("").to_string();
                let raw_url = item.get_str("source_url");
                let safe_url = raw_url.is_some_and(is_valid_dvcqg_source_url);
                if !safe_url {
                    unverified_count += 1;
                    warnings.push(format!(
                        "Blocked non-DVCQG source_url (must match {DVCQG_SOURCE_URL_PREFIX}) for procedure '{procedure_code}'."
                    ));
                }
                let item_drift = item.get_bool("has_drift_alert").unwrap_or(false);
                if item_drift {
                    has_any_drift = true;
                }
                items.push(SanitizedProcedureSearchItem {
                    procedure_code,
                    slug,
                    name,
                    source_url: if safe_url {
                        raw_url.map(ToString::to_string)
                    } else {
                        None
                    },
                    source_url_verified: safe_url,
                    has_drift_alert: item_drift,
                });
            }
        }

        Ok(ProcedureSearchAudit {
            allowed: true,
            items,
            has_any_drift_alert: has_any_drift,
            unverified_source_url_count: unverified_count,
            warnings,
            error_code: None,
            raw: Some(resp),
        })
    }

    /// Audits a Vietnamese Administrative Procedure (TTHC) via `GET /procedures/{code_or_slug}`
    /// with pre-HTTP `ProcedureCodeOrSlug` validation, strict `https://dichvucong.gov.vn/`
    /// URL allowlisting, and fail-closed legal-basis drift & unlinked-basis handling.
    pub fn audit_procedure_legal_basis_drift(
        &self,
        code_or_slug: &str,
        as_of_date: Option<&str>,
    ) -> Result<ProcedureDriftAudit> {
        if !is_valid_procedure_code_or_slug(code_or_slug) {
            return Ok(ProcedureDriftAudit {
                allowed: false,
                decision: "HOLD_INVALID_INPUT".to_string(),
                procedure_code: None,
                source_url: None,
                source_url_verified: false,
                has_drift_alert: false,
                human_review_required: true,
                unlinked_legal_basis_count: 0,
                drift_alerts: Vec::new(),
                warnings: vec![
                    "Invalid ProcedureCodeOrSlug; must be 1..200 ASCII [A-Za-z0-9._-] without '..'. Blocked pre-HTTP."
                        .to_string(),
                ],
                error_code: Some("INVALID_PROCEDURE_CODE_OR_SLUG".to_string()),
                raw: None,
            });
        }

        let trimmed = code_or_slug.trim();
        let resp = match self.client.get_procedure(trimmed, as_of_date) {
            Ok(val) => val,
            Err(DosLawError::Validation(msg)) => {
                return Ok(ProcedureDriftAudit {
                    allowed: false,
                    decision: "HOLD_INVALID_INPUT".to_string(),
                    procedure_code: Some(trimmed.to_string()),
                    source_url: None,
                    source_url_verified: false,
                    has_drift_alert: false,
                    human_review_required: true,
                    unlinked_legal_basis_count: 0,
                    drift_alerts: Vec::new(),
                    warnings: vec![format!("Invalid TTHC procedure parameters: {msg}")],
                    error_code: Some("INVALID_PROCEDURE_REQUEST".to_string()),
                    raw: None,
                });
            }
            Err(DosLawError::Api(api_err)) => {
                return Ok(ProcedureDriftAudit {
                    allowed: false,
                    decision: "HOLD_ERROR".to_string(),
                    procedure_code: Some(trimmed.to_string()),
                    source_url: None,
                    source_url_verified: false,
                    has_drift_alert: false,
                    human_review_required: true,
                    unlinked_legal_basis_count: 0,
                    drift_alerts: Vec::new(),
                    warnings: vec![format!(
                        "TTHC procedure lookup failed closed: {}",
                        api_err.message
                    )],
                    error_code: api_err.code.or_else(|| Some("UPSTREAM_ERROR".to_string())),
                    raw: None,
                });
            }
            Err(other) => return Err(other),
        };

        let mut warnings = Vec::new();
        let procedure_code = resp
            .get_str("procedure_code")
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(trimmed)
            .to_string();

        let raw_url = resp.get_str("source_url");
        let source_url_verified = raw_url.is_some_and(is_valid_dvcqg_source_url);
        let safe_source_url = if source_url_verified {
            raw_url.map(ToString::to_string)
        } else {
            warnings.push(format!(
                "Blocked non-DVCQG source_url; official TTHC source must start with {DVCQG_SOURCE_URL_PREFIX}"
            ));
            None
        };

        let mut drift_alerts = Vec::new();
        let mut evaluated_basis_count = 0usize;
        let mut operative_basis_count = 0usize;
        let mut unlinked_count = 0usize;

        if let Some(bases) = resp.get_array("legal_bases") {
            for basis in bases {
                if basis.as_object().is_none() {
                    continue;
                }
                evaluated_basis_count += 1;
                let doc_number = basis.get_str("doc_number").map(ToString::to_string);
                let doc_uri = basis.get_str("doc_uri").map(ToString::to_string);
                let title = basis.get_str("title").map(ToString::to_string);
                let effectiveness = basis
                    .get_str("effectiveness_status")
                    .map(ToString::to_string);
                let severity = basis
                    .get_str("drift_severity")
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_ascii_lowercase);
                let drift_message = basis.get_str("drift_message").map(ToString::to_string);
                let drift_flag = basis.get_bool("drift_alert").unwrap_or(false);
                let is_partially_repealed =
                    basis.get_bool("is_partially_repealed").unwrap_or(false);

                if doc_uri.as_deref().map_or(true, |s| s.trim().is_empty())
                    || effectiveness
                        .as_deref()
                        .map_or(true, |s| s.trim().is_empty())
                {
                    unlinked_count += 1;
                }

                if is_consolidated_legal_doc_ref(doc_uri.as_deref(), doc_number.as_deref()) {
                    let label = doc_number
                        .as_deref()
                        .or(doc_uri.as_deref())
                        .unwrap_or("unknown");
                    warnings.push(format!(
                        "TTHC legal basis '{label}' references consolidated text (VBHN); cite operative statutory act."
                    ));
                } else {
                    operative_basis_count += 1;
                }

                let adverse = effectiveness
                    .as_deref()
                    .is_some_and(is_adverse_effectiveness_status);

                if drift_flag || severity.is_some() || is_partially_repealed || adverse {
                    let resolved_severity = severity.unwrap_or_else(|| {
                        if is_partially_repealed {
                            "partially_repealed".to_string()
                        } else if adverse {
                            effectiveness
                                .as_deref()
                                .unwrap_or("amended")
                                .trim()
                                .to_ascii_lowercase()
                        } else {
                            "amended".to_string()
                        }
                    });
                    drift_alerts.push(ProcedureDriftAlert {
                        doc_number,
                        doc_uri,
                        title,
                        effectiveness_status: effectiveness,
                        drift_severity: resolved_severity,
                        drift_message,
                        is_partially_repealed,
                    });
                }
            }
        }

        let declared_count = resp
            .get_i64("legal_basis_count")
            .and_then(|n| usize::try_from(n).ok())
            .unwrap_or(0);
        let linked_count = resp
            .get_i64("linked_legal_basis_count")
            .and_then(|n| usize::try_from(n).ok())
            .unwrap_or(0);
        if declared_count > linked_count {
            unlinked_count = unlinked_count.max(declared_count - linked_count);
        }
        if declared_count > evaluated_basis_count {
            unlinked_count = unlinked_count.max(declared_count - evaluated_basis_count);
        }

        let no_legal_bases_evaluated = evaluated_basis_count == 0;
        let consolidated_only = evaluated_basis_count > 0 && operative_basis_count == 0;
        let has_drift_alert =
            resp.get_bool("has_drift_alert").unwrap_or(false) || !drift_alerts.is_empty();
        if has_drift_alert {
            warnings.push(format!(
                "TTHC legal-basis drift detected ({} flagged basis item(s)); fail-closed hold requires legal review before filing.",
                drift_alerts.len()
            ));
        }
        if no_legal_bases_evaluated {
            warnings.push(
                "Procedure returned zero verifiable legal_bases entries; fail-closed hold requires manual legal verification."
                    .to_string(),
            );
        }
        if consolidated_only {
            warnings.push(
                "Procedure legal_bases contain only consolidated VBHN references without an operative statutory act; fail-closed hold required."
                    .to_string(),
            );
        }
        if unlinked_count > 0 {
            warnings.push(format!(
                "Procedure has {unlinked_count} unlinked/unverified legal basis document(s); fail-closed human review required."
            ));
        }

        let human_review_required = has_drift_alert
            || !source_url_verified
            || no_legal_bases_evaluated
            || consolidated_only
            || unlinked_count > 0;
        let allowed = !human_review_required;

        let (decision, error_code) = if has_drift_alert {
            (
                "HOLD_DRIFT_DETECTED".to_string(),
                Some("TTHC_LEGAL_BASIS_DRIFT".to_string()),
            )
        } else if !source_url_verified {
            (
                "HOLD_UNVERIFIED_SOURCE".to_string(),
                Some("UNVERIFIED_DVCQG_SOURCE_URL".to_string()),
            )
        } else if no_legal_bases_evaluated {
            (
                "HOLD_NO_LEGAL_BASIS".to_string(),
                Some("NO_VERIFIED_TTHC_LEGAL_BASIS".to_string()),
            )
        } else if consolidated_only {
            (
                "HOLD_CONSOLIDATED_BASIS_ONLY".to_string(),
                Some("TTHC_CONSOLIDATED_VBHN_ONLY".to_string()),
            )
        } else if unlinked_count > 0 {
            (
                "HOLD_UNLINKED_LEGAL_BASIS".to_string(),
                Some("UNLINKED_TTHC_LEGAL_BASIS".to_string()),
            )
        } else {
            ("ALLOW_WITH_PORTAL_VERIFICATION".to_string(), None)
        };

        Ok(ProcedureDriftAudit {
            allowed,
            decision,
            procedure_code: Some(procedure_code),
            source_url: safe_source_url,
            source_url_verified,
            has_drift_alert,
            human_review_required,
            unlinked_legal_basis_count: unlinked_count,
            drift_alerts,
            warnings,
            error_code,
            raw: Some(resp),
        })
    }
}

/// Separates operative amending acts from reference-only VBHN consolidated documents.
///
/// Any VBHN accidentally appearing in `diff_summary.operative_amending_acts` is moved into
/// `consolidated_refs` so callers never cite a VBHN as an operative amending act.
pub fn separate_operative_and_vbhn(
    impact_response: &JsonValue,
) -> (Vec<OperativeActRef>, Vec<ConsolidatedDocRef>) {
    let mut operative = Vec::new();
    let mut consolidated = Vec::new();
    let mut seen_consolidated = BTreeSet::new();

    let mut push_consolidated =
        |doc_uri: Option<String>, doc_number: Option<String>, effective_date: Option<String>| {
            if doc_uri.is_none() && doc_number.is_none() {
                return;
            }
            let key = format!(
                "{}|{}",
                doc_uri.as_deref().unwrap_or(""),
                doc_number.as_deref().unwrap_or("")
            );
            if seen_consolidated.insert(key) {
                consolidated.push(ConsolidatedDocRef {
                    doc_uri,
                    doc_number,
                    effective_date,
                });
            }
        };

    if let Some(diff) = impact_response.get("diff_summary") {
        if let Some(acts) = diff.get_array("operative_amending_acts") {
            for act in acts {
                let doc_uri = act.get_str("doc_uri").map(ToString::to_string);
                let doc_number = act.get_str("doc_number").map(ToString::to_string);
                let effective_date = act.get_str("effective_date").map(ToString::to_string);
                let relation_type = act.get_str("relation_type").map(ToString::to_string);

                if is_consolidated_legal_doc_ref(doc_uri.as_deref(), doc_number.as_deref()) {
                    push_consolidated(doc_uri, doc_number, effective_date);
                } else {
                    operative.push(OperativeActRef {
                        doc_uri,
                        doc_number,
                        effective_date,
                        relation_type,
                    });
                }
            }
        }

        let vbhn_uri = diff
            .get_str("consolidated_source_doc_uri")
            .map(ToString::to_string);
        let vbhn_num = diff
            .get_str("consolidated_source_doc_number")
            .map(ToString::to_string);
        let vbhn_date = diff
            .get_str("consolidated_source_effective_date")
            .map(ToString::to_string);
        push_consolidated(vbhn_uri, vbhn_num, vbhn_date);
    }

    (operative, consolidated)
}

fn read_string_array(val: &JsonValue, field: &str) -> Vec<String> {
    val.get_array(field)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str().map(str::trim))
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .collect()
        })
        .unwrap_or_default()
}
