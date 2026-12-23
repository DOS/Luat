//! Enterprise Rust 1.75+ & Axum starter for the DOS Legal Core REST v1 API
//! (`https://api.dos.ai/v1/law`) and Legal Watch HMAC-SHA256 webhooks.
//!
//! Built with `#![forbid(unsafe_code)]` and zero external dependencies beyond
//! the official zero-dependency [`dos_law`] crate.

#![forbid(unsafe_code)]

pub mod compliance_guard;
pub mod replay_cache;
pub mod webhook_guard;

pub use compliance_guard::{
    separate_operative_and_vbhn, CitationAuditReport, CitationVerdict, ConsolidatedDocRef,
    HsCodeSearchAudit, HsTariffLookupAudit, InvoicePaymentAudit, LegalComplianceService,
    OperativeActRef, PaymentDecision, ProcedureDriftAlert, ProcedureDriftAudit,
    ProcedureSearchAudit, RegulatoryImpactAudit, SanitizedHsSearchItem,
    SanitizedProcedureSearchItem,
};
pub use replay_cache::{ReplayCache, DEFAULT_CACHE_MAX_ENTRIES, DEFAULT_CACHE_TTL_SECONDS};
pub use webhook_guard::{
    AcceptedWebhook, LegalWatchEvent, WebhookGuard, WebhookGuardConfig, WebhookOutcome,
    DEFAULT_MAX_PAYLOAD_BYTES,
};
