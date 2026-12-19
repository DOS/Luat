//! Constant-time HMAC-SHA256 Legal Watch webhook guard with payload cap,
//! replay window validation, idempotency deduplication, and typed dispatch
//! across all 4 discriminated `specs/webhook-events.schema.json` branches.

use std::fmt;
use std::sync::Arc;

use dos_law::{
    parse_webhook_event, verify_webhook_signature, DosLawError, Result, VerifyWebhookOptions,
    WebhookEvent, WebhookVerificationResult, DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
    MIN_WEBHOOK_SECRET_LENGTH, WEBHOOK_EVENT_TYPES,
};

use crate::replay_cache::{
    current_unix_seconds, ReplayCache, DEFAULT_CACHE_MAX_ENTRIES, DEFAULT_CACHE_TTL_SECONDS,
};

/// Default maximum accepted webhook payload size (1 MiB).
pub const DEFAULT_MAX_PAYLOAD_BYTES: usize = 1024 * 1024;

/// Configuration for [`WebhookGuard`].
#[derive(Clone)]
pub struct WebhookGuardConfig {
    /// Legal Watch HMAC-SHA256 signing secret (minimum 16 characters).
    pub signing_secret: String,
    /// Maximum accepted raw request body size in bytes (default 1 MiB).
    pub max_payload_bytes: usize,
    /// Maximum allowed clock skew in seconds (default 300s / ±5 minutes).
    pub tolerance_seconds: i64,
    /// Maximum number of `delivery_id` entries retained in the replay cache.
    pub cache_max_entries: usize,
    /// Replay cache TTL in seconds (must be >= `2 * tolerance_seconds`).
    pub cache_ttl_seconds: u64,
}

impl fmt::Debug for WebhookGuardConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("WebhookGuardConfig")
            .field("signing_secret", &"[REDACTED]")
            .field("max_payload_bytes", &self.max_payload_bytes)
            .field("tolerance_seconds", &self.tolerance_seconds)
            .field("cache_max_entries", &self.cache_max_entries)
            .field("cache_ttl_seconds", &self.cache_ttl_seconds)
            .finish()
    }
}

impl WebhookGuardConfig {
    /// Creates a configuration with production-safe defaults.
    pub fn new(signing_secret: impl Into<String>) -> Self {
        Self {
            signing_secret: signing_secret.into(),
            max_payload_bytes: DEFAULT_MAX_PAYLOAD_BYTES,
            tolerance_seconds: DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
            cache_max_entries: DEFAULT_CACHE_MAX_ENTRIES,
            cache_ttl_seconds: DEFAULT_CACHE_TTL_SECONDS,
        }
    }

    pub fn with_max_payload_bytes(mut self, max_payload_bytes: usize) -> Self {
        self.max_payload_bytes = max_payload_bytes;
        self
    }

    pub fn with_tolerance_seconds(mut self, tolerance_seconds: i64) -> Self {
        self.tolerance_seconds = tolerance_seconds;
        self
    }

    pub fn with_cache_max_entries(mut self, cache_max_entries: usize) -> Self {
        self.cache_max_entries = cache_max_entries;
        self
    }

    pub fn with_cache_ttl_seconds(mut self, cache_ttl_seconds: u64) -> Self {
        self.cache_ttl_seconds = cache_ttl_seconds;
        self
    }
}

/// Discriminated Legal Watch & Business Risk webhook event covering all 4 schema branches.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LegalWatchEvent {
    /// `legal.document.published`, `legal.document.amended`, `legal.document.repealed`, or `legal.wiki.stale`.
    StandardLegal {
        event_type: String,
        delivery_id: String,
        occurred_at: String,
        doc_uri: Option<String>,
        node_uri: Option<String>,
        doc_number: Option<String>,
        domains: Vec<String>,
        effective_from: Option<String>,
        preliminary: bool,
        summary: Option<String>,
    },
    /// `legal.obligation.impacted`.
    ObligationImpacted {
        delivery_id: String,
        occurred_at: String,
        doc_uri: Option<String>,
        node_uri: Option<String>,
        doc_number: Option<String>,
        domains: Vec<String>,
        effective_from: String,
        affected_entity_profiles: Vec<String>,
        gold_verified: bool,
    },
    /// `business.risk.detected`.
    BusinessRiskDetected {
        delivery_id: String,
        occurred_at: String,
        tax_code: String,
        tax_status_code: Option<String>,
        summary: Option<String>,
        provenance_notice_type: String,
        provenance_notice_number: String,
        provenance_issuing_authority: String,
        provenance_source_url: String,
        provenance_is_active: bool,
    },
    /// `business.status.changed`.
    BusinessStatusChanged {
        delivery_id: String,
        occurred_at: String,
        tax_code: String,
        tax_status_code: String,
        previous_tax_status_code: Option<String>,
        summary: Option<String>,
    },
}

impl LegalWatchEvent {
    /// Returns the canonical `event_type` string.
    pub fn event_type(&self) -> &str {
        match self {
            Self::StandardLegal { event_type, .. } => event_type.as_str(),
            Self::ObligationImpacted { .. } => "legal.obligation.impacted",
            Self::BusinessRiskDetected { .. } => "business.risk.detected",
            Self::BusinessStatusChanged { .. } => "business.status.changed",
        }
    }

    /// Returns the delivery UUID from the event envelope.
    pub fn delivery_id(&self) -> &str {
        match self {
            Self::StandardLegal { delivery_id, .. }
            | Self::ObligationImpacted { delivery_id, .. }
            | Self::BusinessRiskDetected { delivery_id, .. }
            | Self::BusinessStatusChanged { delivery_id, .. } => delivery_id.as_str(),
        }
    }
}

/// Verified, fresh, parsed Legal Watch webhook delivery.
#[derive(Debug, Clone, PartialEq)]
pub struct AcceptedWebhook {
    pub verification: WebhookVerificationResult,
    pub raw_event: WebhookEvent,
    pub typed_event: LegalWatchEvent,
}

/// Outcome returned by [`WebhookGuard::verify_and_dispatch`].
#[derive(Debug, Clone, PartialEq)]
pub enum WebhookOutcome {
    /// Verified fresh delivery — ready for downstream business logic.
    Accepted(Box<AcceptedWebhook>),
    /// Verified delivery whose `delivery_id` was already processed (acknowledge idempotently with HTTP 200).
    Duplicate { delivery_id: String, timestamp: i64 },
    /// Missing/invalid/duplicate headers, invalid HMAC, expired replay window, or invalid event payload (HTTP 401).
    Unauthorized {
        code: String,
        reason: String,
        delivery_id: Option<String>,
        timestamp: Option<i64>,
    },
    /// Raw request body exceeded configured `max_payload_bytes` (HTTP 413).
    PayloadTooLarge {
        max_bytes: usize,
        actual_bytes: usize,
    },
}

impl WebhookOutcome {
    /// Maps the outcome to a canonical HTTP status code for Axum or any HTTP server.
    pub fn http_status(&self) -> u16 {
        match self {
            Self::Accepted(_) | Self::Duplicate { .. } => 200,
            Self::Unauthorized { .. } => 401,
            Self::PayloadTooLarge { .. } => 413,
        }
    }
}

/// Thread-safe HMAC-SHA256 webhook verification and idempotency guard.
#[derive(Clone)]
pub struct WebhookGuard {
    signing_secret: Arc<String>,
    max_payload_bytes: usize,
    tolerance_seconds: i64,
    replay_cache: Arc<ReplayCache>,
}

impl fmt::Debug for WebhookGuard {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("WebhookGuard")
            .field("signing_secret", &"[REDACTED]")
            .field("max_payload_bytes", &self.max_payload_bytes)
            .field("tolerance_seconds", &self.tolerance_seconds)
            .field("cached_deliveries", &self.replay_cache.len())
            .finish()
    }
}

impl WebhookGuard {
    /// Creates a new [`WebhookGuard`] after validating all security invariants.
    pub fn new(config: WebhookGuardConfig) -> Result<Self> {
        if config.signing_secret.len() < MIN_WEBHOOK_SECRET_LENGTH {
            return Err(DosLawError::Validation(format!(
                "webhook signing_secret must be at least {MIN_WEBHOOK_SECRET_LENGTH} characters"
            )));
        }
        if config.max_payload_bytes == 0 {
            return Err(DosLawError::Validation(
                "max_payload_bytes must be greater than zero".to_string(),
            ));
        }
        if config.tolerance_seconds <= 0 {
            return Err(DosLawError::Validation(
                "tolerance_seconds must be positive".to_string(),
            ));
        }
        if config.cache_max_entries == 0 {
            return Err(DosLawError::Validation(
                "cache_max_entries must be greater than zero".to_string(),
            ));
        }
        let min_cache_ttl = (config.tolerance_seconds as u64).saturating_mul(2);
        if config.cache_ttl_seconds < min_cache_ttl {
            return Err(DosLawError::Validation(format!(
                "cache_ttl_seconds ({}) must be at least 2 * tolerance_seconds ({min_cache_ttl})",
                config.cache_ttl_seconds
            )));
        }

        Ok(Self {
            signing_secret: Arc::new(config.signing_secret),
            max_payload_bytes: config.max_payload_bytes,
            tolerance_seconds: config.tolerance_seconds,
            replay_cache: Arc::new(ReplayCache::new(
                config.cache_max_entries,
                config.cache_ttl_seconds,
            )),
        })
    }

    /// Returns a reference to the underlying bounded replay cache.
    pub fn replay_cache(&self) -> &ReplayCache {
        &self.replay_cache
    }

    /// Verifies size limits, constant-time HMAC-SHA256 signature, replay window,
    /// event envelope, and idempotency using the current system clock.
    pub fn verify_and_dispatch(
        &self,
        raw_body: &[u8],
        headers: &[(String, String)],
    ) -> WebhookOutcome {
        self.verify_and_dispatch_at(raw_body, headers, current_unix_seconds())
    }

    /// Deterministic variant of [`Self::verify_and_dispatch`] accepting an explicit Unix timestamp `now_sec`.
    pub fn verify_and_dispatch_at(
        &self,
        raw_body: &[u8],
        headers: &[(String, String)],
        now_sec: i64,
    ) -> WebhookOutcome {
        // 1. Enforce payload byte limit BEFORE hashing or JSON parsing.
        if raw_body.len() > self.max_payload_bytes {
            return WebhookOutcome::PayloadTooLarge {
                max_bytes: self.max_payload_bytes,
                actual_bytes: raw_body.len(),
            };
        }

        // 2. Verify X-DOS-Legal-Timestamp, X-DOS-Legal-Delivery-Id, X-DOS-Legal-Signature via dos-law.
        let verification = match verify_webhook_signature(
            &self.signing_secret,
            raw_body,
            headers,
            Some(VerifyWebhookOptions {
                tolerance_seconds: Some(self.tolerance_seconds),
                now_seconds: Some(now_sec),
            }),
        ) {
            Ok(v) => v,
            Err(DosLawError::Webhook(err)) => {
                return WebhookOutcome::Unauthorized {
                    code: err.code,
                    reason: err.reason,
                    delivery_id: err.delivery_id,
                    timestamp: err.timestamp,
                };
            }
            Err(other) => {
                return WebhookOutcome::Unauthorized {
                    code: "WEBHOOK_SIGNATURE_INVALID".to_string(),
                    reason: other.to_string(),
                    delivery_id: None,
                    timestamp: None,
                };
            }
        };

        // 3. Parse event envelope and enforce delivery_id parity between header and body.
        let raw_event = match parse_webhook_event(raw_body) {
            Ok(ev) => ev,
            Err(err) => {
                return WebhookOutcome::Unauthorized {
                    code: "WEBHOOK_PAYLOAD_INVALID".to_string(),
                    reason: err.to_string(),
                    delivery_id: Some(verification.delivery_id),
                    timestamp: Some(verification.timestamp),
                };
            }
        };

        if !raw_event
            .delivery_id
            .eq_ignore_ascii_case(&verification.delivery_id)
        {
            return WebhookOutcome::Unauthorized {
                code: "WEBHOOK_SIGNATURE_INVALID".to_string(),
                reason: "delivery_id_body_mismatch".to_string(),
                delivery_id: Some(verification.delivery_id),
                timestamp: Some(verification.timestamp),
            };
        }

        // 4. Classify into one of the 4 canonical discriminated webhook event branches.
        let typed_event = match classify_webhook_event(&raw_event) {
            Ok(typed) => typed,
            Err(reason) => {
                return WebhookOutcome::Unauthorized {
                    code: "WEBHOOK_PAYLOAD_INVALID".to_string(),
                    reason,
                    delivery_id: Some(verification.delivery_id),
                    timestamp: Some(verification.timestamp),
                };
            }
        };

        // 5. Atomically check and record delivery_id in the bounded replay cache.
        if !self
            .replay_cache
            .check_and_record(&verification.delivery_id, now_sec)
        {
            return WebhookOutcome::Duplicate {
                delivery_id: verification.delivery_id,
                timestamp: verification.timestamp,
            };
        }

        WebhookOutcome::Accepted(Box::new(AcceptedWebhook {
            verification,
            raw_event,
            typed_event,
        }))
    }
}

fn read_string_array(raw: &dos_law::JsonValue, field: &str) -> Vec<String> {
    raw.get_array(field)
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

fn classify_webhook_event(event: &WebhookEvent) -> std::result::Result<LegalWatchEvent, String> {
    if !WEBHOOK_EVENT_TYPES.contains(&event.event_type.as_str()) {
        return Err(format!(
            "unsupported webhook event_type: {}",
            event.event_type
        ));
    }

    let raw = &event.raw;
    match event.event_type.as_str() {
        "legal.document.published"
        | "legal.document.amended"
        | "legal.document.repealed"
        | "legal.wiki.stale" => Ok(LegalWatchEvent::StandardLegal {
            event_type: event.event_type.clone(),
            delivery_id: event.delivery_id.clone(),
            occurred_at: event.occurred_at.clone(),
            doc_uri: raw.get_str("doc_uri").map(ToString::to_string),
            node_uri: raw.get_str("node_uri").map(ToString::to_string),
            doc_number: raw.get_str("doc_number").map(ToString::to_string),
            domains: read_string_array(raw, "domains"),
            effective_from: raw.get_str("effective_from").map(ToString::to_string),
            preliminary: raw.get_bool("preliminary").unwrap_or(true),
            summary: raw.get_str("summary").map(ToString::to_string),
        }),
        "legal.obligation.impacted" => {
            let effective_from = raw
                .get_str("effective_from")
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| {
                    "legal.obligation.impacted missing required effective_from".to_string()
                })?
                .to_string();
            let domains = read_string_array(raw, "domains");
            if domains.is_empty() {
                return Err("legal.obligation.impacted requires at least one domain".to_string());
            }
            let affected_profiles_arr =
                raw.get_array("affected_entity_profiles").ok_or_else(|| {
                    "legal.obligation.impacted missing required affected_entity_profiles array"
                        .to_string()
                })?;
            let affected_entity_profiles = affected_profiles_arr
                .iter()
                .filter_map(|item| item.as_str().map(str::trim))
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .collect();
            let gold_verified = raw.get_bool("gold_verified").ok_or_else(|| {
                "legal.obligation.impacted missing required gold_verified boolean".to_string()
            })?;
            Ok(LegalWatchEvent::ObligationImpacted {
                delivery_id: event.delivery_id.clone(),
                occurred_at: event.occurred_at.clone(),
                doc_uri: raw.get_str("doc_uri").map(ToString::to_string),
                node_uri: raw.get_str("node_uri").map(ToString::to_string),
                doc_number: raw.get_str("doc_number").map(ToString::to_string),
                domains,
                effective_from,
                affected_entity_profiles,
                gold_verified,
            })
        }
        "business.risk.detected" => {
            let tax_code = raw
                .get_str("tax_code")
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| "business.risk.detected missing required tax_code".to_string())?
                .to_string();
            let provenance = raw.get("provenance").ok_or_else(|| {
                "business.risk.detected missing required provenance object".to_string()
            })?;
            let notice_type = provenance
                .get_str("notice_type")
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| "business.risk.detected provenance missing notice_type".to_string())?
                .to_string();
            let notice_number = provenance
                .get_str("notice_number")
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| {
                    "business.risk.detected provenance missing notice_number".to_string()
                })?
                .to_string();
            let issuing_authority = provenance
                .get_str("issuing_authority")
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| {
                    "business.risk.detected provenance missing issuing_authority".to_string()
                })?
                .to_string();
            let source_url = provenance
                .get_str("source_url")
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| "business.risk.detected provenance missing source_url".to_string())?
                .to_string();
            let is_active = provenance.get_bool("is_active").ok_or_else(|| {
                "business.risk.detected provenance missing required is_active boolean".to_string()
            })?;
            if !is_active {
                return Err("business.risk.detected provenance.is_active must be true".to_string());
            }

            Ok(LegalWatchEvent::BusinessRiskDetected {
                delivery_id: event.delivery_id.clone(),
                occurred_at: event.occurred_at.clone(),
                tax_code,
                tax_status_code: raw.get_str("tax_status_code").map(ToString::to_string),
                summary: raw.get_str("summary").map(ToString::to_string),
                provenance_notice_type: notice_type,
                provenance_notice_number: notice_number,
                provenance_issuing_authority: issuing_authority,
                provenance_source_url: source_url,
                provenance_is_active: is_active,
            })
        }
        "business.status.changed" => {
            let tax_code = raw
                .get_str("tax_code")
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| "business.status.changed missing required tax_code".to_string())?
                .to_string();
            let tax_status_code = raw
                .get_str("tax_status_code")
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| {
                    "business.status.changed missing required tax_status_code".to_string()
                })?
                .to_string();

            Ok(LegalWatchEvent::BusinessStatusChanged {
                delivery_id: event.delivery_id.clone(),
                occurred_at: event.occurred_at.clone(),
                tax_code,
                tax_status_code,
                previous_tax_status_code: raw
                    .get_str("previous_tax_status_code")
                    .map(ToString::to_string),
                summary: raw.get_str("summary").map(ToString::to_string),
            })
        }
        other => Err(format!("unsupported webhook event_type: {other}")),
    }
}
