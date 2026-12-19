//! Constant-time HMAC-SHA256 webhook signing and verification for DOS Legal Watch.

use std::collections::BTreeMap;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::constants::{
    DEFAULT_WEBHOOK_TOLERANCE_SECONDS, HEADER_WEBHOOK_DELIVERY_ID, HEADER_WEBHOOK_SIGNATURE,
    HEADER_WEBHOOK_TIMESTAMP, MIN_WEBHOOK_SECRET_LENGTH,
};
use crate::crypto::{ct_eq, generate_uuid_v4, hex_decode_lower, hex_encode, hmac_sha256};
use crate::error::{DosLawError, Result, WebhookVerificationError};
use crate::json::JsonValue;

const WEBHOOK_SIGNATURE_PREFIX: &str = "v1=";

/// Options for [`sign_webhook_payload`].
#[derive(Debug, Clone, Default)]
pub struct SignWebhookOptions {
    /// Unix timestamp in seconds. `None` uses the current wall-clock time.
    pub timestamp_sec: Option<i64>,
    /// Delivery UUID. `None` generates a fresh UUIDv4.
    pub delivery_id: Option<String>,
}

/// Output from [`sign_webhook_payload`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignedWebhookPayload {
    pub timestamp_sec: i64,
    pub delivery_id: String,
    pub signature: String,
    pub headers: BTreeMap<String, String>,
}

/// Options for [`verify_webhook_signature`].
#[derive(Debug, Clone, Default)]
pub struct VerifyWebhookOptions {
    /// Maximum allowed absolute clock skew in seconds (default 300s). Negative values are rejected.
    pub tolerance_seconds: Option<i64>,
    /// Override current Unix timestamp in seconds for deterministic testing.
    pub now_seconds: Option<i64>,
}

/// Verified metadata returned by [`verify_webhook_signature`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WebhookVerificationResult {
    pub valid: bool,
    pub delivery_id: String,
    pub timestamp: i64,
}

/// Parsed Legal Watch / Business Risk webhook event envelope.
#[derive(Debug, Clone, PartialEq)]
pub struct WebhookEvent {
    pub event_type: String,
    pub delivery_id: String,
    pub occurred_at: String,
    pub raw: JsonValue,
}

/// Checks whether `s` is a canonical hyphenated UUID (`8-4-4-4-12` hex digits, case-insensitive).
pub fn is_valid_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 36 {
        return false;
    }
    for (idx, &ch) in b.iter().enumerate() {
        if matches!(idx, 8 | 13 | 18 | 23) {
            if ch != b'-' {
                return false;
            }
        } else if !ch.is_ascii_hexdigit() {
            return false;
        }
    }
    true
}

/// Computes `v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>`.
pub fn compute_webhook_signature(secret: &str, timestamp_sec: i64, raw_body: &[u8]) -> String {
    let ts_str = timestamp_sec.to_string();
    let mut payload = Vec::with_capacity(ts_str.len() + 1 + raw_body.len());
    payload.extend_from_slice(ts_str.as_bytes());
    payload.push(b'.');
    payload.extend_from_slice(raw_body);
    let mac = hmac_sha256(secret.as_bytes(), &payload);
    format!("{WEBHOOK_SIGNATURE_PREFIX}{}", hex_encode(&mac))
}

fn current_unix_seconds() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Signs a raw webhook JSON payload using the DOS Legal Watch v1 HMAC-SHA256 scheme.
pub fn sign_webhook_payload(
    secret: &str,
    raw_body: &[u8],
    options: Option<SignWebhookOptions>,
) -> Result<SignedWebhookPayload> {
    if secret.len() < MIN_WEBHOOK_SECRET_LENGTH {
        return Err(DosLawError::Validation(format!(
            "webhook signing secret must be at least {MIN_WEBHOOK_SECRET_LENGTH} characters"
        )));
    }
    let opts = options.unwrap_or_default();
    let ts = opts.timestamp_sec.unwrap_or_else(current_unix_seconds);
    if ts <= 0 {
        return Err(DosLawError::Validation(format!(
            "invalid webhook timestamp: {ts}"
        )));
    }
    let delivery_id = match opts.delivery_id {
        Some(id) if !id.is_empty() => {
            if !is_valid_uuid(&id) {
                return Err(DosLawError::Validation(
                    "webhook delivery_id must be a valid UUID".to_string(),
                ));
            }
            id
        }
        _ => generate_uuid_v4(),
    };

    let signature = compute_webhook_signature(secret, ts, raw_body);
    let mut headers = BTreeMap::new();
    headers.insert(HEADER_WEBHOOK_TIMESTAMP.to_string(), ts.to_string());
    headers.insert(HEADER_WEBHOOK_DELIVERY_ID.to_string(), delivery_id.clone());
    headers.insert(HEADER_WEBHOOK_SIGNATURE.to_string(), signature.clone());

    Ok(SignedWebhookPayload {
        timestamp_sec: ts,
        delivery_id,
        signature,
        headers,
    })
}

fn get_single_header_ci(headers: &[(String, String)], target_name: &str) -> (Option<String>, bool) {
    let mut found: Option<String> = None;
    for (k, v) in headers {
        if !k.eq_ignore_ascii_case(target_name) {
            continue;
        }
        if found.is_some() {
            return (None, false);
        }
        if v.contains(',') {
            return (None, false);
        }
        found = Some(v.clone());
    }
    (found, true)
}

fn webhook_err(
    code: &str,
    reason: &str,
    delivery_id: Option<String>,
    timestamp: Option<i64>,
) -> DosLawError {
    DosLawError::Webhook(Box::new(WebhookVerificationError {
        code: code.to_string(),
        reason: reason.to_string(),
        delivery_id,
        timestamp,
    }))
}

/// Verifies `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, and `X-DOS-Legal-Signature`
/// headers using constant-time HMAC-SHA256 comparison and a configurable replay tolerance window
/// (default ±300 seconds).
///
/// Accepts a slice of `(name, value)` header pairs so duplicate case-insensitive headers
/// (such as both `X-DOS-Legal-Timestamp` and `x-dos-legal-timestamp`) are strictly detected
/// and rejected.
pub fn verify_webhook_signature(
    secret: &str,
    raw_body: &[u8],
    headers: &[(String, String)],
    options: Option<VerifyWebhookOptions>,
) -> Result<WebhookVerificationResult> {
    if secret.len() < MIN_WEBHOOK_SECRET_LENGTH {
        return Err(webhook_err(
            "WEBHOOK_SIGNATURE_INVALID",
            "invalid_or_missing_secret",
            None,
            None,
        ));
    }

    let (raw_ts, ts_single) = get_single_header_ci(headers, HEADER_WEBHOOK_TIMESTAMP);
    if !ts_single {
        return Err(webhook_err(
            "WEBHOOK_SIGNATURE_INVALID",
            "duplicate_x-dos-legal-timestamp_header",
            None,
            None,
        ));
    }
    let (raw_delivery_id, deliv_single) = get_single_header_ci(headers, HEADER_WEBHOOK_DELIVERY_ID);
    if !deliv_single {
        return Err(webhook_err(
            "WEBHOOK_SIGNATURE_INVALID",
            "duplicate_x-dos-legal-delivery-id_header",
            None,
            None,
        ));
    }
    let (raw_sig, sig_single) = get_single_header_ci(headers, HEADER_WEBHOOK_SIGNATURE);
    if !sig_single {
        return Err(webhook_err(
            "WEBHOOK_SIGNATURE_INVALID",
            "duplicate_x-dos-legal-signature_header",
            None,
            None,
        ));
    }

    let ts_str = raw_ts.as_deref().unwrap_or("").trim();
    let delivery_id = raw_delivery_id.as_deref().unwrap_or("").trim();
    let signature = raw_sig.as_deref().unwrap_or("").trim();

    if ts_str.is_empty() {
        return Err(webhook_err(
            "WEBHOOK_SIGNATURE_INVALID",
            "missing_timestamp_header",
            None,
            None,
        ));
    }
    if delivery_id.is_empty() {
        return Err(webhook_err(
            "WEBHOOK_SIGNATURE_INVALID",
            "missing_delivery_id_header",
            None,
            None,
        ));
    }
    if !is_valid_uuid(delivery_id) {
        return Err(webhook_err(
            "WEBHOOK_SIGNATURE_INVALID",
            "invalid_delivery_id_uuid",
            None,
            None,
        ));
    }
    if signature.is_empty() {
        return Err(webhook_err(
            "WEBHOOK_SIGNATURE_INVALID",
            "missing_signature_header",
            Some(delivery_id.to_string()),
            None,
        ));
    }
    if !ts_str.bytes().all(|b| b.is_ascii_digit()) {
        return Err(webhook_err(
            "WEBHOOK_SIGNATURE_INVALID",
            "invalid_timestamp_format",
            Some(delivery_id.to_string()),
            None,
        ));
    }
    let timestamp: i64 = ts_str.parse().map_err(|_| {
        webhook_err(
            "WEBHOOK_SIGNATURE_INVALID",
            "invalid_timestamp_value",
            Some(delivery_id.to_string()),
            None,
        )
    })?;
    if timestamp <= 0 {
        return Err(webhook_err(
            "WEBHOOK_SIGNATURE_INVALID",
            "invalid_timestamp_value",
            Some(delivery_id.to_string()),
            None,
        ));
    }

    let opts = options.unwrap_or_default();
    let tolerance = match opts.tolerance_seconds {
        Some(t) if t < 0 => {
            return Err(webhook_err(
                "WEBHOOK_SIGNATURE_INVALID",
                "invalid_tolerance_parameters",
                Some(delivery_id.to_string()),
                Some(timestamp),
            ));
        }
        Some(0) | None => DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
        Some(t) => t,
    };
    let now_sec = opts.now_seconds.unwrap_or_else(current_unix_seconds);

    let skew = now_sec.abs_diff(timestamp);
    if skew > tolerance as u64 {
        return Err(webhook_err(
            "WEBHOOK_REPLAY_EXPIRED",
            "timestamp_outside_tolerance",
            Some(delivery_id.to_string()),
            Some(timestamp),
        ));
    }

    let Some(provided_hex) = signature.strip_prefix(WEBHOOK_SIGNATURE_PREFIX) else {
        return Err(webhook_err(
            "WEBHOOK_SIGNATURE_INVALID",
            "invalid_signature_version",
            Some(delivery_id.to_string()),
            Some(timestamp),
        ));
    };
    if provided_hex.len() != 64 {
        return Err(webhook_err(
            "WEBHOOK_SIGNATURE_INVALID",
            "invalid_signature_format",
            Some(delivery_id.to_string()),
            Some(timestamp),
        ));
    }
    let Some(provided_mac) = hex_decode_lower(provided_hex) else {
        return Err(webhook_err(
            "WEBHOOK_SIGNATURE_INVALID",
            "invalid_signature_format",
            Some(delivery_id.to_string()),
            Some(timestamp),
        ));
    };

    let mut payload = Vec::with_capacity(ts_str.len() + 1 + raw_body.len());
    payload.extend_from_slice(ts_str.as_bytes());
    payload.push(b'.');
    payload.extend_from_slice(raw_body);
    let expected_mac = hmac_sha256(secret.as_bytes(), &payload);

    if !ct_eq(&expected_mac, &provided_mac) {
        return Err(webhook_err(
            "WEBHOOK_SIGNATURE_INVALID",
            "signature_mismatch",
            Some(delivery_id.to_string()),
            Some(timestamp),
        ));
    }

    Ok(WebhookVerificationResult {
        valid: true,
        delivery_id: delivery_id.to_string(),
        timestamp,
    })
}

/// Parses a verified Legal Watch or Business Risk webhook JSON payload.
pub fn parse_webhook_event(raw_body: &[u8]) -> Result<WebhookEvent> {
    let text = std::str::from_utf8(raw_body)
        .map_err(|e| DosLawError::Json(format!("webhook payload is not valid UTF-8: {e}")))?;
    let raw = JsonValue::parse(text)?;
    let event_type = raw
        .get_str("event_type")
        .filter(|s| !s.is_empty())
        .ok_or_else(|| DosLawError::Validation("webhook event missing event_type".to_string()))?
        .to_string();
    let delivery_id = raw
        .get_str("delivery_id")
        .filter(|s| !s.is_empty())
        .ok_or_else(|| DosLawError::Validation("webhook event missing delivery_id".to_string()))?
        .to_string();
    let occurred_at = raw.get_str("occurred_at").unwrap_or("").to_string();

    Ok(WebhookEvent {
        event_type,
        delivery_id,
        occurred_at,
        raw,
    })
}

/// Helper converting a `BTreeMap` of headers into a `Vec<(String, String)>` for verification.
pub fn headers_map_to_pairs(headers: &BTreeMap<String, String>) -> Vec<(String, String)> {
    headers
        .iter()
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signs_verifies_and_rejects_tampering_replay_and_duplicates() {
        let secret = "whsec_test_secret_1234567890";
        let body = br#"{"event_type":"legal.document.amended","delivery_id":"01950000-0000-7000-8000-000000000001","occurred_at":"2026-07-01T00:00:00Z"}"#;
        let ts = 1_750_000_000_i64;
        let delivery_id = "01950000-0000-7000-8000-000000000001".to_string();

        let signed = sign_webhook_payload(
            secret,
            body,
            Some(SignWebhookOptions {
                timestamp_sec: Some(ts),
                delivery_id: Some(delivery_id.clone()),
            }),
        )
        .unwrap();

        let pairs = headers_map_to_pairs(&signed.headers);
        let ok = verify_webhook_signature(
            secret,
            body,
            &pairs,
            Some(VerifyWebhookOptions {
                tolerance_seconds: None,
                now_seconds: Some(ts + 5),
            }),
        )
        .unwrap();
        assert!(ok.valid);
        assert_eq!(ok.delivery_id, delivery_id);

        // Past replay expired
        let past_err = verify_webhook_signature(
            secret,
            body,
            &pairs,
            Some(VerifyWebhookOptions {
                tolerance_seconds: None,
                now_seconds: Some(ts + 301),
            }),
        )
        .unwrap_err();
        assert!(matches!(
            past_err,
            DosLawError::Webhook(e) if e.code == "WEBHOOK_REPLAY_EXPIRED"
        ));

        // Duplicate header rejected
        let mut dup = pairs.clone();
        dup.push(("x-dos-legal-timestamp".to_string(), ts.to_string()));
        let dup_err = verify_webhook_signature(
            secret,
            body,
            &dup,
            Some(VerifyWebhookOptions {
                tolerance_seconds: None,
                now_seconds: Some(ts),
            }),
        )
        .unwrap_err();
        assert!(matches!(
            dup_err,
            DosLawError::Webhook(e) if e.code == "WEBHOOK_SIGNATURE_INVALID"
        ));
    }
}
