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
    is_consolidated_legal_doc_ref, DosLawClient, DosLawError, JsonValue, Result,
    REGULATORY_IMPACT_BASES,
};

const MODERN_EINVOICE_WINDOW_START: &str = "2022-07-01";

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
